import { getRuleset, type RulesetId } from '@/rulesets/registry'

export type SyntheticAgentProfile = {
  agentId: `player-${1 | 2 | 3 | 4 | 5}`
  name: string
  intent: string
  attributeId: string
  attributeValue: number
}

export type SyntheticPlayerAction = {
  kind: 'dice'
  payload: {
    profileId: SyntheticAgentProfile['agentId']
    characterId: string
    intent: string
    attributeId: string
    expression: string
    rolls: number[]
    kept: number[]
    total: number
    outcome?: 'critical' | 'success' | 'failure' | 'fumble'
    difficulty: number
  }
}

const intents = [
  { id: 'player-1', name: 'Batedor', intent: 'investigar a pista visível antes de avançar', attributes: ['wisdom', 'skill', 'intellect'], values: [15, 2, 3] },
  { id: 'player-2', name: 'Guardião', intent: 'proteger o grupo e avaliar a ameaça imediata', attributes: ['strength', 'power', 'strength'], values: [14, 3, 2] },
  { id: 'player-3', name: 'Diplomata', intent: 'buscar uma abordagem social para reduzir o risco', attributes: ['charisma', 'resistance', 'presence'], values: [14, 2, 3] },
  { id: 'player-4', name: 'Analista', intent: 'examinar detalhes e relacionar os indícios', attributes: ['intelligence', 'skill', 'intellect'], values: [16, 3, 4] },
  { id: 'player-5', name: 'Estrategista', intent: 'coordenar a próxima ação do grupo', attributes: ['dexterity', 'power', 'agility'], values: [13, 2, 3] },
] as const

export function getSyntheticAgentProfiles(system: RulesetId): SyntheticAgentProfile[] {
  return intents.map((profile) => {
    const attributeId = profile.attributes[system === 'dnd5e' ? 0 : system === '3det-victory' ? 1 : 2]
    return {
      agentId: profile.id,
      name: profile.name,
      intent: profile.intent,
      attributeId,
      attributeValue: profile.values[system === 'dnd5e' ? 0 : system === '3det-victory' ? 1 : 2],
    }
  })
}

export function buildPlayerAction(
  system: RulesetId,
  profile: SyntheticAgentProfile,
  characterId: string,
  random: () => number = Math.random,
): SyntheticPlayerAction {
  const ruleset = getRuleset(system)
  if (!ruleset.character.attributes.some((attribute) => attribute.id === profile.attributeId)) {
    throw new Error(`Attribute ${profile.attributeId} is not supported by ${system}`)
  }
  const difficulty = 12
  const result = ruleset.dice.roll({
    attributeId: profile.attributeId,
    attributeValue: system === 'ordem-compatible' ? profile.attributeValue : undefined,
    difficulty,
  }, random)
  return {
    kind: 'dice',
    payload: {
      profileId: profile.agentId,
      characterId,
      intent: profile.intent,
      attributeId: profile.attributeId,
      expression: result.expression,
      rolls: result.rolls,
      kept: result.kept,
      total: result.total,
      outcome: result.outcome,
      difficulty,
    },
  }
}
