import { describe, expect, it } from 'vitest'
import { buildPlayerAction, getSyntheticAgentProfiles } from './agentBehavior'

describe('synthetic agent behavior', () => {
  it.each(['dnd5e', '3det-victory', 'ordem-compatible'] as const)(
    'creates five distinct player intents and ruleset-backed actions for %s', (system) => {
      const profiles = getSyntheticAgentProfiles(system)
      expect(profiles).toHaveLength(5)
      expect(new Set(profiles.map((profile) => profile.agentId)).size).toBe(5)
      expect(new Set(profiles.map((profile) => profile.intent)).size).toBe(5)
      const actions = profiles.map((profile, index) => buildPlayerAction(system, profile, `character-${index + 1}`, () => 0.7))
      expect(actions.every((action) => action.kind === 'dice' && action.payload.characterId.startsWith('character-'))).toBe(true)
      expect(actions.every((action) => action.payload.attributeId && action.payload.expression && action.payload.rolls.length > 0)).toBe(true)
      expect(actions.every((action) => Number.isFinite(action.payload.total))).toBe(true)
    },
  )
})
