/**
 * Runtime validation and server-side projection sanitization for the LAN/online
 * WebSocket protocol. This module deliberately has no runtime dependencies.
 */

export const MAX_WS_PAYLOAD_BYTES = 1024 * 1024
export const STAGE_KINDS = new Set(['scene', 'image', 'npc_reveal', 'map', 'combat', 'reward', 'message'])
export const STAGE_TRANSITIONS = new Set(['fade', 'zoom', 'reveal', 'reward'])
export const EVENT_KINDS = new Set(['dice', 'message', 'feedback', 'consent', 'system', 'reward', 'grant'])

const MESSAGE_TYPES = new Set([
  'auth:login',
  'host:create',
  'player:join',
  'participant:approve',
  'session:state',
  'stage:present',
  'event:send',
  'session:end',
])
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
const PROJECTION_KEYS = new Set(['campaign', 'session', 'scene', 'combat', 'characters', 'audio', 'mapState', 'updatedAt'])
const CAMPAIGN_KEYS = new Set(['id', 'title', 'system', 'description', 'coverDataUrl', 'rulesetId', 'defaultSessionMode', 'createdAt', 'updatedAt'])
const SESSION_KEYS = new Set(['isActive', 'startedAt', 'endedAt', 'activeSceneId', 'activeCombatId'])
const SCENE_KEYS = new Set([
  'id', 'name', 'description', 'objective', 'mood', 'opening', 'mapImageDataUrl',
  'backgroundImageDataUrl', 'soundtrackUrl', 'campaignId', 'arcId', 'orderIndex',
  'isCompleted', 'completedAt', 'createdAt', 'updatedAt',
])
const CHARACTER_KEYS = new Set([
  'id', 'name', 'type', 'role', 'imageUri', 'portraitUri', 'tags', 'strength', 'skill',
  'resistance', 'armor', 'firepower', 'currentHp', 'currentMp', 'activeConditions', 'xp',
  'gold', 'personality', 'speechStyle', 'mannerisms', 'goal', 'quickPhrases', 'advantages',
  'disadvantages', 'equipment', 'powers', 'threeDet', 'dnd', 'rulesetId', 'lifeStatus',
  'ordem', 'creationMode', 'campaignId', 'isTemplate', 'createdAt', 'updatedAt',
])
const COMBAT_KEYS = new Set(['id', 'sceneId', 'round', 'currentTurnIndex', 'participants', 'isActive', 'startedAt', 'endedAt'])
const COMBAT_PARTICIPANT_KEYS = new Set([
  'id', 'characterId', 'name', 'initiative', 'currentHp', 'maxHp', 'currentMp', 'maxMp',
  'imageUri', 'isPlayer', 'isNPC', 'isDefeated', 'activeConditions',
])
const AUDIO_KEYS = new Set(['currentTrackUrl', 'volume', 'isPlaying', 'isMuted', 'loop'])
const MAP_KEYS = new Set(['viewport', 'canvasSize', 'tokens', 'showGrid', 'fogEnabled', 'revealedAreas'])
const VIEWPORT_KEYS = new Set(['zoom', 'offsetX', 'offsetY'])
const CANVAS_SIZE_KEYS = new Set(['width', 'height'])
const MAP_TOKEN_KEYS = new Set(['id', 'characterId', 'name', 'kind', 'imageUri', 'x', 'y', 'scale', 'rotation'])
const REVEALED_AREA_KEYS = new Set(['id', 'x', 'y', 'radius'])
const DICE_PAYLOAD_KEYS = new Set([
  'expression', 'rolls', 'kept', 'total', 'result', 'outcome', 'attributeId', 'attributeValue',
  'bonus', 'difficulty', 'context', 'characterId', 'targetId', 'damage', 'label', 'diceCount',
])
const THREE_DET_KEYS = new Set([
  'edition', 'archetypeId', 'skillIds', 'advantageIds', 'disadvantageIds',
  'pointsBudget', 'pointsSpent', 'disadvantagePoints', 'maxHp', 'maxMp',
])
const DND_KEYS = new Set([
  'level', 'class', 'race', 'background', 'abilityScores', 'proficiencyBonus',
  'armorClass', 'maxHp', 'startingEquipment',
])
const DND_ABILITY_KEYS = new Set(['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'])
const REWARD_PAYLOAD_KEYS = new Set([
  'characterId', 'xp', 'progression', 'gold', 'money', 'amount', 'resourceId',
  'item', 'items', 'currency', 'achievement', 'campaignAchievement',
  'description', 'title', 'grants',
])
const REWARD_ITEM_KEYS = new Set(['id', 'name', 'type', 'description', 'quantity', 'amount', 'imageUri'])
const SYSTEM_PAYLOAD_KEYS = new Set([
  'code', 'message', 'detail', 'status', 'characterId', 'participantId',
  'sessionId', 'value',
])

export class ProtocolValidationError extends Error {
  constructor(message, code = 'INVALID_MESSAGE') {
    super(message)
    this.name = 'ProtocolValidationError'
    this.code = code
  }
}

function invalid(message) {
  throw new ProtocolValidationError(message)
}

export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function requireObject(value, label) {
  if (!isPlainObject(value)) invalid(`${label} deve ser um objeto.`)
  return value
}

function strictKeys(value, allowed, label) {
  requireObject(value, label)
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) invalid(`Campo não permitido em ${label}: ${key}.`)
  }
}

function cleanText(value, max, label, { optional = false, empty = false } = {}) {
  if (value == null && optional) return undefined
  if (typeof value !== 'string') invalid(`${label} deve ser texto.`)
  const result = value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
  if (!empty && result.length === 0) invalid(`${label} é obrigatório.`)
  if (result.length > max) invalid(`${label} excede ${max} caracteres.`)
  return result
}

function cleanId(value, max, label, optional = false) {
  const result = cleanText(value, max, label, { optional })
  if (result === undefined) return undefined
  if (!/^[A-Za-z0-9._:-]+$/.test(result)) invalid(`${label} contém caracteres inválidos.`)
  return result
}

function finiteNumber(value, label, { optional = false, min = -1e12, max = 1e12 } = {}) {
  if (value == null && optional) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    invalid(`${label} deve ser um número finito válido.`)
  }
  return value
}

function optionalBoolean(value, label) {
  if (value == null) return undefined
  if (typeof value !== 'boolean') invalid(`${label} deve ser booleano.`)
  return value
}

/** Reject dangerous keys and resource-exhaustion shapes before any spread/copy. */
export function assertSafeJson(value) {
  const budget = { nodes: 0 }
  const visit = (current, depth) => {
    budget.nodes += 1
    if (budget.nodes > 12_000) invalid('Mensagem possui elementos demais.')
    if (depth > 14) invalid('Mensagem excede a profundidade permitida.')
    if (current == null || typeof current === 'boolean') return
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) invalid('Mensagem contém número inválido.')
      return
    }
    if (typeof current === 'string') {
      if (current.length > 800_000) invalid('Mensagem contém texto grande demais.')
      return
    }
    if (Array.isArray(current)) {
      if (current.length > 256) invalid('Mensagem contém lista grande demais.')
      for (const item of current) visit(item, depth + 1)
      return
    }
    if (!isPlainObject(current)) invalid('Mensagem contém valor não suportado.')
    const keys = Object.keys(current)
    if (keys.length > 128) invalid('Mensagem contém campos demais.')
    for (const key of keys) {
      if (DANGEROUS_KEYS.has(key)) invalid('Mensagem contém chave insegura.')
      visit(current[key], depth + 1)
    }
  }
  visit(value, 0)
}

function cloneAllowed(value, allowed, label) {
  if (value == null) return null
  requireObject(value, label)
  const result = {}
  for (const key of Object.keys(value)) {
    if (allowed.has(key)) result[key] = structuredClone(value[key])
  }
  return result
}

function sanitizeMediaUrl(value, label, max = 600_000) {
  if (value == null || value === '') return null
  const result = cleanText(value, max, label)
  if (/^data:/i.test(result)) {
    if (!/^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\r\n]+$/i.test(result)) {
      invalid(`${label} contém data URL não suportada.`)
    }
    return result
  }
  try {
    const parsed = new URL(result)
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      invalid(`${label} usa URL não permitida.`)
    }
    return parsed.href
  } catch {
    invalid(`${label} deve ser uma URL HTTP(S) ou imagem data URL.`)
  }
}

function optionalTextField(source, target, key, max, label, { id = false, nullable = false } = {}) {
  if (!(key in source)) return
  if (source[key] == null && nullable) {
    target[key] = null
    return
  }
  target[key] = id
    ? cleanId(source[key], max, `${label}.${key}`)
    : cleanText(source[key], max, `${label}.${key}`, { empty: true })
}

function optionalNumberField(source, target, key, label, { nullable = false, min = -1e12, max = 1e12 } = {}) {
  if (!(key in source)) return
  if (source[key] == null && nullable) {
    target[key] = null
    return
  }
  target[key] = finiteNumber(source[key], `${label}.${key}`, { min, max })
}

function optionalBooleanField(source, target, key, label) {
  if (!(key in source)) return
  if (typeof source[key] !== 'boolean') invalid(`${label}.${key} deve ser booleano.`)
  target[key] = source[key]
}

function sanitizeStringArray(value, label, maxItems = 100, maxLength = 500) {
  if (!Array.isArray(value) || value.length > maxItems) invalid(`${label} deve ser uma lista limitada.`)
  return value.map((entry, index) => cleanText(entry, maxLength, `${label}[${index}]`, { empty: true }))
}

function sanitizeCampaign(value) {
  if (value == null) return null
  const result = cloneAllowed(value, CAMPAIGN_KEYS, 'projection.campaign')
  for (const key of ['id', 'title', 'system', 'description', 'rulesetId', 'defaultSessionMode']) {
    if (key in result) optionalTextField(result, result, key, key === 'description' ? 4_000 : 180, 'projection.campaign', { id: key === 'id' })
  }
  if ('coverDataUrl' in result) result.coverDataUrl = sanitizeMediaUrl(result.coverDataUrl, 'projection.campaign.coverDataUrl')
  for (const key of ['createdAt', 'updatedAt']) optionalNumberField(result, result, key, 'projection.campaign', { min: 0, max: 9e15 })
  return result
}

function sanitizeSession(value) {
  if (value == null) return null
  const result = cloneAllowed(value, SESSION_KEYS, 'projection.session')
  optionalBooleanField(result, result, 'isActive', 'projection.session')
  for (const key of ['startedAt', 'endedAt']) optionalNumberField(result, result, key, 'projection.session', { nullable: true, min: 0, max: 9e15 })
  for (const key of ['activeSceneId', 'activeCombatId']) optionalTextField(result, result, key, 100, 'projection.session', { id: true, nullable: true })
  return result
}

function sanitizeScene(value) {
  if (value == null) return null
  const result = cloneAllowed(value, SCENE_KEYS, 'projection.scene')
  for (const key of ['id', 'campaignId', 'arcId']) optionalTextField(result, result, key, 100, 'projection.scene', { id: true })
  for (const key of ['name', 'mood']) optionalTextField(result, result, key, 180, 'projection.scene')
  for (const key of ['description', 'objective', 'opening']) optionalTextField(result, result, key, 4_000, 'projection.scene')
  for (const key of ['mapImageDataUrl', 'backgroundImageDataUrl']) {
    if (key in result) result[key] = sanitizeMediaUrl(result[key], `projection.scene.${key}`)
  }
  if ('soundtrackUrl' in result) result.soundtrackUrl = sanitizeAudioUrl(result.soundtrackUrl, 'projection.scene.soundtrackUrl')
  for (const key of ['orderIndex', 'createdAt', 'updatedAt']) optionalNumberField(result, result, key, 'projection.scene', { min: 0, max: 9e15 })
  optionalNumberField(result, result, 'completedAt', 'projection.scene', { nullable: true, min: 0, max: 9e15 })
  optionalBooleanField(result, result, 'isCompleted', 'projection.scene')
  return result
}

function sanitizeAudioUrl(value, label) {
  if (value == null || value === '') return null
  const result = cleanText(value, 600_000, label)
  if (/^blob:https?:\/\//i.test(result) && result.length <= 2_000) return result
  if (/^data:audio\/(?:mpeg|mp3|ogg|wav|webm);base64,[a-z0-9+/=\r\n]+$/i.test(result)) return result
  try {
    const parsed = new URL(result)
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) invalid(`${label} usa URL não permitida.`)
    return parsed.href
  } catch {
    invalid(`${label} deve ser uma URL de áudio permitida.`)
  }
}

function sanitizeAudio(value) {
  if (value == null) return null
  const result = cloneAllowed(value, AUDIO_KEYS, 'projection.audio')
  if ('currentTrackUrl' in result) result.currentTrackUrl = sanitizeAudioUrl(result.currentTrackUrl, 'projection.audio.currentTrackUrl')
  optionalNumberField(result, result, 'volume', 'projection.audio', { min: 0, max: 1 })
  for (const key of ['isPlaying', 'isMuted', 'loop']) optionalBooleanField(result, result, key, 'projection.audio')
  return result
}

function sanitizeConditions(value, label) {
  if (!Array.isArray(value) || value.length > 64) invalid(`${label} inválido.`)
  return value.map((entry, index) => {
    requireObject(entry, `${label}[${index}]`)
    const result = {}
    for (const key of ['id', 'type', 'name', 'description']) {
      if (key in entry) optionalTextField(entry, result, key, key === 'description' ? 1_000 : 160, `${label}[${index}]`, { id: key === 'id' })
    }
    for (const key of ['duration', 'value', 'appliedAt']) optionalNumberField(entry, result, key, `${label}[${index}]`, { min: -1e9, max: 9e15 })
    return result
  })
}

function sanitizeEquipment(value, label) {
  if (!Array.isArray(value) || value.length > 200) invalid(`${label} inválido.`)
  const allowed = new Set(['id', 'name', 'type', 'description', 'bonusF', 'bonusH', 'bonusR', 'bonusA', 'bonusPdF', 'special', 'imageUri', 'isEquipped'])
  return value.map((entry, index) => {
    const item = cloneAllowed(entry, allowed, `${label}[${index}]`)
    for (const key of ['id', 'name', 'type', 'description', 'special']) optionalTextField(item, item, key, key === 'description' ? 2_000 : 200, `${label}[${index}]`, { id: key === 'id' })
    for (const key of ['bonusF', 'bonusH', 'bonusR', 'bonusA', 'bonusPdF']) optionalNumberField(item, item, key, `${label}[${index}]`, { min: -1e6, max: 1e6 })
    optionalBooleanField(item, item, 'isEquipped', `${label}[${index}]`)
    if ('imageUri' in item) item.imageUri = sanitizeMediaUrl(item.imageUri, `${label}[${index}].imageUri`, 300_000)
    return item
  })
}

function sanitizePowers(value, label) {
  if (!Array.isArray(value) || value.length > 200) invalid(`${label} inválido.`)
  const allowed = new Set(['id', 'name', 'description', 'mpCost', 'target', 'testReminder', 'onSuccess', 'onFailure', 'damage', 'range', 'areaEffect'])
  return value.map((entry, index) => {
    const item = cloneAllowed(entry, allowed, `${label}[${index}]`)
    for (const key of ['id', 'name', 'description', 'target', 'testReminder', 'onSuccess', 'onFailure', 'damage', 'range']) {
      optionalTextField(item, item, key, key === 'description' ? 2_000 : 500, `${label}[${index}]`, { id: key === 'id', nullable: ['testReminder', 'onSuccess', 'onFailure', 'damage'].includes(key) })
    }
    optionalNumberField(item, item, 'mpCost', `${label}[${index}]`, { nullable: true, min: 0, max: 1e6 })
    optionalBooleanField(item, item, 'areaEffect', `${label}[${index}]`)
    return item
  })
}

function sanitizeNumberRecord(value, label, maxKeys = 64) {
  requireObject(value, label)
  if (Object.keys(value).length > maxKeys) invalid(`${label} contém campos demais.`)
  const result = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!/^[A-Za-z0-9._:-]{1,100}$/.test(key)) invalid(`${label} contém chave inválida.`)
    result[key] = finiteNumber(entry, `${label}.${key}`, { min: -1e6, max: 1e6 })
  }
  return result
}

function sanitizeOrdem(value, label) {
  requireObject(value, label)
  const allowed = new Set(['origin', 'path', 'progression', 'attributes', 'skills', 'resources', 'abilities', 'biography', 'appearance'])
  const result = cloneAllowed(value, allowed, label)
  for (const key of ['origin', 'path', 'biography', 'appearance']) optionalTextField(result, result, key, 4_000, label)
  optionalNumberField(result, result, 'progression', label, { min: 0, max: 1e6 })
  if ('attributes' in result) result.attributes = sanitizeNumberRecord(result.attributes, `${label}.attributes`, 32)
  if ('skills' in result) result.skills = sanitizeNumberRecord(result.skills, `${label}.skills`, 128)
  if ('resources' in result) {
    requireObject(result.resources, `${label}.resources`)
    if (Object.keys(result.resources).length > 32) invalid(`${label}.resources contém campos demais.`)
    const resources = {}
    for (const [key, entry] of Object.entries(result.resources)) {
      if (!/^[A-Za-z0-9._:-]{1,100}$/.test(key)) invalid(`${label}.resources contém chave inválida.`)
      strictKeys(entry, new Set(['current', 'max']), `${label}.resources.${key}`)
      resources[key] = {
        current: finiteNumber(entry.current, `${label}.resources.${key}.current`, { min: -1e6, max: 1e6 }),
        max: finiteNumber(entry.max, `${label}.resources.${key}.max`, { min: 0, max: 1e6 }),
      }
    }
    result.resources = resources
  }
  if ('abilities' in result) result.abilities = sanitizeStringArray(result.abilities, `${label}.abilities`, 200, 500)
  return result
}

function sanitizeThreeDet(value, label) {
  strictKeys(value, THREE_DET_KEYS, label)
  if (value.edition !== 'VICTORY') invalid(`${label}.edition inválido.`)
  const result = { edition: 'VICTORY' }
  optionalTextField(value, result, 'archetypeId', 100, label, { id: true, nullable: true })
  for (const key of ['skillIds', 'advantageIds', 'disadvantageIds']) {
    if (key in value) result[key] = sanitizeStringArray(value[key], `${label}.${key}`, 100, 100)
  }
  for (const key of ['pointsBudget', 'pointsSpent', 'disadvantagePoints', 'maxHp', 'maxMp']) {
    optionalNumberField(value, result, key, label, { min: 0, max: 1_000_000 })
  }
  return result
}

function sanitizeDnd(value, label) {
  strictKeys(value, DND_KEYS, label)
  const result = {}
  optionalNumberField(value, result, 'level', label, { min: 1, max: 20 })
  for (const key of ['class', 'race', 'background']) optionalTextField(value, result, key, 180, label)
  optionalNumberField(value, result, 'proficiencyBonus', label, { min: -100, max: 100 })
  optionalNumberField(value, result, 'armorClass', label, { min: -1_000, max: 1_000 })
  optionalNumberField(value, result, 'maxHp', label, { min: 0, max: 1_000_000 })
  if ('abilityScores' in value) {
    strictKeys(value.abilityScores, DND_ABILITY_KEYS, `${label}.abilityScores`)
    result.abilityScores = {}
    for (const key of DND_ABILITY_KEYS) {
      if (key in value.abilityScores) {
        result.abilityScores[key] = finiteNumber(value.abilityScores[key], `${label}.abilityScores.${key}`, { min: -100, max: 100 })
      }
    }
  }
  if ('startingEquipment' in value) result.startingEquipment = sanitizeStringArray(value.startingEquipment, `${label}.startingEquipment`, 100, 500)
  return result
}

function sanitizeCharacter(value, index) {
  const label = `projection.characters[${index}]`
  const result = cloneAllowed(value, CHARACTER_KEYS, label)
  for (const key of ['id', 'campaignId']) optionalTextField(result, result, key, 100, label, { id: true, nullable: key === 'campaignId' })
  for (const key of ['name', 'type', 'role', 'personality', 'speechStyle', 'goal', 'rulesetId', 'lifeStatus', 'creationMode']) optionalTextField(result, result, key, key === 'personality' || key === 'goal' ? 2_000 : 180, label)
  for (const key of ['imageUri', 'portraitUri']) if (key in result) result[key] = sanitizeMediaUrl(result[key], `${label}.${key}`, 300_000)
  for (const key of ['tags', 'mannerisms', 'quickPhrases', 'advantages', 'disadvantages']) {
    if (key in result) result[key] = sanitizeStringArray(result[key], `${label}.${key}`, 200, 500)
  }
  for (const key of ['strength', 'skill', 'resistance', 'armor', 'firepower', 'currentHp', 'currentMp', 'xp', 'gold', 'createdAt', 'updatedAt']) {
    optionalNumberField(result, result, key, label, { min: -1e9, max: 9e15 })
  }
  if ('activeConditions' in result) result.activeConditions = sanitizeConditions(result.activeConditions, `${label}.activeConditions`)
  if ('equipment' in result) result.equipment = sanitizeEquipment(result.equipment, `${label}.equipment`)
  if ('powers' in result) result.powers = sanitizePowers(result.powers, `${label}.powers`)
  if ('threeDet' in result) result.threeDet = sanitizeThreeDet(result.threeDet, `${label}.threeDet`)
  if ('dnd' in result) result.dnd = sanitizeDnd(result.dnd, `${label}.dnd`)
  if ('ordem' in result) result.ordem = sanitizeOrdem(result.ordem, `${label}.ordem`)
  optionalBooleanField(result, result, 'isTemplate', label)
  return result
}

function sanitizeCombat(value) {
  if (value == null) return null
  const result = cloneAllowed(value, COMBAT_KEYS, 'projection.combat')
  for (const key of ['id', 'sceneId']) optionalTextField(result, result, key, 100, 'projection.combat', { id: true })
  optionalNumberField(result, result, 'round', 'projection.combat', { min: 0, max: 1_000_000 })
  optionalNumberField(result, result, 'currentTurnIndex', 'projection.combat', { min: 0, max: 100 })
  optionalNumberField(result, result, 'startedAt', 'projection.combat', { min: 0, max: 9e15 })
  optionalNumberField(result, result, 'endedAt', 'projection.combat', { nullable: true, min: 0, max: 9e15 })
  optionalBooleanField(result, result, 'isActive', 'projection.combat')
  if (value.participants != null) {
    if (!Array.isArray(value.participants) || value.participants.length > 100) invalid('projection.combat.participants inválido.')
    result.participants = value.participants.map((entry, index) => {
      const label = `projection.combat.participants[${index}]`
      const item = cloneAllowed(entry, COMBAT_PARTICIPANT_KEYS, label)
      for (const key of ['id', 'characterId']) optionalTextField(item, item, key, 100, label, { id: true, nullable: key === 'characterId' })
      optionalTextField(item, item, 'name', 180, label)
      for (const key of ['initiative', 'currentHp', 'maxHp', 'currentMp', 'maxMp']) optionalNumberField(item, item, key, label, { nullable: ['currentMp', 'maxMp'].includes(key), min: -1e9, max: 1e9 })
      for (const key of ['isPlayer', 'isNPC', 'isDefeated']) optionalBooleanField(item, item, key, label)
      if ('imageUri' in item) item.imageUri = sanitizeMediaUrl(item.imageUri, `${label}.imageUri`, 300_000)
      if ('activeConditions' in item) item.activeConditions = sanitizeConditions(item.activeConditions, `${label}.activeConditions`)
      return item
    })
  } else {
    result.participants = []
  }
  return result
}

function sanitizeMapState(value) {
  if (value == null) return undefined
  strictKeys(value, MAP_KEYS, 'projection.mapState')
  const result = {}
  if (value.viewport != null) {
    strictKeys(value.viewport, VIEWPORT_KEYS, 'projection.mapState.viewport')
    result.viewport = {
      zoom: finiteNumber(value.viewport.zoom ?? 1, 'viewport.zoom', { min: 0.05, max: 20 }),
      offsetX: finiteNumber(value.viewport.offsetX ?? 0, 'viewport.offsetX', { min: -100_000, max: 100_000 }),
      offsetY: finiteNumber(value.viewport.offsetY ?? 0, 'viewport.offsetY', { min: -100_000, max: 100_000 }),
    }
  }
  if (value.canvasSize != null) {
    strictKeys(value.canvasSize, CANVAS_SIZE_KEYS, 'projection.mapState.canvasSize')
    result.canvasSize = {
      width: finiteNumber(value.canvasSize.width, 'mapState.canvasSize.width', { min: 1, max: 10_000 }),
      height: finiteNumber(value.canvasSize.height, 'mapState.canvasSize.height', { min: 1, max: 10_000 }),
    }
  }
  if (value.tokens != null) {
    if (!Array.isArray(value.tokens) || value.tokens.length > 128) invalid('mapState.tokens inválido.')
    result.tokens = value.tokens.map((entry, index) => {
      strictKeys(entry, MAP_TOKEN_KEYS, `mapState.tokens[${index}]`)
      const item = {
        id: cleanId(entry.id, 100, `mapState.tokens[${index}].id`),
        name: cleanText(entry.name ?? 'Token', 120, `mapState.tokens[${index}].name`),
        x: finiteNumber(entry.x, `mapState.tokens[${index}].x`, { min: -100_000, max: 100_000 }),
        y: finiteNumber(entry.y, `mapState.tokens[${index}].y`, { min: -100_000, max: 100_000 }),
      }
      const characterId = cleanId(entry.characterId, 100, `mapState.tokens[${index}].characterId`, true)
      if (characterId) item.characterId = characterId
      const kind = cleanText(entry.kind, 30, `mapState.tokens[${index}].kind`, { optional: true })
      if (kind) item.kind = kind
      if (entry.imageUri != null) item.imageUri = sanitizeMediaUrl(entry.imageUri, `mapState.tokens[${index}].imageUri`, 300_000)
      if (entry.scale != null) item.scale = finiteNumber(entry.scale, `mapState.tokens[${index}].scale`, { min: 0.05, max: 20 })
      if (entry.rotation != null) item.rotation = finiteNumber(entry.rotation, `mapState.tokens[${index}].rotation`, { min: -360_000, max: 360_000 })
      return item
    })
  }
  const showGrid = optionalBoolean(value.showGrid, 'mapState.showGrid')
  if (showGrid !== undefined) result.showGrid = showGrid
  const fogEnabled = optionalBoolean(value.fogEnabled, 'mapState.fogEnabled')
  if (fogEnabled !== undefined) result.fogEnabled = fogEnabled
  if (value.revealedAreas != null) {
    if (!Array.isArray(value.revealedAreas) || value.revealedAreas.length > 128) invalid('mapState.revealedAreas inválido.')
    result.revealedAreas = value.revealedAreas.map((entry, index) => {
      strictKeys(entry, REVEALED_AREA_KEYS, `mapState.revealedAreas[${index}]`)
      return {
        id: cleanId(entry.id, 100, `mapState.revealedAreas[${index}].id`),
        x: finiteNumber(entry.x, `mapState.revealedAreas[${index}].x`, { min: -100_000, max: 100_000 }),
        y: finiteNumber(entry.y, `mapState.revealedAreas[${index}].y`, { min: -100_000, max: 100_000 }),
        radius: finiteNumber(entry.radius, `mapState.revealedAreas[${index}].radius`, { min: 0, max: 100_000 }),
      }
    })
  }
  return result
}

/**
 * Accept only projection fields used by the player protocol. Private character
 * history/secrets/attachments and scene operational notes never enter storage.
 */
export function sanitizeProjection(value) {
  if (value == null) return null
  assertSafeJson(value)
  strictKeys(value, PROJECTION_KEYS, 'projection')
  const result = {
    campaign: sanitizeCampaign(value.campaign),
    session: sanitizeSession(value.session),
    scene: sanitizeScene(value.scene),
    combat: sanitizeCombat(value.combat),
    characters: [],
    audio: sanitizeAudio(value.audio),
    updatedAt: finiteNumber(value.updatedAt ?? Date.now(), 'projection.updatedAt', { min: 0, max: 9e15 }),
  }

  if (value.characters != null) {
    if (!Array.isArray(value.characters) || value.characters.length > 100) invalid('projection.characters inválido.')
    result.characters = value.characters.map(sanitizeCharacter)
  }

  const mapState = sanitizeMapState(value.mapState)
  if (mapState !== undefined) result.mapState = mapState
  return result
}

function tokenIsRevealed(token, areas) {
  if (typeof token?.x !== 'number' || typeof token?.y !== 'number') return false
  return areas.some((area) => {
    const dx = token.x - area.x
    const dy = token.y - area.y
    return dx * dx + dy * dy <= area.radius * area.radius
  })
}

/** Return the least-privilege view of a sanitized projection. */
export function projectProjectionForParticipant(projection, characterId) {
  if (!projection || !characterId) return projection ? { ...projection, characters: [], combat: sanitizeCombatForParticipant(projection.combat, null), mapState: sanitizeMapForParticipant(projection.mapState, null) } : projection
  return {
    ...projection,
    characters: Array.isArray(projection.characters)
      ? projection.characters.filter((character) => character?.id === characterId)
      : [],
    combat: sanitizeCombatForParticipant(projection.combat, characterId),
    mapState: sanitizeMapForParticipant(projection.mapState, characterId),
  }
}

function sanitizeCombatForParticipant(combat, characterId) {
  if (!combat) return combat
  return {
    ...combat,
    participants: Array.isArray(combat.participants)
      ? combat.participants.map((entry) => {
          if (characterId && (entry.characterId === characterId || entry.id === characterId)) return { ...entry }
          return {
            id: entry.id,
            characterId: entry.characterId ?? null,
            name: entry.name,
            initiative: entry.initiative,
            imageUri: entry.imageUri ?? null,
            isPlayer: Boolean(entry.isPlayer),
            isDefeated: Boolean(entry.isDefeated),
          }
        })
      : [],
  }
}

function sanitizeMapForParticipant(mapState, characterId) {
  if (!mapState) return mapState
  const areas = Array.isArray(mapState.revealedAreas) ? mapState.revealedAreas : []
  const fogEnabled = mapState.fogEnabled === true
  return {
    ...mapState,
    tokens: Array.isArray(mapState.tokens)
      ? mapState.tokens.filter((entry) => !fogEnabled ||
          (characterId && entry.characterId === characterId) || tokenIsRevealed(entry, areas))
      : [],
  }
}

export function sanitizeAudience(value) {
  requireObject(value, 'audience')
  if (value.kind === 'all' || value.kind === 'master') {
    strictKeys(value, new Set(['kind']), 'audience')
    return { kind: value.kind }
  }
  if (value.kind === 'participants') {
    strictKeys(value, new Set(['kind', 'participantIds']), 'audience')
    if (!Array.isArray(value.participantIds) || value.participantIds.length === 0 || value.participantIds.length > 32) {
      invalid('audience.participantIds deve conter entre 1 e 32 IDs.')
    }
    return {
      kind: 'participants',
      participantIds: [...new Set(value.participantIds.map((entry, index) => cleanId(entry, 100, `audience.participantIds[${index}]`)))],
    }
  }
  invalid('audience.kind inválido.')
}

export function sanitizeStage(value) {
  assertSafeJson(value)
  const allowed = new Set(['id', 'kind', 'title', 'body', 'imageUrl', 'entityId', 'transition', 'audience', 'createdAt'])
  strictKeys(value, allowed, 'stage')
  if (!STAGE_KINDS.has(value.kind)) invalid('stage.kind inválido.')
  const transition = value.transition ?? 'fade'
  if (!STAGE_TRANSITIONS.has(transition)) invalid('stage.transition inválido.')
  const result = {
    id: value.id == null ? undefined : cleanId(value.id, 100, 'stage.id'),
    kind: value.kind,
    title: cleanText(value.title ?? '', 180, 'stage.title', { empty: true }),
    body: cleanText(value.body ?? '', 4_000, 'stage.body', { empty: true }),
    transition,
    audience: sanitizeAudience(value.audience),
  }
  if (value.imageUrl != null) result.imageUrl = sanitizeMediaUrl(value.imageUrl, 'stage.imageUrl')
  if (value.entityId != null) result.entityId = cleanId(value.entityId, 100, 'stage.entityId')
  return result
}

function sanitizeDicePayload(value) {
  strictKeys(value, DICE_PAYLOAD_KEYS, 'event.payload')
  const result = {}
  for (const [key, entry] of Object.entries(value)) {
    if (['rolls', 'kept'].includes(key)) {
      if (!Array.isArray(entry) || entry.length > 100 || entry.some((item) => typeof item !== 'number' || !Number.isFinite(item))) invalid(`event.payload.${key} inválido.`)
      result[key] = [...entry]
    } else if (['total', 'result', 'attributeValue', 'bonus', 'difficulty', 'damage', 'diceCount'].includes(key)) {
      result[key] = finiteNumber(entry, `event.payload.${key}`, { min: -1_000_000, max: 1_000_000 })
    } else {
      result[key] = cleanText(entry, key === 'context' ? 500 : 160, `event.payload.${key}`, { empty: true })
    }
  }
  return result
}

function sanitizeRewardItem(value, label) {
  if (typeof value === 'string') return cleanText(value, 500, label)
  strictKeys(value, REWARD_ITEM_KEYS, label)
  const result = {}
  for (const key of ['id', 'name', 'type', 'description']) {
    optionalTextField(value, result, key, key === 'description' ? 2_000 : 200, label, { id: key === 'id' })
  }
  for (const key of ['quantity', 'amount']) optionalNumberField(value, result, key, label, { min: -1_000_000, max: 1_000_000 })
  if ('imageUri' in value) result.imageUri = sanitizeMediaUrl(value.imageUri, `${label}.imageUri`, 300_000)
  return result
}

function sanitizeRewardPayload(value, label = 'event.payload', { allowGrants = true } = {}) {
  strictKeys(value, REWARD_PAYLOAD_KEYS, label)
  const result = {}
  for (const key of ['characterId', 'resourceId']) optionalTextField(value, result, key, 100, label, { id: true })
  for (const key of ['achievement', 'campaignAchievement', 'description', 'title']) {
    optionalTextField(value, result, key, key === 'description' ? 2_000 : 300, label)
  }
  for (const key of ['xp', 'progression', 'gold', 'money', 'amount']) {
    optionalNumberField(value, result, key, label, { min: -1_000_000, max: 1_000_000 })
  }
  if ('item' in value) result.item = sanitizeRewardItem(value.item, `${label}.item`)
  if ('items' in value) {
    if (!Array.isArray(value.items) || value.items.length > 100) invalid(`${label}.items inválido.`)
    result.items = value.items.map((item, index) => sanitizeRewardItem(item, `${label}.items[${index}]`))
  }
  if ('currency' in value) result.currency = sanitizeNumberRecord(value.currency, `${label}.currency`, 32)
  if ('grants' in value) {
    if (!allowGrants || !Array.isArray(value.grants) || value.grants.length > 64) invalid(`${label}.grants inválido.`)
    result.grants = value.grants.map((grant, index) => sanitizeRewardPayload(grant, `${label}.grants[${index}]`, { allowGrants: false }))
  }
  return result
}

function sanitizeSystemPayload(value) {
  strictKeys(value, SYSTEM_PAYLOAD_KEYS, 'event.payload')
  const result = {}
  for (const key of ['code', 'status', 'characterId', 'participantId', 'sessionId']) {
    optionalTextField(value, result, key, 100, 'event.payload', { id: key.endsWith('Id') })
  }
  for (const key of ['message', 'detail']) optionalTextField(value, result, key, key === 'detail' ? 2_000 : 500, 'event.payload')
  optionalNumberField(value, result, 'value', 'event.payload', { min: -1_000_000, max: 1_000_000 })
  return result
}

function sanitizeEventPayload(kind, value) {
  requireObject(value, 'event.payload')
  if (kind === 'dice') return sanitizeDicePayload(value)
  if (kind === 'message') {
    strictKeys(value, new Set(['text']), 'event.payload')
    return { text: cleanText(value.text, 2_000, 'event.payload.text') }
  }
  if (kind === 'consent') {
    strictKeys(value, new Set(['accepted', 'audio', 'screen']), 'event.payload')
    if (typeof value.accepted !== 'boolean' || typeof value.audio !== 'boolean' || typeof value.screen !== 'boolean') invalid('Payload de consentimento inválido.')
    return { accepted: value.accepted, audio: value.audio, screen: value.screen }
  }
  if (kind === 'feedback') {
    strictKeys(value, new Set(['rating', 'tags', 'comment']), 'event.payload')
    if (!['excellent', 'good', 'neutral', 'bad'].includes(value.rating)) invalid('event.payload.rating inválido.')
    if (!Array.isArray(value.tags) || value.tags.length > 4 || value.tags.some((tag) => !['narrative', 'combat', 'pace', 'immersion'].includes(tag))) invalid('event.payload.tags inválido.')
    return { rating: value.rating, tags: [...new Set(value.tags)], comment: cleanText(value.comment ?? '', 1_000, 'event.payload.comment', { empty: true }) }
  }
  if (kind === 'reward' || kind === 'grant') return sanitizeRewardPayload(value)
  if (kind === 'system') return sanitizeSystemPayload(value)
  invalid('event.kind inválido.')
}

export function sanitizeEvent(value) {
  assertSafeJson(value)
  strictKeys(value, new Set(['kind', 'payload', 'audience']), 'event')
  if (!EVENT_KINDS.has(value.kind)) invalid('event.kind inválido.')
  return {
    kind: value.kind,
    payload: sanitizeEventPayload(value.kind, value.payload),
    audience: sanitizeAudience(value.audience),
  }
}

export function validateClientMessage(value) {
  assertSafeJson(value)
  requireObject(value, 'mensagem')
  if (!MESSAGE_TYPES.has(value.type)) invalid('Tipo de mensagem desconhecido.')

  switch (value.type) {
    case 'auth:login':
      strictKeys(value, new Set(['type', 'token']), 'auth:login')
      return { type: value.type, token: cleanText(value.token, 8_192, 'token') }
    case 'host:create': {
      strictKeys(value, new Set(['type', 'campaignId', 'campaignTitle', 'projection', 'resumeToken']), 'host:create')
      const resumeToken = cleanId(value.resumeToken, 100, 'resumeToken', true)
      return {
        type: value.type,
        campaignId: cleanId(value.campaignId ?? 'local', 100, 'campaignId'),
        campaignTitle: cleanText(value.campaignTitle ?? 'Sessão presencial', 160, 'campaignTitle'),
        projection: sanitizeProjection(value.projection),
        ...(resumeToken ? { resumeToken } : {}),
      }
    }
    case 'player:join': {
      strictKeys(value, new Set(['type', 'code', 'playerName', 'reconnectToken']), 'player:join')
      const code = cleanText(value.code, 12, 'code').toUpperCase()
      if (!/^[A-Z2-9]{8}$/.test(code)) invalid('Código de sessão inválido.')
      const reconnectToken = cleanId(value.reconnectToken, 100, 'reconnectToken', true)
      return {
        type: value.type,
        code,
        playerName: cleanText(value.playerName, 80, 'playerName'),
        ...(reconnectToken ? { reconnectToken } : {}),
      }
    }
    case 'participant:approve': {
      strictKeys(value, new Set(['type', 'participantId', 'approved', 'characterId']), 'participant:approve')
      if (typeof value.approved !== 'boolean') invalid('approved deve ser booleano.')
      const characterId = cleanId(value.characterId, 100, 'characterId', true)
      return { type: value.type, participantId: cleanId(value.participantId, 100, 'participantId'), approved: value.approved, ...(characterId ? { characterId } : {}) }
    }
    case 'session:state':
      strictKeys(value, new Set(['type', 'projection']), 'session:state')
      return { type: value.type, projection: sanitizeProjection(value.projection) }
    case 'stage:present':
      strictKeys(value, new Set(['type', 'stage']), 'stage:present')
      return { type: value.type, stage: sanitizeStage(value.stage) }
    case 'event:send':
      strictKeys(value, new Set(['type', 'actionId', 'event']), 'event:send')
      return { type: value.type, actionId: cleanId(value.actionId, 100, 'actionId'), event: sanitizeEvent(value.event) }
    case 'session:end':
      strictKeys(value, new Set(['type']), 'session:end')
      return { type: value.type }
    default:
      invalid('Tipo de mensagem desconhecido.')
  }
}
