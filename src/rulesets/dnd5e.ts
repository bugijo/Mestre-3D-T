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
export const dnd5eRuleset: Ruleset = {
  id: 'dnd5e',
  name: 'D&D 5e',
  shortName: 'D&D 5e',
  description: 'Subset guiado de D&D 5e com personagens de nível 1 e os campos já persistidos pela aplicação.',
  capabilities: {
    aiGenerationAllowed: false,
    customSheetAllowed: false,
    commercialContentAllowed: false,
    characterImportAllowed: true,
  },
  character: {
    identityFields: [
      { id: 'name', label: 'Nome', required: true },
      { id: 'race', label: 'Raça', required: true },
      { id: 'class', label: 'Classe', required: true },
      { id: 'background', label: 'Antecedente', required: true },
    ],
    attributes: [
      { id: 'strength', label: 'Strength', shortLabel: 'STR', description: 'Força física.', min: 1, max: 30, defaultValue: 10 },
      { id: 'dexterity', label: 'Dexterity', shortLabel: 'DEX', description: 'Agilidade e reflexos.', min: 1, max: 30, defaultValue: 10 },
      { id: 'constitution', label: 'Constitution', shortLabel: 'CON', description: 'Resistência física.', min: 1, max: 30, defaultValue: 10 },
      { id: 'intelligence', label: 'Intelligence', shortLabel: 'INT', description: 'Raciocínio e memória.', min: 1, max: 30, defaultValue: 10 },
      { id: 'wisdom', label: 'Wisdom', shortLabel: 'WIS', description: 'Percepção e intuição.', min: 1, max: 30, defaultValue: 10 },
      { id: 'charisma', label: 'Charisma', shortLabel: 'CHA', description: 'Presença social.', min: 1, max: 30, defaultValue: 10 },
    ],
    resources: [
      { id: 'health', label: 'Hit Points', shortLabel: 'HP', color: '#a95c61' },
    ],
    skills: [],
  },
  items: { categories: [{ id: 'equipment', label: 'Equipment' }], supportsQuantity: true, supportsWeight: true },
  conditions: [],
  combat: { initiativeAttributeId: 'dexterity', supportsGrid: true, turnBased: true },
  dice: { defaultExpression: '1d20', roll: rollD20 },
  progression: { label: 'Experience Points', min: 0, max: 355000, defaultValue: 0 },
  theme: {
    id: 'dnd5e',
    label: 'D&D 5e',
    className: 'theme-dnd5e',
    colors: { background: '#171411', surface: '#27201a', primary: '#8f2525', accent: '#c99a4a', text: '#f0e7d3' },
  },
}
