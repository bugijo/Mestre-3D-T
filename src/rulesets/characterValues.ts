import type { Character, DndAbilityKey } from '@/domain/models'
import { calcVictoryMaxHp, calcVictoryMaxMp, calcVictoryMaxPa } from '@/domain/models'
import type { Ruleset } from './types'

const DND_ATTRIBUTE_KEYS: Record<string, DndAbilityKey> = {
  strength: 'STR',
  dexterity: 'DEX',
  constitution: 'CON',
  intelligence: 'INT',
  wisdom: 'WIS',
  charisma: 'CHA',
}

type ValueCharacter = Pick<Character, 'strength' | 'skill' | 'resistance' | 'currentHp' | 'currentMp'> & Partial<Pick<Character, 'dnd' | 'threeDet' | 'ordem'>>

/** Valor bruto do atributo da ficha, no formato que `ruleset.dice.roll` espera. */
export function getCharacterAttributeValue(character: ValueCharacter | null | undefined, ruleset: Ruleset, attributeId: string): number {
  if (!character) return ruleset.id === 'dnd5e' ? 10 : ruleset.id === '3det-victory' ? 0 : 1
  if (ruleset.id === 'dnd5e') {
    const key = DND_ATTRIBUTE_KEYS[attributeId]
    return (key && character.dnd?.abilityScores[key]) ?? 10
  }
  if (ruleset.id === '3det-victory') {
    if (attributeId === 'power') return character.strength
    if (attributeId === 'resistance') return character.resistance
    return character.skill
  }
  const ordemValue = character.ordem?.attributes[attributeId as keyof NonNullable<Character['ordem']>['attributes']]
  return ordemValue ?? 1
}

export type ResourceView = { id: string; label: string; shortLabel: string; color: string; current: number; max: number }

/** Recursos exibidos ao jogador conforme o sistema da ficha. */
export function getCharacterResources(character: ValueCharacter | null | undefined, ruleset: Ruleset): ResourceView[] {
  if (!character) return []
  if (character.ordem) {
    return ruleset.character.resources.map((definition) => ({
      ...definition,
      ...character.ordem!.resources[definition.id as keyof NonNullable<Character['ordem']>['resources']],
    }))
  }
  const definitions = new Map(ruleset.character.resources.map((definition) => [definition.id, definition]))
  const withDefinition = (id: string, current: number, max: number): ResourceView | null => {
    const definition = definitions.get(id)
    return definition ? { ...definition, current, max } : null
  }
  if (ruleset.id === '3det-victory') {
    const maxHp = character.threeDet?.maxHp ?? calcVictoryMaxHp(character.resistance)
    const maxMp = character.threeDet?.maxMp ?? calcVictoryMaxMp(character.skill)
    const maxPa = character.threeDet?.maxPa ?? calcVictoryMaxPa(character.strength)
    return [
      withDefinition('health', character.currentHp, maxHp),
      withDefinition('mana', character.currentMp, maxMp),
      withDefinition('action', maxPa, maxPa),
    ].filter((entry): entry is ResourceView => entry != null)
  }
  if (ruleset.id === 'dnd5e') {
    const maxHp = character.dnd?.maxHp ?? character.currentHp
    return [withDefinition('health', character.currentHp, maxHp)].filter((entry): entry is ResourceView => entry != null)
  }
  return [withDefinition('health', character.currentHp, character.currentHp)].filter((entry): entry is ResourceView => entry != null)
}
