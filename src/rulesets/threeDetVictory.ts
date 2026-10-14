import type { DiceRequest, DiceResult, Ruleset } from './types'

function rollD20(request: DiceRequest, random: () => number = Math.random): DiceResult {
  const roll = Math.floor(random() * 20) + 1
  const bonus = Math.floor(request.bonus ?? 0)
  const total = roll + bonus
  const difficulty = request.difficulty
  return {
    expression: request.expression || `1d20${bonus ? `${bonus > 0 ? '+' : ''}${bonus}` : ''}`,
    rolls: [roll],
    kept: [roll],
    total,
    outcome: roll === 20 ? 'critical' : roll === 1 ? 'fumble' : difficulty == null ? undefined : total >= difficulty ? 'success' : 'failure',
  }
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
      { id: 'mana', label: 'Pontos de Magia', shortLabel: 'PM', color: '#617fa9', derivedFrom: 'skill' },
    ],
    skills: [],
  },
  items: { categories: [{ id: 'equipment', label: 'Equipamento' }], supportsQuantity: true, supportsWeight: false },
  conditions: [],
  combat: { initiativeAttributeId: 'skill', supportsGrid: true, turnBased: true },
  dice: { defaultExpression: '1d20', roll: rollD20 },
  progression: { label: 'Pontos de personagem', min: 0, max: 10, defaultValue: 0 },
  theme: {
    id: '3det-victory',
    label: '3DeT Victory',
    className: 'theme-3det-victory',
    colors: { background: '#121827', surface: '#1b2740', primary: '#3b82f6', accent: '#f59e0b', text: '#e5edf8' },
  },
}
