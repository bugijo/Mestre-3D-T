import type { DiceRequest, DiceResult, Ruleset } from './types'

function d20(random: () => number) {
  return Math.floor(random() * 20) + 1
}

export function dndAbilityModifier(score: number) {
  return Math.floor((score - 10) / 2)
}

/**
 * Teste d20 do D&D 5e (Livro do Jogador 2014, cap. 7 e 9; SRD 5.1).
 * - Vantagem e desvantagem: 2d20, maior/menor. Várias fontes não acumulam; ambas se anulam.
 * - 20/1 naturais só são automáticos em jogadas de ataque. Em salvaguarda contra a morte,
 *   20 = recupera 1 PV ('critical') e 1 = dois fracassos ('fumble'); CD fixa 10.
 * - Testes de habilidade, salvaguardas e iniciativa: só o total contra a CD conta.
 */
export function rollDnd5e(request: DiceRequest, random: () => number = Math.random): DiceResult {
  const hasAdvantage = (request.gains ?? 0) > 0
  const hasDisadvantage = (request.losses ?? 0) > 0
  const mode: DiceResult['mode'] = hasAdvantage && !hasDisadvantage ? 'advantage' : hasDisadvantage && !hasAdvantage ? 'disadvantage' : 'normal'
  const rolls = mode === 'normal' ? [d20(random)] : [d20(random), d20(random)]
  const natural = mode === 'advantage' ? Math.max(...rolls) : mode === 'disadvantage' ? Math.min(...rolls) : rolls[0]
  const modifier = request.attributeValue == null ? 0 : dndAbilityModifier(request.attributeValue)
  const bonus = Math.floor(request.bonus ?? 0)
  const total = natural + modifier + bonus
  const kind = request.kind ?? 'check'
  const difficulty = kind === 'death-save' ? 10 : request.difficulty
  let success = difficulty == null ? undefined : total >= difficulty
  let outcome: DiceResult['outcome']

  if (kind === 'attack' && natural === 20) { outcome = 'critical'; success = true }
  else if (kind === 'attack' && natural === 1) { outcome = 'fumble'; success = false }
  else if (kind === 'death-save' && natural === 20) { outcome = 'critical'; success = true }
  else if (kind === 'death-save' && natural === 1) { outcome = 'fumble'; success = false }
  else if (success != null) outcome = success ? 'success' : 'failure'

  const flat = modifier + bonus
  const suffix = mode === 'advantage' ? ' (vantagem)' : mode === 'disadvantage' ? ' (desvantagem)' : ''
  return {
    expression: request.expression || `${mode === 'normal' ? '1d20' : mode === 'advantage' ? '2d20kh1' : '2d20kl1'}${flat ? `${flat > 0 ? '+' : ''}${flat}` : ''}${suffix}`,
    rolls,
    kept: [natural],
    total,
    outcome,
    success,
    mode,
    modifier,
  }
}

export const DND5E_CONDITIONS = [
  ['grappled', 'Agarrado', 'Deslocamento 0.'],
  ['frightened', 'Amedrontado', 'Desvantagem em testes e ataques enquanto vê a fonte do medo; não pode se aproximar dela.'],
  ['stunned', 'Atordoado', 'Incapacitado; falha em salvaguardas de FOR e DES; ataques contra ele têm vantagem.'],
  ['prone', 'Caído', 'Desvantagem em ataques; ataques corpo a corpo contra ele têm vantagem, à distância desvantagem.'],
  ['blinded', 'Cego', 'Falha em testes que dependem de visão; ataques dele têm desvantagem e contra ele vantagem.'],
  ['restrained', 'Contido', 'Deslocamento 0; desvantagem em ataques e salvaguardas de DES; ataques contra ele têm vantagem.'],
  ['charmed', 'Enfeitiçado', 'Não pode atacar quem o enfeitiçou; essa criatura tem vantagem em interações sociais.'],
  ['poisoned', 'Envenenado', 'Desvantagem em jogadas de ataque e testes de habilidade.'],
  ['exhaustion', 'Exaustão', 'Seis níveis cumulativos de penalidade; no 6º, morte.'],
  ['incapacitated', 'Incapacitado', 'Não pode realizar ações nem reações.'],
  ['unconscious', 'Inconsciente', 'Incapacitado, caído, falha em salvaguardas de FOR e DES; ataques a 1,5 m são críticos.'],
  ['invisible', 'Invisível', 'Ataques dele têm vantagem e contra ele desvantagem.'],
  ['paralyzed', 'Paralisado', 'Incapacitado; falha em salvaguardas de FOR e DES; ataques a 1,5 m são críticos.'],
  ['petrified', 'Petrificado', 'Transformado em pedra; incapacitado e resistente a dano.'],
  ['deafened', 'Surdo', 'Falha em testes que dependem de audição.'],
].map(([id, label, description]) => ({ id, label, description }))

export const DND5E_SKILLS = [
  ['acrobatics', 'Acrobacia', 'dexterity'],
  ['animal-handling', 'Adestrar Animais', 'wisdom'],
  ['arcana', 'Arcanismo', 'intelligence'],
  ['athletics', 'Atletismo', 'strength'],
  ['performance', 'Atuação', 'charisma'],
  ['deception', 'Enganação', 'charisma'],
  ['stealth', 'Furtividade', 'dexterity'],
  ['history', 'História', 'intelligence'],
  ['intimidation', 'Intimidação', 'charisma'],
  ['insight', 'Intuição', 'wisdom'],
  ['investigation', 'Investigação', 'intelligence'],
  ['medicine', 'Medicina', 'wisdom'],
  ['nature', 'Natureza', 'intelligence'],
  ['perception', 'Percepção', 'wisdom'],
  ['persuasion', 'Persuasão', 'charisma'],
  ['sleight-of-hand', 'Prestidigitação', 'dexterity'],
  ['religion', 'Religião', 'intelligence'],
  ['survival', 'Sobrevivência', 'wisdom'],
].map(([id, label, attributeId]) => ({ id, label, attributeId, description: `Teste de ${label} (${attributeId}).` }))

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
    skills: DND5E_SKILLS,
  },
  items: { categories: [{ id: 'equipment', label: 'Equipment' }], supportsQuantity: true, supportsWeight: true },
  conditions: DND5E_CONDITIONS,
  combat: { initiativeAttributeId: 'dexterity', supportsGrid: true, turnBased: true },
  dice: { defaultExpression: '1d20', dieSides: 20, roll: rollDnd5e },
  progression: { label: 'Experience Points', min: 0, max: 355000, defaultValue: 0 },
  theme: {
    id: 'dnd5e',
    label: 'D&D 5e',
    className: 'theme-dnd5e',
    colors: { background: '#171411', surface: '#27201a', primary: '#8f2525', accent: '#c99a4a', text: '#f0e7d3' },
  },
}
