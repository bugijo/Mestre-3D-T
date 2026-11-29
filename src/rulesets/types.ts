export type RulesetId = 'ordem-compatible' | 'dnd5e' | '3det-victory' | 'custom'

export type RulesetCapability = {
  aiGenerationAllowed: boolean
  customSheetAllowed: boolean
  commercialContentAllowed: boolean
  characterImportAllowed: boolean
}

export type AttributeDefinition = {
  id: string
  label: string
  shortLabel: string
  description: string
  min: number
  max: number
  defaultValue: number
}

export type ResourceDefinition = {
  id: string
  label: string
  shortLabel: string
  color: string
  derivedFrom?: string
}

export type SkillDefinition = {
  id: string
  label: string
  attributeId: string
  description: string
}

export type ItemDefinition = {
  categories: Array<{ id: string; label: string }>
  supportsQuantity: boolean
  supportsWeight: boolean
}

export type ConditionDefinition = {
  id: string
  label: string
  description: string
}

export type RollKind = 'check' | 'attack' | 'save' | 'death-save' | 'initiative' | 'defense'

export type DiceRequest = {
  expression?: string
  attributeId?: string
  /** Ordem: dados (valor do atributo). D&D: valor de habilidade (8-30), o modificador é calculado. 3DeT: valor do atributo somado. */
  attributeValue?: number
  bonus?: number
  difficulty?: number
  /** Tipo de rolagem. No D&D, 20/1 naturais só têm efeito automático em ataques e salvaguardas contra a morte. */
  kind?: RollKind
  /** 3DeT: possui perícia adequada (+1D). */
  skilled?: boolean
  /** Fontes de Ganho/vantagem (D&D: vantagem; 3DeT: Ganho). */
  gains?: number
  /** Fontes de Perda/desvantagem. */
  losses?: number
  /** 3DeT: menor face que conta como crítico (6 por padrão; 5 com vantagens que ampliam o crítico). */
  critOn?: number
}

export type DiceResult = {
  expression: string
  rolls: number[]
  kept: number[]
  total: number
  outcome?: 'critical' | 'success' | 'failure' | 'fumble'
  /** Sucesso contra a dificuldade, quando houver dificuldade. */
  success?: boolean
  /** 3DeT: quantidade de críticos (cada 6 soma o atributo de novo). */
  criticals?: number
  /** D&D: modo de rolagem do d20. */
  mode?: 'normal' | 'advantage' | 'disadvantage'
  /** D&D: modificador de habilidade aplicado. */
  modifier?: number
}

export type CombatRules = {
  initiativeAttributeId: string
  supportsGrid: boolean
  turnBased: boolean
}

export type DiceRules = {
  defaultExpression: string
  /** Lados do dado do sistema (rolador livre). */
  dieSides: number
  roll: (request: DiceRequest, random?: () => number) => DiceResult
}

export type ProgressionRules = {
  label: string
  min: number
  max: number
  defaultValue: number
}

export type ThemeDefinition = {
  id: string
  label: string
  className: string
  colors: {
    background: string
    surface: string
    primary: string
    accent: string
    text: string
  }
}

export type CharacterSchema = {
  attributes: AttributeDefinition[]
  resources: ResourceDefinition[]
  skills: SkillDefinition[]
  identityFields: Array<{ id: string; label: string; required: boolean }>
}

export type Ruleset = {
  id: RulesetId
  name: string
  shortName: string
  description: string
  capabilities: RulesetCapability
  character: CharacterSchema
  items: ItemDefinition
  conditions: ConditionDefinition[]
  combat: CombatRules
  dice: DiceRules
  progression: ProgressionRules
  theme: ThemeDefinition
}
