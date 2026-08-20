import type {
  CampaignEntryPolicy,
  CharacterHistoryEvent,
  CharacterLifeStatus,
  OrdemCompatibleCharacterData,
  SessionMode,
  V1DomainState,
} from '@/domain/v1'
import type { RulesetId } from '@/rulesets/types'

export type CharacterType = 'PLAYER' | 'NPC' | 'ENEMY' | 'BOSS' | 'COMPANION'

export type ConditionType =
  | 'BURNING'
  | 'POISONED'
  | 'PARALYZED'
  | 'STUNNED'
  | 'BLEEDING'
  | 'BLESSED'
  | 'CURSED'
  | 'INVISIBLE'
  | 'FLYING'
  | 'PRONE'
  | 'RESTRAINED'
  | 'FRIGHTENED'
  | 'CHARMED'
  | 'CUSTOM'

export type EquipmentType = 'WEAPON' | 'ARMOR' | 'SHIELD' | 'ACCESSORY' | 'CONSUMABLE'

export type Mood = 'neutral' | 'tense' | 'calm' | 'epic' | 'mysterious'

export type RollTrigger = {
  id: string
  situation: string
  testType: string
  attribute: string
  difficulty: string
  onSuccess: string
  onFailure: string
}

export type Condition = {
  id: string
  type: ConditionType
  name: string
  description: string
  duration: number
  value: number
  appliedAt: number
}

export type EquipmentItem = {
  id: string
  name: string
  type: EquipmentType
  description: string
  bonusF: number
  bonusH: number
  bonusR: number
  bonusA: number
  bonusPdF: number
  special: string
  imageUri: string | null
  isEquipped: boolean
}

export type Power = {
  id: string
  name: string
  description: string
  mpCost: number | null
  target: string
  testReminder: string | null
  onSuccess: string | null
  onFailure: string | null
  damage: string | null
  range: string
  areaEffect: boolean
}

export type Character = {
  id: string
  name: string
  type: CharacterType
  role: string
  imageUri: string | null
  portraitUri: string | null
  tags: string[]

  strength: number
  skill: number
  resistance: number
  armor: number
  firepower: number

  currentHp: number
  currentMp: number
  activeConditions: Condition[]
  xp: number
  gold: number

  personality: string
  speechStyle: string
  mannerisms: string[]
  goal: string
  secrets: Record<string, string>
  quickPhrases: string[]

  advantages: string[]
  disadvantages: string[]
  equipment: EquipmentItem[]
  powers: Power[]
  threeDet?: ThreeDetCharacterData
  dnd?: DndCharacterData

  /** V1 multi-ruleset ownership data. Legacy fields above remain as adapters. */
  rulesetId?: RulesetId
  ownerUserId?: string
  lifeStatus?: CharacterLifeStatus
  history?: CharacterHistoryEvent[]
  ordem?: OrdemCompatibleCharacterData
  creationMode?: 'guided' | 'free' | 'imported'
  sourceAttachment?: {
    name: string
    mimeType: string
    size: number
    dataUrl?: string
    reviewedAt: number
  }

  campaignId: string | null
  isTemplate: boolean
  createdAt: number
  updatedAt: number
}

export type Scene = {
  id: string
  name: string
  description: string
  objective: string
  mood: Mood
  opening: string

  mapImageDataUrl: string | null
  backgroundImageDataUrl: string | null
  soundtrackUrl: string | null

  enemyIds: string[]
  npcIds: string[]
  hooks: string[]
  triggers: RollTrigger[]
  /** Optional narrative graph edges used by the lightweight story editor. */
  connections?: Array<{
    id: string
    toSceneId: string
    label: string
    condition: string
    consequence: string
  }>

  campaignId: string
  arcId: string
  orderIndex: number
  isCompleted: boolean
  completedAt: number | null
  createdAt: number
  updatedAt: number
}

export type Arc = {
  id: string
  name: string
  description: string
  campaignId: string
  orderIndex: number
  createdAt: number
  updatedAt: number
}

export type Campaign = {
  id: string
  title: string
  system: string
  description: string
  coverDataUrl: string | null
  rulesetId?: RulesetId
  gameMasterUserId?: string
  entryPolicy?: CampaignEntryPolicy
  defaultSessionMode?: SessionMode
  createdAt: number
  updatedAt: number
}

export type CombatParticipant = {
  id: string
  characterId: string | null
  name: string
  initiative: number
  currentHp: number
  maxHp: number
  currentMp: number | null
  maxMp: number | null
  imageUri: string | null
  isPlayer: boolean
  isDefeated: boolean
  activeConditions: Condition[]
}

export type Combat = {
  id: string
  sceneId: string
  round: number
  currentTurnIndex: number
  participants: CombatParticipant[]
  isActive: boolean
  startedAt: number
  endedAt: number | null
}

export type SessionNote = {
  id: string
  createdAt: number
  text: string
  important: boolean
}

export type SessionState = {
  isActive: boolean
  activeCampaignId: string | null
  activeSceneId: string | null
  activeCombatId: string | null
  startedAt: number | null
  endedAt: number | null
  notes: SessionNote[]
}

export type SessionSummary = {
  id: string
  campaignId: string | null
  campaignTitle: string
  startedAt: number | null
  endedAt: number
  durationMs: number
  sceneNames: string[]
  npcNames: string[]
  defeatedEnemyNames: string[]
  importantNotes: string[]
}

export type SettingsState = {
  nextSessionAt: number
}

export type AudioState = {
  currentTrackUrl: string | null
  volume: number
  isPlaying: boolean
  isMuted: boolean
  loop?: boolean
}

export type GameSystem = 'DND5E' | '3DT'
export type DndAbilityKey = 'STR' | 'DEX' | 'CON' | 'INT' | 'WIS' | 'CHA'
export type ThreeDetSkillId =
  | 'ARTES'
  | 'ESPORTE'
  | 'INFLUENCIA'
  | 'LUTA'
  | 'MANHA'
  | 'MISTICA'
  | 'PERCEPCAO'
  | 'SABER'
  | 'SUSTENTO'

export type ThreeDetTraitId =
  | 'AGIL'
  | 'ARTEFATO'
  | 'ATAQUE_ESPECIAL'
  | 'CARISMATICO'
  | 'FORTE'
  | 'GENIO'
  | 'ILUSAO'
  | 'MAGIA'
  | 'RESOLUTO'
  | 'SENTIDO'
  | 'VIGOROSO'
  | 'ANTIPATICO'
  | 'ATRAPALHADO'
  | 'DIFERENTE'
  | 'FRACOTE'
  | 'FRAGIL'
  | 'INDECISO'
  | 'TAPADO'

export type ThreeDetArchetypeId = 'HUMANO' | 'ELFO' | 'KEMONO' | 'OSTEON'

export type ThreeDetCharacterData = {
  edition: 'VICTORY'
  archetypeId: ThreeDetArchetypeId | null
  skillIds: ThreeDetSkillId[]
  advantageIds: ThreeDetTraitId[]
  disadvantageIds: ThreeDetTraitId[]
  pointsBudget: number
  pointsSpent: number
  disadvantagePoints: number
  maxHp: number
  maxMp: number
}

export type DndCharacterData = {
  level: number
  class: string
  race: string
  background: string
  abilityScores: Record<DndAbilityKey, number>
  proficiencyBonus: number
  armorClass: number
  maxHp: number
  startingEquipment?: string[]
}

export type RewardRule = {
  id: string
  name: string
  criteria: string
  xp: number
  gold: number
}

export type RewardGrant = {
  characterId: string
  xp: number
  gold: number
  items: EquipmentItem[]
}

export type RewardEvent = {
  id: string
  sceneId: string
  combatId: string | null
  createdAt: number
  grants: RewardGrant[]
  notes: string
}

export type AppSnapshot = {
  version: 1
  campaigns: Campaign[]
  arcs: Arc[]
  scenes: Scene[]
  characters: Character[]
  combats: Combat[]
  session: SessionState
  settings: SettingsState
  audio: AudioState
  sessionHistory: SessionSummary[]
  rewardTables: RewardRule[]
  rewardEvents: RewardEvent[]
  v1: V1DomainState
}

export function calcMaxHp(resistance: number) {
  return Math.max(0, Math.floor(resistance) * 5)
}

export function calcMaxMp(resistance: number) {
  return Math.max(0, Math.floor(resistance) * 5)
}

export function calcVictoryMaxHp(resistance: number) {
  return Math.max(1, Math.floor(resistance) * 5)
}

export function calcVictoryMaxMp(skill: number) {
  return Math.max(1, Math.floor(skill) * 5)
}

export function isDndCharacter(character: Pick<Character, 'dnd'>) {
  return Boolean(character.dnd)
}

export function isThreeDetVictoryCharacter(character: Pick<Character, 'threeDet'>) {
  return character.threeDet?.edition === 'VICTORY'
}

function finiteOr(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

type CharacterResourceView = Pick<Character, 'currentHp' | 'currentMp' | 'resistance' | 'dnd' | 'threeDet' | 'ordem' | 'rulesetId'>

function usesOrdemCompatibleResources(character: Pick<CharacterResourceView, 'dnd' | 'threeDet' | 'ordem' | 'rulesetId'>) {
  return Boolean(
    character.ordem &&
    (character.rulesetId === 'ordem-compatible' || (!character.rulesetId && !character.dnd && !character.threeDet)),
  )
}

export function getCharacterMaxHp(character: Pick<CharacterResourceView, 'currentHp' | 'resistance' | 'dnd' | 'threeDet' | 'ordem' | 'rulesetId'>) {
  const ordemMaximum = character.ordem?.resources?.health?.max
  if (usesOrdemCompatibleResources(character) && Number.isFinite(ordemMaximum)) {
    return Math.max(1, finiteOr(ordemMaximum!, character.currentHp || 1))
  }
  if (character.dnd?.maxHp != null) return Math.max(1, character.dnd.maxHp)
  if (character.threeDet?.maxHp != null) return Math.max(1, character.threeDet.maxHp)
  return Math.max(1, calcMaxHp(character.resistance) || character.currentHp || 1)
}

export function getCharacterMaxMp(character: Pick<CharacterResourceView, 'currentMp' | 'resistance' | 'dnd' | 'threeDet' | 'ordem' | 'rulesetId'>) {
  const ordemMaximum = character.ordem?.resources?.effort?.max
  if (usesOrdemCompatibleResources(character) && Number.isFinite(ordemMaximum)) {
    return Math.max(0, finiteOr(ordemMaximum!, character.currentMp || 0))
  }
  if (character.threeDet?.maxMp != null) return Math.max(1, character.threeDet.maxMp)
  if (character.dnd) return 0
  return Math.max(0, calcMaxMp(character.resistance) || character.currentMp || 0)
}

export function getCharacterCurrentHp(character: Pick<CharacterResourceView, 'currentHp' | 'currentMp' | 'resistance' | 'dnd' | 'threeDet' | 'ordem' | 'rulesetId'>) {
  const ordemCurrent = character.ordem?.resources?.health?.current
  const current = usesOrdemCompatibleResources(character) && Number.isFinite(ordemCurrent) ? ordemCurrent! : character.currentHp
  return Math.max(0, Math.min(getCharacterMaxHp(character), finiteOr(current, 0)))
}

export function getCharacterCurrentMp(character: Pick<CharacterResourceView, 'currentHp' | 'currentMp' | 'resistance' | 'dnd' | 'threeDet' | 'ordem' | 'rulesetId'>) {
  const ordemCurrent = character.ordem?.resources?.effort?.current
  const current = usesOrdemCompatibleResources(character) && Number.isFinite(ordemCurrent) ? ordemCurrent! : character.currentMp
  return Math.max(0, Math.min(getCharacterMaxMp(character), finiteOr(current, 0)))
}

export function synchronizeCharacterResourceAdapters(
  character: Character,
  requestedHp = getCharacterCurrentHp(character),
  requestedMp = getCharacterCurrentMp(character),
): Character {
  const maxHp = getCharacterMaxHp(character)
  const maxMp = getCharacterMaxMp(character)
  const currentHp = Math.max(0, Math.min(maxHp, finiteOr(requestedHp, 0)))
  const currentMp = Math.max(0, Math.min(maxMp, finiteOr(requestedMp, 0)))

  const ordem = character.ordem
  if (!usesOrdemCompatibleResources(character) || !ordem) return { ...character, currentHp, currentMp }
  const health = ordem.resources?.health ?? { current: currentHp, max: maxHp }
  const effort = ordem.resources?.effort ?? { current: currentMp, max: maxMp }

  return {
    ...character,
    currentHp,
    currentMp,
    ordem: {
      ...ordem,
      resources: {
        ...ordem.resources,
        health: { ...health, current: currentHp, max: maxHp },
        effort: { ...effort, current: currentMp, max: maxMp },
      },
    },
  }
}
