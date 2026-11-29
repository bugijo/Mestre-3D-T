import type { Character } from '@/domain/models'
import type { Ruleset } from './types'

type InitiativeCharacter = Pick<Character, 'skill' | 'strength' | 'resistance' | 'dnd' | 'threeDet'> & Partial<Pick<Character, 'ordem'>>

/** Valor do atributo de iniciativa declarado pelo ruleset (valor bruto, não modificador). */
export function getInitiativeValue(character: InitiativeCharacter, attributeId: string): number {
  if (attributeId === 'dexterity') return character.dnd?.abilityScores.DEX ?? character.skill
  if (attributeId === 'power') return character.strength
  if (attributeId === 'resistance') return character.resistance
  if (attributeId === 'agility') return character.ordem?.attributes.agility ?? character.skill
  return character.skill
}

/**
 * Iniciativa rolada conforme o sistema:
 * - D&D 5e: teste de Destreza (d20 + mod. DES).
 * - 3DeT Victory: teste de Habilidade (1D + H, com críticos); empate favorece maior H.
 * - Protocolo Paranormal: teste de Agilidade com o dado do ruleset.
 * `tiebreak` é o valor bruto do atributo, usado para desempatar.
 */
export function rollInitiative(character: InitiativeCharacter, ruleset: Ruleset, random: () => number = Math.random) {
  const attributeValue = getInitiativeValue(character, ruleset.combat.initiativeAttributeId)
  const result = ruleset.dice.roll({ attributeId: ruleset.combat.initiativeAttributeId, attributeValue, kind: 'initiative' }, random)
  return { initiative: result.total, tiebreak: attributeValue, result }
}
