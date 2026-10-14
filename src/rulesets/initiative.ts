import type { Character } from '@/domain/models'

type InitiativeCharacter = Pick<Character, 'skill' | 'strength' | 'resistance' | 'dnd' | 'threeDet'>

export function getInitiativeValue(character: InitiativeCharacter, attributeId: string): number {
  if (attributeId === 'dexterity') return character.dnd?.abilityScores.DEX ?? character.skill
  if (attributeId === 'power') return character.strength
  if (attributeId === 'resistance') return character.resistance
  if (attributeId === 'skill' || attributeId === 'agility') return character.skill
  return character.skill
}
