import { describe, expect, it } from 'vitest'
import { dnd5eRuleset } from './dnd5e'
import { getInitiativeValue } from './initiative'
import { listRulesets } from './registry'
import { threeDetVictoryRuleset } from './threeDetVictory'
import type { Character } from '@/domain/models'

const baseCharacter = {
  id: 'character-1',
  name: 'Teste',
  skill: 4,
  strength: 2,
  resistance: 3,
  dnd: undefined,
  threeDet: undefined,
} as Pick<Character, 'id' | 'name' | 'skill' | 'strength' | 'resistance' | 'dnd' | 'threeDet'>

describe('bounded ruleset adapters', () => {
  it('registers the three supported campaign systems', () => {
    expect(listRulesets().map((ruleset) => ruleset.id)).toEqual([
      'ordem-compatible',
      'dnd5e',
      '3det-victory',
    ])
  })

  it('declares evidence-backed initiative attributes for D&D 5e and 3DeT Victory', () => {
    expect(dnd5eRuleset.combat.initiativeAttributeId).toBe('dexterity')
    expect(threeDetVictoryRuleset.combat.initiativeAttributeId).toBe('skill')
    expect(dnd5eRuleset.character.attributes.map((attribute) => attribute.id)).toContain('dexterity')
    expect(threeDetVictoryRuleset.character.attributes.map((attribute) => attribute.id)).toEqual([
      'power',
      'skill',
      'resistance',
    ])
  })

  it('resolves runtime initiative from each declared attribute using existing character fields', () => {
    expect(getInitiativeValue(baseCharacter, 'skill')).toBe(4)
    expect(
      getInitiativeValue(
        { ...baseCharacter, dnd: { abilityScores: { STR: 8, DEX: 16, CON: 10, INT: 10, WIS: 10, CHA: 10 } } },
        'dexterity',
      ),
    ).toBe(16)
    expect(getInitiativeValue({ ...baseCharacter, threeDet: { maxHp: 15, maxMp: 20 } }, 'skill')).toBe(4)
  })
})
