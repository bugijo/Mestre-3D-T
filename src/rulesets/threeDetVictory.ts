import type { DiceRequest, DiceResult, Ruleset } from './types'

function d6(random: () => number) {
  return Math.floor(random() * 6) + 1
}

export const THREE_DET_GOALS = { facil: 6, media: 9, dificil: 12, muitoDificil: 15 } as const

/**
 * Teste do 3DeT Victory (Demo oficial, "Parte 02: Jogando").
 * - 1D base, +1D com perícia, +1D com Ganho, -1D com Perda; Ganhos e Perdas se anulam e valem no máximo 1D.
 * - Sempre entre 1D e 3D. Soma dos dados + atributo.
 * - Cada dado com resultado >= critOn (6) soma o atributo outra vez (acerto crítico).
 * - Todos os dados em 1 = falha crítica.
 */
export function rollThreeDetVictory(request: DiceRequest, random: () => number = Math.random): DiceResult {
  const net = Math.max(-1, Math.min(1, (request.gains ?? 0) - (request.losses ?? 0)))
  const diceCount = Math.max(1, Math.min(3, 1 + (request.skilled ? 1 : 0) + net))
  const rolls = Array.from({ length: diceCount }, () => d6(random))
  const attribute = Math.max(0, Math.floor(request.attributeValue ?? 0))
  const critOn = Math.min(6, Math.max(5, Math.floor(request.critOn ?? 6)))
  const criticals = rolls.filter((roll) => roll >= critOn).length
  const bonus = Math.floor(request.bonus ?? 0)
  const total = rolls.reduce((sum, roll) => sum + roll, 0) + attribute * (1 + criticals) + bonus
  const fumble = rolls.every((roll) => roll === 1)
  const success = request.difficulty == null ? undefined : total >= request.difficulty
  let outcome: DiceResult['outcome']
  if (fumble) outcome = 'fumble'
  else if (criticals > 0 && success !== false) outcome = 'critical'
  else if (success != null) outcome = success ? 'success' : 'failure'

  return {
    expression: request.expression || `${diceCount}d6+${attribute}${bonus ? `${bonus > 0 ? '+' : ''}${bonus}` : ''}`,
    rolls,
    kept: rolls,
    total,
    outcome,
    success,
    criticals,
  }
}

/** Dano em 3DeT Victory: ataque - defesa, mínimo 1; defesa >= dobro do ataque (defesa perfeita) = 0. */
export function resolveThreeDetDamage(attack: number, defense: number) {
  if (defense >= attack * 2) return 0
  return Math.max(1, attack - defense)
}

export const threeDetVictoryRuleset: Ruleset = {
  id: '3det-victory',
  name: '3DeT Victory',
  shortName: '3DeT',
  description: 'Subset guiado de 3DeT Victory com Poder, Habilidade, Resistência e recursos derivados persistidos.',
  capabilities: {
    aiGenerationAllowed: false,
    customSheetAllowed: false,
    commercialContentAllowed: false,
    characterImportAllowed: true,
  },
  character: {
    identityFields: [
      { id: 'name', label: 'Nome', required: true },
      { id: 'archetype', label: 'Arquétipo', required: true },
    ],
    attributes: [
      { id: 'power', label: 'Poder', shortLabel: 'P', description: 'Potência e capacidade ofensiva.', min: 0, max: 5, defaultValue: 0 },
      { id: 'skill', label: 'Habilidade', shortLabel: 'H', description: 'Competência, velocidade e técnica.', min: 0, max: 5, defaultValue: 0 },
      { id: 'resistance', label: 'Resistência', shortLabel: 'R', description: 'Resistência física e recursos de vida.', min: 0, max: 5, defaultValue: 0 },
    ],
    resources: [
      { id: 'health', label: 'Pontos de Vida', shortLabel: 'PV', color: '#a95c61', derivedFrom: 'resistance' },
      { id: 'mana', label: 'Pontos de Mana', shortLabel: 'PM', color: '#617fa9', derivedFrom: 'skill' },
      { id: 'action', label: 'Pontos de Ação', shortLabel: 'PA', color: '#c9a227', derivedFrom: 'power' },
    ],
    skills: [],
  },
  items: { categories: [{ id: 'equipment', label: 'Equipamento' }], supportsQuantity: true, supportsWeight: false },
  conditions: [],
  combat: { initiativeAttributeId: 'skill', supportsGrid: true, turnBased: true },
  dice: { defaultExpression: '1d6', dieSides: 6, roll: rollThreeDetVictory },
  progression: { label: 'Pontos de Experiência (10 XP = 1 ponto)', min: 0, max: 1000, defaultValue: 0 },
  theme: {
    id: '3det-victory',
    label: '3DeT Victory',
    className: 'theme-3det-victory',
    colors: { background: '#121827', surface: '#1b2740', primary: '#3b82f6', accent: '#f59e0b', text: '#e5edf8' },
  },
}
