import { describe, expect, it, vi } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { AppStoreProvider, useAppStore } from './AppStore'

vi.mock('@/lib/db', () => ({
  loadSnapshotFromDB: vi.fn().mockResolvedValue(null),
  saveSnapshotToDB: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/storage', () => ({
  loadSnapshot: vi.fn().mockReturnValue(null),
}))

function Probe({ onChange }: { onChange: (api: ReturnType<typeof useAppStore>) => void }) {
  onChange(useAppStore())
  return null
}

describe('campaign to combat ruleset flow', () => {
  it('uses the active campaign ruleset initiative declaration when starting combat', async () => {
    let current: any
    render(
      <AppStoreProvider>
        <Probe onChange={(api) => (current = api)} />
      </AppStoreProvider>,
    )

    await waitFor(() => expect(!!current).toBe(true))
    const sceneId = current.state.session.activeSceneId
    const character = current.state.characters.find((entry: any) => entry.type === 'PLAYER')
    current.startCombatFromScene(sceneId)

    await waitFor(() => expect(current.state.session.activeCombatId).not.toBeNull())
    const combat = current.state.combats.find((entry: any) => entry.id === current.state.session.activeCombatId)
    const participant = combat.participants.find((entry: any) => entry.characterId === character.id)

    expect(current.state.campaigns[0].rulesetId).toBe('ordem-compatible')
    expect(participant.initiative).toBe(character.skill)
  })
})
