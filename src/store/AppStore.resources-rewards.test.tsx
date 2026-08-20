import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getCharacterMaxHp, getCharacterMaxMp } from '@/domain/models'
import { AppStoreProvider, useAppStore } from './AppStore'

vi.mock('@/lib/db', () => ({
  loadSnapshotFromDB: vi.fn().mockResolvedValue(null),
  saveSnapshotToDB: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/storage', () => ({
  loadSnapshot: vi.fn().mockReturnValue(null),
}))

function Probe({ onChange }: { onChange: (api: ReturnType<typeof useAppStore>) => void }) {
  const api = useAppStore()
  onChange(api)
  return null
}

function ordemCharacterInput(campaignId: string) {
  return {
    name: 'Agente de regressão',
    type: 'PLAYER' as const,
    role: 'Investigador',
    imageUri: null,
    portraitUri: null,
    tags: [],
    strength: 1,
    skill: 2,
    resistance: 1,
    armor: 0,
    firepower: 0,
    currentHp: 1,
    currentMp: 1,
    activeConditions: [],
    xp: 0,
    gold: 0,
    personality: '',
    speechStyle: '',
    mannerisms: [],
    goal: '',
    secrets: {},
    quickPhrases: [],
    advantages: [],
    disadvantages: [],
    equipment: [],
    powers: [],
    campaignId,
    isTemplate: false,
    rulesetId: 'ordem-compatible' as const,
    ordem: {
      origin: 'Perito',
      path: 'Especialista',
      progression: 5,
      attributes: { agility: 2, intellect: 2, presence: 1, strength: 1, vigor: 1 },
      skills: {},
      resources: {
        health: { current: 15, max: 15 },
        effort: { current: 8, max: 8 },
        sanity: { current: 18, max: 18 },
      },
      abilities: [],
      biography: '',
      appearance: '',
    },
  }
}

async function renderStore() {
  let current: ReturnType<typeof useAppStore> | undefined
  render(
    <AppStoreProvider>
      <Probe onChange={(api) => { current = api }} />
    </AppStoreProvider>,
  )
  await waitFor(() => expect(current).toBeDefined())
  return () => current!
}

afterEach(() => cleanup())

describe('recursos canônicos por ruleset', () => {
  it('mantém recursos Ordem e adapters coerentes em criação, edição, dano e combate', async () => {
    const api = await renderStore()
    const sceneId = api().state.session.activeSceneId!
    const character = api().createCharacter(ordemCharacterInput(api().state.session.activeCampaignId!))

    expect(character.currentHp).toBe(15)
    expect(character.currentMp).toBe(8)
    expect(getCharacterMaxHp(character)).toBe(15)
    expect(getCharacterMaxMp(character)).toBe(8)

    await waitFor(() => expect(api().state.characters.some((entry) => entry.id === character.id)).toBe(true))

    api().updateCharacter(character.id, {
      currentHp: 999,
      currentMp: 999,
      ordem: {
        ...character.ordem!,
        resources: {
          ...character.ordem!.resources,
          health: { current: 17, max: 18 },
          effort: { current: 9, max: 12 },
        },
      },
    })

    await waitFor(() => {
      const updated = api().state.characters.find((entry) => entry.id === character.id)!
      expect(updated.currentHp).toBe(17)
      expect(updated.currentMp).toBe(9)
      expect(updated.ordem?.resources.health).toEqual({ current: 17, max: 18 })
      expect(updated.ordem?.resources.effort).toEqual({ current: 9, max: 12 })
    })

    api().adjustCharacterHpMp(character.id, -2, -3)
    await waitFor(() => {
      const damaged = api().state.characters.find((entry) => entry.id === character.id)!
      expect(damaged.currentHp).toBe(15)
      expect(damaged.currentMp).toBe(6)
      expect(damaged.ordem?.resources.health.current).toBe(15)
      expect(damaged.ordem?.resources.effort.current).toBe(6)
    })

    api().startCombatFromScene(sceneId)
    await waitFor(() => expect(api().state.session.activeCombatId).not.toBeNull())
    const combatId = api().state.session.activeCombatId!
    const participant = api().state.combats
      .find((entry) => entry.id === combatId)!
      .participants.find((entry) => entry.characterId === character.id)!

    expect(participant).toMatchObject({ currentHp: 15, maxHp: 18, currentMp: 6, maxMp: 12 })

    api().adjustCombatParticipant(combatId, participant.id, -5, 20)
    await waitFor(() => {
      const adjusted = api().state.characters.find((entry) => entry.id === character.id)!
      expect(adjusted.currentHp).toBe(10)
      expect(adjusted.currentMp).toBe(12)
      expect(adjusted.ordem?.resources.health.current).toBe(10)
      expect(adjusted.ordem?.resources.effort.current).toBe(12)
    })

    api().endCombat(combatId)
    await waitFor(() => expect(api().state.session.activeCombatId).toBeNull())
    const persisted = api().state.characters.find((entry) => entry.id === character.id)!
    expect(persisted.currentHp).toBe(persisted.ordem?.resources.health.current)
    expect(persisted.currentMp).toBe(persisted.ordem?.resources.effort.current)
  })

  it('preserva precedência dos máximos D&D e 3DeT', () => {
    expect(getCharacterMaxHp({ currentHp: 4, resistance: 9, dnd: { maxHp: 11 }, threeDet: undefined } as any)).toBe(11)
    expect(getCharacterMaxMp({ currentMp: 4, resistance: 9, dnd: undefined, threeDet: { maxMp: 13 } } as any)).toBe(13)
  })
})

describe('idempotência de recompensas', () => {
  it('ignora replay do mesmo RewardEvent.id sem duplicar XP, ouro, item ou nota', async () => {
    const api = await renderStore()
    const player = api().state.characters.find((entry) => entry.type === 'PLAYER')!
    const initialXp = player.xp
    const initialGold = player.gold
    const initialNotes = api().state.session.notes.length
    const item = {
      id: 'reward-item-stable',
      name: 'Dossiê recuperado',
      type: 'ACCESSORY' as const,
      description: '',
      bonusF: 0,
      bonusH: 0,
      bonusR: 0,
      bonusA: 0,
      bonusPdF: 0,
      special: '',
      imageUri: null,
      isEquipped: false,
    }
    const grants = [{ characterId: player.id, xp: 25, gold: 7, items: [item] }]
    const eventId = 'reward-replay-stable-id'

    api().grantRewards(api().state.session.activeSceneId!, null, grants, 'Primeira entrega', eventId)
    await waitFor(() => expect(api().state.rewardEvents.some((event) => event.id === eventId)).toBe(true))
    api().grantRewards(api().state.session.activeSceneId!, null, grants, 'Replay', eventId)

    await waitFor(() => {
      const rewarded = api().state.characters.find((entry) => entry.id === player.id)!
      expect(rewarded.xp).toBe(initialXp + 25)
      expect(rewarded.gold).toBe(initialGold + 7)
      expect(rewarded.equipment.filter((entry) => entry.id === item.id)).toHaveLength(1)
      expect(api().state.rewardEvents.filter((event) => event.id === eventId)).toHaveLength(1)
      expect(api().state.session.notes).toHaveLength(initialNotes + 1)
    })
  })

  it('encerra o mesmo combate uma vez e concede a recompensa automática uma vez', async () => {
    const api = await renderStore()
    const sceneId = api().state.session.activeSceneId!
    const rule = api().state.rewardTables[0]
    const before = new Map(api().state.characters.map((character) => [character.id, character.xp]))

    api().startCombatFromScene(sceneId)
    await waitFor(() => expect(api().state.session.activeCombatId).not.toBeNull())
    const combatId = api().state.session.activeCombatId!
    const playerIds = api().state.combats
      .find((combat) => combat.id === combatId)!
      .participants.filter((participant) => participant.isPlayer && participant.characterId)
      .map((participant) => participant.characterId!)

    api().endCombat(combatId)
    api().endCombat(combatId)

    await waitFor(() => {
      expect(api().state.rewardEvents.filter((event) => event.combatId === combatId)).toHaveLength(1)
      expect(api().state.session.notes.filter((note) => note.text.includes('Combate encerrado'))).toHaveLength(1)
    })
    for (const characterId of playerIds) {
      expect(api().state.characters.find((character) => character.id === characterId)?.xp).toBe((before.get(characterId) ?? 0) + rule.xp)
    }
  })
})
