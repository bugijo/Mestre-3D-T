/**
 * lan-server.mjs — Dual-mode (LAN + ONLINE) server for the RPG V1 session
 *
 * LAN mode:    serves Vite SPA + WebSocket, persists sessions to .data/lan-sessions.json
 * ONLINE mode: serves built SPA + WebSocket, persists sessions to Supabase (service role)
 *
 * Run:   node server/lan-server.mjs
 * Env:   APP_MODE=lan|online  (default: lan)
 */

import http from 'node:http'
import { networkInterfaces } from 'node:os'
import { randomBytes } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { dirname, extname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { WebSocketServer, WebSocket } from 'ws'
import QRCode from 'qrcode'
import { claimOnlineSessionEvent, flushPersistence, saveSession, loadSessions, verifyToken, signUpUser, signInUser } from './persistence.mjs'
import { parseHost, validateOrigin } from './origin-validator.mjs'
import { getConfig } from './app-config.mjs'
import { HttpError, respondToHttpFailure } from './http-boundary.mjs'
import { SessionMessageQueue } from './session-message-queue.mjs'
import {
  MAX_WS_PAYLOAD_BYTES,
  ProtocolValidationError,
  projectProjectionForParticipant,
  sanitizeEvent,
  sanitizeProjection,
  sanitizeStage,
  validateClientMessage,
} from './protocol-validation.mjs'

const rootDir = normalize(join(dirname(fileURLToPath(import.meta.url)), '..'))
const config = getConfig()
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MASTER_ACTIONS = new Set(['reward', 'grant', 'system'])
const PLAYER_ACTIONS = new Set(['dice', 'message', 'feedback', 'consent'])
const MAX_SESSIONS = 32
const MAX_PARTICIPANTS = 64
const MAX_STAGE_HISTORY = 20
const MAX_ACTION_IDS = 5_000
const MAX_CLIENT_BUFFER = 1024 * 1024
const MAX_STAGE_HISTORY_BYTES = 2 * 1024 * 1024
const MAX_EVENT_HISTORY_BYTES = 2 * 1024 * 1024
const sessions = new Map()
let persistTimer = null
const PERSIST_INTERVAL = 10_000
let persistIntervalTimer = null
let persistenceTail = Promise.resolve()
let shuttingDown = false
const requestRateLimits = new Map()
const sessionMessageQueue = new SessionMessageQueue()

function token(size = 24) {
  return randomBytes(size).toString('base64url')
}

function jwtExpiresAt(accessToken) {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'))
    return Number.isFinite(payload?.exp) ? payload.exp * 1_000 : 0
  } catch {
    return 0
  }
}

function shortCode() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    let value = ''
    const bytes = randomBytes(8)
    for (let index = 0; index < 8; index += 1) value += alphabet[bytes[index] % alphabet.length]
    if (!sessions.has(value)) return value
  }
  throw new Error('Não foi possível gerar um código de sessão único.')
}

function publicParticipant(participant, includeToken = false) {
  const result = {
    id: participant.id,
    playerName: participant.playerName,
    characterId: participant.characterId,
    status: participant.status,
    connected: participant.connected,
    joinedAt: participant.joinedAt,
    lastSeenAt: participant.lastSeenAt,
  }
  if (includeToken) result.reconnectToken = participant.reconnectToken
  return result
}

function trimHistory(entries, maxEntries, maxBytes) {
  const candidates = entries.slice(-maxEntries)
  const result = []
  let totalBytes = 2
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const entryBytes = Buffer.byteLength(JSON.stringify(candidates[index]), 'utf8') + 1
    if (result.length > 0 && totalBytes + entryBytes > maxBytes) break
    result.unshift(candidates[index])
    totalBytes += entryBytes
  }
  return result
}

function serializableSession(session) {
  return {
    id: session.id,
    code: session.code,
    masterToken: session.masterToken,
    masterUserId: session.masterUserId || null,
    campaignId: session.campaignId,
    campaignTitle: session.campaignTitle,
    mode: session.mode,
    status: session.status,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    seq: session.seq,
    projection: session.projection,
    stage: session.stage,
    stageHistory: trimHistory(session.stageHistory, MAX_STAGE_HISTORY, MAX_STAGE_HISTORY_BYTES),
    events: trimHistory(session.events, 200, MAX_EVENT_HISTORY_BYTES),
    actionIds: Array.from(session.actionIds).slice(-MAX_ACTION_IDS),
    participants: Array.from(session.participants.values()).map((participant) => ({ ...publicParticipant(participant, true), connected: false })),
  }
}

function hydrateStage(raw) {
  try {
    const stage = sanitizeStage(raw)
    return {
      ...stage,
      id: stage.id || token(10),
      createdAt: typeof raw?.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    }
  } catch {
    return null
  }
}

function hydrateEvent(raw) {
  try {
    if (!raw || typeof raw.id !== 'string' || typeof raw.actionId !== 'string') return null
    if (raw.id.length > 100 || raw.actionId.length > 100 || !/^[A-Za-z0-9._:-]+$/.test(raw.actionId)) return null
    const validated = sanitizeEvent({ kind: raw.kind, payload: raw.payload, audience: raw.audience })
    const actor = raw.actor && typeof raw.actor === 'object' && !Array.isArray(raw.actor)
      ? {
          role: raw.actor.role === 'master' ? 'master' : 'player',
          id: typeof raw.actor.id === 'string' ? raw.actor.id.slice(0, 100) : 'unknown',
          name: typeof raw.actor.name === 'string' ? raw.actor.name.slice(0, 80) : 'Participante',
          ...(typeof raw.actor.characterId === 'string' ? { characterId: raw.actor.characterId.slice(0, 100) } : {}),
        }
      : { role: 'player', id: 'unknown', name: 'Participante' }
    return {
      id: raw.id,
      actionId: raw.actionId,
      ...validated,
      actor,
      createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
      seq: Number.isSafeInteger(raw.seq) && raw.seq >= 0 ? raw.seq : null,
    }
  } catch {
    return null
  }
}

function hydrateSession(raw) {
  let projection = null
  try {
    projection = sanitizeProjection(raw?.projection)
  } catch {
    projection = null
  }
  const participants = Array.isArray(raw?.participants)
    ? raw.participants.slice(0, MAX_PARTICIPANTS).filter((participant) =>
        participant && typeof participant.id === 'string' && typeof participant.reconnectToken === 'string')
        .map((participant) => ({
          id: participant.id,
          reconnectToken: participant.reconnectToken,
          playerName: typeof participant.playerName === 'string' ? participant.playerName.slice(0, 80) : 'Jogador',
          characterId: typeof participant.characterId === 'string' ? participant.characterId : null,
          status: ['pending', 'approved', 'declined'].includes(participant.status) ? participant.status : 'pending',
          connected: false,
          joinedAt: Number.isFinite(participant.joinedAt) ? participant.joinedAt : Date.now(),
          lastSeenAt: Number.isFinite(participant.lastSeenAt) ? participant.lastSeenAt : Date.now(),
          activeSocket: null,
        }))
    : []
  const stageHistory = trimHistory((Array.isArray(raw?.stageHistory) ? raw.stageHistory : raw?.stage ? [raw.stage] : [])
    .slice(-MAX_STAGE_HISTORY)
    .map(hydrateStage)
    .filter(Boolean), MAX_STAGE_HISTORY, MAX_STAGE_HISTORY_BYTES)
  const stage = hydrateStage(raw?.stage) || stageHistory.at(-1) || null
  const session = {
    id: typeof raw?.id === 'string' ? raw.id : token(12),
    code: raw?.code,
    masterToken: typeof raw?.masterToken === 'string' ? raw.masterToken.slice(0, 100) : '',
    masterUserId: typeof raw?.masterUserId === 'string' ? raw.masterUserId : null,
    campaignId: typeof raw?.campaignId === 'string' ? raw.campaignId : '',
    campaignTitle: typeof raw?.campaignTitle === 'string' ? raw.campaignTitle.slice(0, 160) : 'Sessão presencial',
    mode: raw?.mode || 'in_person',
    status: raw?.status === 'ended' ? 'ended' : 'active',
    createdAt: Number.isFinite(raw?.createdAt) ? raw.createdAt : Date.now(),
    updatedAt: Number.isFinite(raw?.updatedAt) ? raw.updatedAt : Date.now(),
    seq: Number.isSafeInteger(raw?.seq) && raw.seq >= 0 ? raw.seq : 0,
    projection,
    stage,
    stageHistory,
    events: Array.isArray(raw?.events) ? trimHistory(raw.events.slice(-200).map(hydrateEvent).filter(Boolean), 200, MAX_EVENT_HISTORY_BYTES) : [],
    participants: new Map(participants.map((participant) => [participant.id, participant])),
    clients: new Set(),
    ending: false,
    actionIds: new Set(Array.isArray(raw?.actionIds)
      ? raw.actionIds.filter((entry) => typeof entry === 'string' && entry.length <= 100 && /^[A-Za-z0-9._:-]+$/.test(entry)).slice(-MAX_ACTION_IDS)
      : []),
  }
  // Also hydrate from events (backward compat + runtime)
  for (const event of session.events) {
    if (event.actionId) session.actionIds.add(event.actionId)
  }
  return session
}

async function loadExistingSessions() {
  const rawSessions = await loadSessions()
  const cutoff = Date.now() - 1000 * 60 * 60 * 48
  for (const raw of Array.isArray(rawSessions) ? rawSessions : []) {
    if (raw?.updatedAt >= cutoff && raw.status !== 'ended' && /^[A-Z2-9]{8}$/.test(raw.code) && typeof raw.masterToken === 'string' && raw.masterToken.length <= 100) {
      sessions.set(raw.code, hydrateSession(raw))
    }
  }
}

async function persistAllSessions() {
  const allSessions = Array.from(sessions.values()).map(serializableSession)
  if (config.isOnline) {
    for (const session of allSessions) await saveSession(session)
  } else {
    await saveSession(allSessions)
  }
}

function queuePersist() {
  const operation = persistenceTail.then(persistAllSessions)
  persistenceTail = operation.catch((error) => {
    console.error(`[${config.mode.toUpperCase()}] Falha ao persistir sessoes:`, error.message)
  })
  return operation
}

function schedulePersist() {
  if (shuttingDown) return
  clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    queuePersist().catch(() => {})
  }, 150)
}

// Periodic persist every 10s in ONLINE mode for safety
function startPersistInterval() {
  if (persistIntervalTimer) return
  persistIntervalTimer = setInterval(() => {
    if (config.isOnline && sessions.size > 0) {
      queuePersist().catch(() => {})
    }
  }, PERSIST_INTERVAL)
}

function stopPersistInterval() {
  if (persistIntervalTimer) {
    clearInterval(persistIntervalTimer)
    persistIntervalTimer = null
  }
}

function recordActionId(session, actionId) {
  session.actionIds.add(actionId)
  while (session.actionIds.size > MAX_ACTION_IDS) {
    session.actionIds.delete(session.actionIds.values().next().value)
  }
}

function send(ws, message) {
  if (ws.readyState !== WebSocket.OPEN) return false
  if (ws.bufferedAmount > MAX_CLIENT_BUFFER) {
    ws.close(1013, 'Client too slow')
    return false
  }
  ws.send(JSON.stringify(message))
  return true
}

function relevantToParticipant(audience, participantId) {
  if (!audience) return false
  if (audience.kind === 'all') return true
  if (audience.kind === 'master') return false
  return audience.kind === 'participants' && Array.isArray(audience.participantIds) && audience.participantIds.includes(participantId)
}

function projectForParticipant(projection, participant) {
  return projectProjectionForParticipant(projection, participant?.characterId || null)
}

function validatePlayerEvent(event, participant) {
  if (!participant || participant.status !== 'approved') return false
  if (!PLAYER_ACTIONS.has(event?.kind) || MASTER_ACTIONS.has(event?.kind)) return false
  if (event.audience.kind === 'participants') return false
  if ((event.kind === 'feedback' || event.kind === 'consent') && event.audience.kind !== 'master') return false
  const targetId = event?.payload?.characterId
  if (targetId && targetId !== participant?.characterId) return false
  return true
}

function audienceTargetsExist(session, audience) {
  if (audience.kind !== 'participants') return true
  return audience.participantIds.every((participantId) => session.participants.get(participantId)?.status === 'approved')
}

function latestRelevantStage(session, participantId) {
  const history = Array.isArray(session.stageHistory) ? session.stageHistory : []
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (relevantToParticipant(history[index].audience, participantId)) return history[index]
  }
  return null
}

function resumePayload(session, ws) {
  const isMaster = ws.meta?.role === 'master'
  const participant = isMaster ? null : session.participants.get(ws.meta?.participantId)
  const events = isMaster
    ? session.events
    : session.events.filter((event) => relevantToParticipant(event.audience, participant?.id))
  const stage = isMaster ? session.stage : latestRelevantStage(session, participant?.id)
  return {
    type: 'session:resume',
    code: session.code,
    status: session.status,
    campaignTitle: session.campaignTitle,
    participant: participant ? publicParticipant(participant, true) : null,
    participants: isMaster ? Array.from(session.participants.values()).map((item) => publicParticipant(item)) : [],
    projection: isMaster ? session.projection : projectForParticipant(session.projection, participant),
    stage,
    events: events.slice(-100),
    seq: session.seq,
  }
}

function broadcastParticipants(session) {
  const message = {
    type: 'participant:list',
    participants: Array.from(session.participants.values()).map((participant) => publicParticipant(participant)),
  }
  for (const client of Array.from(session.clients)) {
    if (client.meta?.sessionCode === session.code && client.meta?.role === 'master') send(client, message)
  }
}

function broadcastProjection(session) {
  for (const client of Array.from(session.clients)) {
    if (client.meta?.sessionCode !== session.code) continue
    if (client.meta?.role === 'master') continue
    const participant = session.participants.get(client.meta?.participantId)
    if (participant?.status !== 'approved') continue
    send(client, { type: 'session:state', projection: projectForParticipant(session.projection, participant), seq: session.seq })
  }
}

function broadcastStage(session) {
  for (const client of Array.from(session.clients)) {
    if (client.meta?.sessionCode !== session.code) continue
    if (client.meta?.role === 'master') continue
    const participant = session.participants.get(client.meta?.participantId)
    if (participant?.status !== 'approved') continue
    if (relevantToParticipant(session.stage?.audience, participant.id)) {
      send(client, { type: 'stage:update', stage: session.stage, seq: session.seq })
    }
  }
}

function eventForClient(session, event, client) {
  if (client.meta?.sessionCode !== session.code) return false
  if (client.meta?.role === 'master') return true
  const participant = session.participants.get(client.meta?.participantId)
  return participant?.status === 'approved' && relevantToParticipant(event.audience, participant.id)
}

function broadcastEvent(session, event) {
  for (const client of Array.from(session.clients)) if (eventForClient(session, event, client)) send(client, { type: 'event:new', event, seq: session.seq })
}

function detach(ws, { replaced = false, silent = false } = {}) {
  const previousMeta = ws.meta || {}
  const previousSession = sessions.get(previousMeta.sessionCode)
  if (previousSession) {
    previousSession.clients.delete(ws)
    const participant = previousSession.participants.get(previousMeta.participantId)
    if (participant?.activeSocket === ws) {
      participant.activeSocket = null
      participant.connected = false
      participant.lastSeenAt = Date.now()
      if (!silent) broadcastParticipants(previousSession)
      schedulePersist()
    }
  }
  ws.meta = {
    userId: previousMeta.userId,
    authExpiresAt: previousMeta.authExpiresAt,
    remoteAddress: previousMeta.remoteAddress,
    messageTimes: previousMeta.messageTimes || [],
    replaced,
  }
}

function attach(session, ws, meta) {
  if (meta.role === 'master') {
    for (const client of Array.from(session.clients)) {
      if (client !== ws && client.meta?.role === 'master') {
        detach(client, { replaced: true, silent: true })
        client.close(1000, 'Replaced by new master connection')
      }
    }
  }

  const participant = meta.participantId ? session.participants.get(meta.participantId) : null
  if (participant?.activeSocket && participant.activeSocket !== ws) {
    const previous = participant.activeSocket
    detach(previous, { replaced: true, silent: true })
    previous.close(1000, 'Replaced by new connection')
  }

  detach(ws, { silent: true })
  const bindingId = token(8)
  ws.meta = {
    ...ws.meta,
    ...meta,
    sessionCode: session.code,
    bindingId,
    replaced: false,
  }
  session.clients.add(ws)
  if (participant) {
    participant.activeSocket = ws
    participant.connected = true
    participant.lastSeenAt = Date.now()
  }
}

function rateLimited(ws, limit = 80, windowMs = 10_000) {
  const now = Date.now()
  ws.meta.messageTimes = (ws.meta.messageTimes || []).filter((value) => now - value < windowMs)
  ws.meta.messageTimes.push(now)
  return ws.meta.messageTimes.length > limit
}

function consumeRateLimit(key, limit, windowMs) {
  const now = Date.now()
  const current = (requestRateLimits.get(key) || []).filter((timestamp) => now - timestamp < windowMs)
  current.push(now)
  requestRateLimits.set(key, current)
  if (requestRateLimits.size > 2_000) {
    for (const [entryKey, timestamps] of requestRateLimits) {
      if (timestamps.every((timestamp) => now - timestamp >= windowMs)) requestRateLimits.delete(entryKey)
    }
  }
  return current.length > limit
}

function actionRateLimited(ws, action, limit, windowMs) {
  const key = `${action}:${ws.meta?.remoteAddress || 'unknown'}`
  return consumeRateLimit(key, limit, windowMs)
}

async function handleMessage(ws, message) {
  if (message.type === 'auth:login') {
    if (ws.meta?.sessionCode) {
      send(ws, { type: 'error', code: 'ALREADY_ATTACHED', message: 'Desconecte da sessão antes de trocar a autenticação.' })
      return
    }
    if (actionRateLimited(ws, 'ws-auth', 10, 60_000)) {
      send(ws, { type: 'error', code: 'RATE_LIMITED', message: 'Muitas tentativas de autenticação.' })
      return
    }
    const user = await verifyToken(message.token)
    if (!user) {
      send(ws, { type: 'error', code: 'AUTH_FAILED', message: 'Token inválido.' })
      return
    }
    ws.meta = ws.meta || {}
    ws.meta.userId = user.id
    ws.meta.authExpiresAt = jwtExpiresAt(message.token)
    send(ws, { type: 'auth:ready', userId: user.id })
    return
  }

  if (message.type === 'host:create') {
    if (actionRateLimited(ws, 'ws-host', 10, 60_000)) {
      send(ws, { type: 'error', code: 'RATE_LIMITED', message: 'Muitas tentativas de criação/retomada.' })
      return
    }
    if (config.isOnline && (!ws.meta?.userId || !ws.meta.authExpiresAt || ws.meta.authExpiresAt <= Date.now())) {
      send(ws, { type: 'error', code: 'AUTH_REQUIRED', message: 'Autenticação necessária para criar sessão online.' })
      return
    }

    const resumeToken = message.resumeToken || ''
    const resumed = resumeToken
      ? Array.from(sessions.values()).find((session) => session.masterToken === resumeToken)
      : null
    if (resumed) {
      if (resumed.status === 'ended' || resumed.ending) {
        send(ws, { type: 'error', code: 'SESSION_ENDED', message: 'Esta sessão já foi encerrada.' })
        return
      }
      if (config.isOnline && (!resumed.masterUserId || resumed.masterUserId !== ws.meta?.userId)) {
        send(ws, { type: 'error', code: 'FORBIDDEN', message: 'Esta sessão pertence a outro usuário.' })
        return
      }
      attach(resumed, ws, { role: 'master' })
      send(ws, { type: 'host:ready', code: resumed.code, masterToken: resumed.masterToken, resumed: true })
      send(ws, resumePayload(resumed, ws))
      broadcastParticipants(resumed)
      return
    }

    if (resumeToken) {
      send(ws, { type: 'error', code: 'SESSION_NOT_FOUND', message: 'Token de retomada inválido ou expirado.' })
      return
    }

    const activeSessionCount = Array.from(sessions.values()).filter((session) => session.status === 'active').length
    if (activeSessionCount >= MAX_SESSIONS) {
      send(ws, { type: 'error', code: 'CAPACITY_REACHED', message: 'Limite de sessões ativas atingido.' })
      return
    }

    const code = shortCode()
    const session = hydrateSession({
      id: token(12),
      code,
      masterToken: token(),
      masterUserId: ws.meta?.userId || null,
      campaignId: message.campaignId,
      campaignTitle: message.campaignTitle,
      mode: 'in_person',
      status: 'active',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      seq: 0,
      projection: message.projection,
      stage: null,
      stageHistory: [],
      events: [],
      participants: [],
    })
    sessions.set(code, session)
    attach(session, ws, { role: 'master' })
    send(ws, { type: 'host:ready', code, masterToken: session.masterToken, resumed: false })
    send(ws, resumePayload(session, ws))
    schedulePersist()
    return
  }

  if (message.type === 'player:join') {
    if (actionRateLimited(ws, 'ws-join', 30, 60_000)) {
      send(ws, { type: 'error', code: 'RATE_LIMITED', message: 'Muitas tentativas de entrada.' })
      return
    }
    const session = sessions.get(message.code)
    if (!session || session.status !== 'active' || session.ending) {
      send(ws, { type: 'error', code: 'SESSION_NOT_FOUND', message: 'Sessão não encontrada ou encerrada.' })
      return
    }
    const reconnectToken = message.reconnectToken || ''
    let participant = reconnectToken
      ? Array.from(session.participants.values()).find((item) => item.reconnectToken === reconnectToken)
      : null
    if (!participant && ws.meta?.sessionCode === session.code && ws.meta?.role === 'player') {
      participant = session.participants.get(ws.meta.participantId) || null
    }
    if (!participant) {
      if (session.participants.size >= MAX_PARTICIPANTS) {
        send(ws, { type: 'error', code: 'CAPACITY_REACHED', message: 'Limite de participantes atingido.' })
        return
      }
      participant = {
        id: token(10),
        reconnectToken: token(),
        playerName: message.playerName,
        characterId: null,
        status: 'pending',
        connected: true,
        joinedAt: Date.now(),
        lastSeenAt: Date.now(),
        activeSocket: null,
      }
      session.participants.set(participant.id, participant)
    } else {
      participant.connected = true
      participant.lastSeenAt = Date.now()
      participant.playerName = message.playerName
    }
    attach(session, ws, { role: 'player', participantId: participant.id })
    session.updatedAt = Date.now()
    send(ws, { type: 'player:status', participant: publicParticipant(participant, true), campaignTitle: session.campaignTitle })
    if (participant.status === 'approved') send(ws, resumePayload(session, ws))
    broadcastParticipants(session)
    schedulePersist()
    return
  }

  const session = sessions.get(ws.meta?.sessionCode)
  if (!session) {
    send(ws, { type: 'error', code: 'NOT_ATTACHED', message: 'Entre ou crie uma sessão antes desta ação.' })
    return
  }
  if (session.status !== 'active' || session.ending) {
    send(ws, { type: 'error', code: 'SESSION_ENDED', message: 'A sessão já foi encerrada.' })
    return
  }
  const isMaster = ws.meta?.role === 'master'
  const participant = session.participants.get(ws.meta?.participantId)
  if (config.isOnline && isMaster && (!ws.meta.authExpiresAt || ws.meta.authExpiresAt <= Date.now())) {
    send(ws, { type: 'error', code: 'AUTH_EXPIRED', message: 'Autenticação expirada. Reconecte para continuar.' })
    return
  }

  if (message.type === 'participant:approve') {
    if (!isMaster) {
      send(ws, { type: 'error', code: 'FORBIDDEN', message: 'Apenas o Mestre pode aprovar participantes.' })
      return
    }
    const target = session.participants.get(message.participantId)
    if (!target) {
      send(ws, { type: 'error', code: 'PARTICIPANT_NOT_FOUND', message: 'Participante não encontrado.' })
      return
    }
    if (message.approved && !message.characterId) {
      send(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Escolha um personagem ao aprovar.' })
      return
    }
    const knownCharacters = Array.isArray(session.projection?.characters) ? session.projection.characters : []
    if (message.approved && knownCharacters.length > 0 && !knownCharacters.some((character) => character?.id === message.characterId)) {
      send(ws, { type: 'error', code: 'INVALID_CHARACTER', message: 'Personagem não pertence à projeção desta sessão.' })
      return
    }
    target.status = message.approved ? 'approved' : 'declined'
    target.characterId = target.status === 'approved' ? message.characterId : null
    target.lastSeenAt = Date.now()
    session.seq += 1
    session.updatedAt = Date.now()
    for (const client of Array.from(session.clients)) {
      if (client.meta?.participantId !== target.id) continue
      send(client, { type: 'player:status', participant: publicParticipant(target, true), campaignTitle: session.campaignTitle })
      if (target.status === 'approved') send(client, resumePayload(session, client))
    }
    broadcastParticipants(session)
    schedulePersist()
    return
  }

  if (message.type === 'session:state') {
    if (!isMaster) {
      send(ws, { type: 'error', code: 'FORBIDDEN', message: 'Apenas o Mestre pode alterar o estado da sessão.' })
      return
    }
    session.projection = message.projection
    session.seq += 1
    session.updatedAt = Date.now()
    broadcastProjection(session)
    schedulePersist()
    return
  }

  if (message.type === 'stage:present') {
    if (!isMaster) {
      send(ws, { type: 'error', code: 'FORBIDDEN', message: 'Apenas o Mestre pode apresentar conteúdo no Palco.' })
      return
    }
    if (!audienceTargetsExist(session, message.stage.audience)) {
      send(ws, { type: 'error', code: 'INVALID_AUDIENCE', message: 'A audiência contém participante inexistente ou não aprovado.' })
      return
    }
    session.stage = {
      ...message.stage,
      id: message.stage.id || token(10),
      createdAt: Date.now(),
    }
    session.stageHistory.push(session.stage)
    session.stageHistory = trimHistory(session.stageHistory, MAX_STAGE_HISTORY, MAX_STAGE_HISTORY_BYTES)
    session.seq += 1
    session.updatedAt = Date.now()
    broadcastStage(session)
    schedulePersist()
    return
  }

  if (message.type === 'event:send') {
    // Authorization and target validation happen before reserving actionId, so
    // rejected requests cannot poison deduplication for a legitimate sender.
    if (!isMaster && !validatePlayerEvent(message.event, participant)) {
      send(ws, { type: 'error', code: 'FORBIDDEN', message: 'Ação não permitida para jogadores.' })
      return
    }
    if (isMaster && !audienceTargetsExist(session, message.event.audience)) {
      send(ws, { type: 'error', code: 'INVALID_AUDIENCE', message: 'A audiência contém participante inexistente ou não aprovado.' })
      return
    }
    const actionId = message.actionId
    // LAN remains in-process and can use the fast memory boundary. ONLINE must
    // always ask the database, including after local history/actionId eviction.
    if (!config.isOnline && session.actionIds.has(actionId)) {
      send(ws, { type: 'event:ack', actionId, duplicate: true })
      return
    }
    const candidate = {
      id: token(10),
      actionId,
      kind: message.event.kind,
      payload: message.event.payload,
      audience: message.event.audience,
      actor: isMaster
        ? { role: 'master', id: ws.meta.userId || 'master', name: 'Mestre' }
        : { role: 'player', id: participant.id, name: participant.playerName, characterId: participant.characterId },
      createdAt: Date.now(),
      seq: session.seq + 1,
    }

    let event = candidate
    if (config.isOnline) {
      let claim
      try {
        claim = await claimOnlineSessionEvent(session.code, candidate)
      } catch (error) {
        console.warn('[ONLINE] Evento nao foi confirmado pela persistencia:', error.message)
        send(ws, { type: 'error', code: 'PERSISTENCE_UNAVAILABLE', message: 'Evento não confirmado. Tente novamente.' })
        return
      }

      if (claim.status === 'conflict') {
        send(ws, { type: 'error', code: 'ACTION_ID_CONFLICT', message: 'Este actionId já pertence a outro evento.' })
        return
      }

      const canonical = claim.event
      event = {
        ...candidate,
        id: typeof canonical?.id === 'string' && canonical.id.length > 0 ? canonical.id : candidate.id,
        createdAt: Number.isFinite(canonical?.createdAt) ? canonical.createdAt : candidate.createdAt,
        seq: Number.isSafeInteger(canonical?.seq) && canonical.seq >= 0 ? canonical.seq : candidate.seq,
      }

      if (claim.status === 'duplicate') {
        recordActionId(session, actionId)
        if (!session.events.some((entry) => entry.actionId === actionId)) {
          session.events.push(event)
          session.events = trimHistory(session.events, 200, MAX_EVENT_HISTORY_BYTES)
        }
        session.seq = Math.max(session.seq, event.seq)
        send(ws, { type: 'event:ack', actionId, duplicate: true })
        return
      }

      if (claim.status !== 'inserted') {
        send(ws, { type: 'error', code: 'PERSISTENCE_UNAVAILABLE', message: 'Resultado inválido ao confirmar evento.' })
        return
      }
    }

    recordActionId(session, actionId)
    session.seq = Math.max(session.seq, event.seq)
    session.events.push(event)
    session.events = trimHistory(session.events, 200, MAX_EVENT_HISTORY_BYTES)
    session.updatedAt = Date.now()
    broadcastEvent(session, event)
    send(ws, { type: 'event:ack', actionId, duplicate: false })
    schedulePersist()
    return
  }

  if (message.type === 'session:end') {
    if (!isMaster) {
      send(ws, { type: 'error', code: 'FORBIDDEN', message: 'Apenas o Mestre pode encerrar a sessão.' })
      return
    }
    // This handler owns the per-session queue: prior claims are complete and
    // later mutations will recheck ending/status only after acquiring it.
    session.ending = true
    session.status = 'ended'
    session.seq += 1
    session.updatedAt = Date.now()
    for (const client of session.clients) send(client, { type: 'session:ended', code: session.code })
    clearTimeout(persistTimer)
    await queuePersist().catch(() => {})
    return
  }
}

async function handleMessageInSessionOrder(ws, message) {
  const sessionCode = message.type === 'player:join'
    ? message.code
    : ws.meta?.sessionCode
  if (!sessionCode || message.type === 'auth:login' || message.type === 'host:create') {
    return handleMessage(ws, message)
  }

  return sessionMessageQueue.run(sessionCode, () => handleMessage(ws, message))
}

await loadExistingSessions()
startPersistInterval()

const production = config.nodeEnv === 'production' || process.argv.includes('--production')
let vite = null
if (!production) {
  const { createServer } = await import('vite')
  vite = await createServer({ root: rootDir, server: { middlewareMode: true }, appType: 'spa' })
}

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

function setSecurityHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()')

  // CSP - permissive enough for the app and WebSocket
  const self = "'self'"
  response.setHeader(
    'Content-Security-Policy',
    `default-src ${self}; ` +
    `script-src ${self} 'wasm-unsafe-eval'; ` +
    `style-src ${self} 'unsafe-inline'; ` +
    `img-src ${self} data: blob:; ` +
    `media-src ${self} data: blob: http: https:; ` +
    `connect-src ${self} ws: wss: http: https:; ` +
    `font-src ${self}; ` +
    `frame-ancestors ${self}; ` +
    `base-uri ${self}; ` +
    `form-action ${self}`
  )
}

function jsonResponse(response, status, payload) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(payload))
}

async function readJsonBody(request, maxBytes = 16 * 1024) {
  const contentType = String(request.headers['content-type'] || '').toLowerCase()
  if (!contentType.startsWith('application/json')) throw new HttpError(415, 'Content-Type deve ser application/json.')
  const declaredLength = Number(request.headers['content-length'] || 0)
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new HttpError(413, 'Corpo da requisição grande demais.')
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxBytes) {
      request.resume()
      throw new HttpError(413, 'Corpo da requisição grande demais.')
    }
    chunks.push(chunk)
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not object')
    return parsed
  } catch {
    throw new HttpError(400, 'JSON inválido.')
  }
}

function cleanCredentialInput(body) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Email inválido.')
  if (password.length < 6 || password.length > 256) throw new HttpError(400, 'Senha deve ter entre 6 e 256 caracteres.')
  return { email, password }
}

async function safeStat(path) {
  try {
    return await stat(path)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null
    throw error
  }
}

function isContained(base, target) {
  const pathFromBase = relative(base, target)
  return pathFromBase === '' || (!isAbsolute(pathFromBase) && pathFromBase !== '..' && !pathFromBase.startsWith('../') && !pathFromBase.startsWith('..\\'))
}

async function serveProductionFile(url, request, response) {
  if (!['GET', 'HEAD'].includes(request.method || 'GET')) throw new HttpError(405, 'Método não permitido.')
  let decodedPath
  try {
    decodedPath = decodeURIComponent(url.pathname)
  } catch {
    throw new HttpError(400, 'Caminho inválido.')
  }
  if (decodedPath.includes('\0') || decodedPath.includes('\\')) throw new HttpError(400, 'Caminho inválido.')

  const distDir = resolve(rootDir, 'dist')
  const requestedPath = resolve(distDir, decodedPath.replace(/^\/+/, '') || 'index.html')
  if (!isContained(distDir, requestedPath)) throw new HttpError(403, 'Acesso negado.')

  let filePath = requestedPath
  let fileStat = await safeStat(filePath)
  if (!fileStat?.isFile()) {
    if (fileStat?.isDirectory() || extname(decodedPath)) throw new HttpError(404, 'Não encontrado.')
    filePath = resolve(distDir, 'index.html')
    fileStat = await safeStat(filePath)
  }
  if (!fileStat?.isFile()) throw new HttpError(503, 'Build ausente. Execute npm run build antes de servir a aplicação.')

  const [realDistDir, realFilePath] = await Promise.all([realpath(distDir), realpath(filePath)])
  if (!isContained(realDistDir, realFilePath)) throw new HttpError(403, 'Acesso negado.')

  response.setHeader('content-type', contentTypes[extname(realFilePath)] || 'application/octet-stream')
  response.setHeader('content-length', fileStat.size)
  if (request.method === 'HEAD') {
    response.end()
    return
  }
  await pipeline(createReadStream(realFilePath), response)
}

async function handleHttpRequest(request, response) {
  setSecurityHeaders(response)
  const host = parseHost(request.headers.host)
  if (!host) throw new HttpError(400, 'Host inválido.')
  if (typeof request.url !== 'string' || !request.url.startsWith('/')) throw new HttpError(400, 'URL inválida.')

  let url
  try {
    url = new URL(request.url, 'http://localhost')
    decodeURIComponent(url.pathname)
  } catch {
    throw new HttpError(400, 'URL inválida.')
  }

  const requestOrigin = typeof request.headers.origin === 'string' ? request.headers.origin : ''
  if (requestOrigin) {
    if (!validateOrigin(requestOrigin, host)) throw new HttpError(403, 'Origin não permitida.')
    response.setHeader('Access-Control-Allow-Origin', requestOrigin)
    response.setHeader('Vary', 'Origin')
    response.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
    if (request.method === 'OPTIONS') {
      response.writeHead(204)
      response.end()
      return
    }
  }

  const remoteAddress = request.socket.remoteAddress || 'unknown'
  if (url.pathname === '/api/health' && request.method === 'GET') {
    jsonResponse(response, 200, { ok: true, mode: config.mode, transport: 'websocket' })
    return
  }
  if (url.pathname === '/api/config' && request.method === 'GET') {
    jsonResponse(response, 200, { mode: config.mode, publicUrl: config.publicUrl })
    return
  }

  if (config.isOnline && url.pathname === '/api/auth/signup' && request.method === 'POST') {
    if (consumeRateLimit(`http-signup:${remoteAddress}`, 3, 15 * 60_000)) throw new HttpError(429, 'Muitas tentativas. Aguarde antes de tentar novamente.')
    const credentials = cleanCredentialInput(await readJsonBody(request))
    const { user, error } = await signUpUser(credentials.email, credentials.password)
    if (error || !user) throw new HttpError(400, 'Não foi possível criar a conta.')
    jsonResponse(response, 201, { ok: true, user: { id: user.id, email: user.email } })
    return
  }

  if (config.isOnline && url.pathname === '/api/auth/login' && request.method === 'POST') {
    if (consumeRateLimit(`http-login:${remoteAddress}`, 10, 60_000)) throw new HttpError(429, 'Muitas tentativas. Aguarde antes de tentar novamente.')
    const credentials = cleanCredentialInput(await readJsonBody(request))
    const { session, error } = await signInUser(credentials.email, credentials.password)
    if (error || !session) throw new HttpError(401, 'Email ou senha inválidos.')
    jsonResponse(response, 200, { ok: true, access_token: session.access_token, user: { id: session.user.id, email: session.user.email } })
    return
  }

  // Diagnostic access was removed. Manual persistence is opt-in and still
  // requires online authentication when the server has privileged DB access.
  if (url.pathname === '/api/debug-supabase') throw new HttpError(404, 'Não encontrado.')
  if (url.pathname === '/api/persist' && request.method === 'POST') {
    if (!config.enablePersistEndpoint) throw new HttpError(404, 'Não encontrado.')
    if (consumeRateLimit(`http-persist:${remoteAddress}`, 5, 60_000)) throw new HttpError(429, 'Muitas tentativas.')
    if (config.isOnline) {
      const authHeader = String(request.headers.authorization || '').trim()
      const accessToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : ''
      if (!accessToken) throw new HttpError(401, 'Autenticação necessária.')
      const user = await verifyToken(accessToken)
      if (!user) throw new HttpError(403, 'Token inválido ou expirado.')
    }
    clearTimeout(persistTimer)
    await queuePersist()
    jsonResponse(response, 200, { ok: true, sessions: sessions.size })
    return
  }

  if (url.pathname === '/api/qr' && request.method === 'GET') {
    if (consumeRateLimit(`http-qr:${remoteAddress}`, 30, 60_000)) throw new HttpError(429, 'Muitas solicitações de QR.')
    const text = (url.searchParams.get('text') || '').replace(/[\u0000-\u001F]/g, '').trim()
    if (!text || text.length > 512) throw new HttpError(400, 'Texto do QR ausente ou grande demais.')
    const image = await QRCode.toBuffer(text, { width: 360, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#161311', light: '#eee8df' } })
    response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'content-length': image.length })
    response.end(image)
    return
  }

  if (url.pathname === '/api/lan-info' && request.method === 'GET') {
    if (config.isOnline) throw new HttpError(404, 'Não encontrado.')
    const addresses = []
    for (const entries of Object.values(networkInterfaces())) {
      for (const entry of entries || []) {
        if (entry.family === 'IPv4' && !entry.internal) addresses.push(`http://${entry.address}:${config.port}`)
      }
    }
    jsonResponse(response, 200, { host: config.host, port: config.port, addresses })
    return
  }

  if (url.pathname.startsWith('/api/')) throw new HttpError(404, 'Não encontrado.')
  if (vite) {
    await new Promise((resolveMiddleware, rejectMiddleware) => {
      const finish = () => {
        response.off('close', finish)
        response.off('finish', finish)
        resolveMiddleware()
      }
      response.once('close', finish)
      response.once('finish', finish)
      vite.middlewares(request, response, (error) => {
        response.off('close', finish)
        response.off('finish', finish)
        if (error) rejectMiddleware(error)
        else resolveMiddleware()
      })
    })
    if (!response.writableEnded) throw new HttpError(404, 'Não encontrado.')
    return
  }
  await serveProductionFile(url, request, response)
}

const server = http.createServer((request, response) => {
  handleHttpRequest(request, response).catch((error) => {
    respondToHttpFailure(response, error, { mode: config.mode.toUpperCase() })
  })
})

const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD_BYTES })

function rejectUpgrade(socket, status, reason) {
  if (!socket.writable) return socket.destroy()
  socket.write(
    `HTTP/1.1 ${status} ${reason}\r\n` +
    'Connection: close\r\n' +
    'Content-Type: text/plain; charset=utf-8\r\n' +
    `Content-Length: ${Buffer.byteLength(reason)}\r\n\r\n` +
    reason,
  )
  socket.destroy()
}

server.on('upgrade', (request, socket, head) => {
  let pathname = ''
  try {
    pathname = new URL(request.url || '/', 'http://localhost').pathname
  } catch {
    rejectUpgrade(socket, 400, 'Bad Request')
    return
  }
  if (pathname !== '/ws') {
    rejectUpgrade(socket, 404, 'Not Found')
    return
  }
  const host = parseHost(request.headers.host)
  if (!host) {
    rejectUpgrade(socket, 400, 'Bad Request')
    return
  }
  const origin = typeof request.headers.origin === 'string' ? request.headers.origin : ''
  if (!validateOrigin(origin, host)) {
    rejectUpgrade(socket, 403, 'Forbidden')
    return
  }
  const remoteAddress = request.socket.remoteAddress || 'unknown'
  if (consumeRateLimit(`ws-connect:${remoteAddress}`, 80, 60_000)) {
    rejectUpgrade(socket, 429, 'Too Many Requests')
    return
  }
  webSocketServer.handleUpgrade(request, socket, head, (ws) => {
    webSocketServer.emit('connection', ws, request)
  })
})

webSocketServer.on('connection', (ws, req) => {
  ws.meta = {
    remoteAddress: req?.socket?.remoteAddress || 'unknown',
    messageTimes: [],
  }
  ws.isAlive = true
  ws.processing = Promise.resolve()
  ws.on('pong', () => { ws.isAlive = true })
  ws.on('message', (raw, isBinary) => {
    if (rateLimited(ws)) {
      send(ws, { type: 'error', code: 'RATE_LIMITED', message: 'Muitas mensagens em pouco tempo.' })
      ws.close(4008, 'Rate limited')
      return
    }
    ws.processing = ws.processing.then(async () => {
      try {
        if (isBinary || raw.length > MAX_WS_PAYLOAD_BYTES) throw new ProtocolValidationError('Somente mensagens JSON dentro do limite são aceitas.')
        const parsed = JSON.parse(String(raw))
        const message = validateClientMessage(parsed)
        await handleMessageInSessionOrder(ws, message)
      } catch (error) {
        const code = error instanceof ProtocolValidationError ? error.code : 'INVALID_MESSAGE'
        const message = error instanceof ProtocolValidationError ? error.message : 'Mensagem inválida.'
        send(ws, { type: 'error', code, message })
        console.warn(`[${config.mode.toUpperCase()}] Mensagem rejeitada (${code}).`)
      }
    }).catch((error) => {
      console.error(`[${config.mode.toUpperCase()}] Falha inesperada no WebSocket:`, error.message)
    })
  })
  ws.on('close', () => {
    detach(ws)
  })
  ws.on('error', () => {})
})

const heartbeatTimer = setInterval(() => {
  for (const ws of webSocketServer.clients) {
    if (ws.isAlive === false) {
      ws.terminate()
      continue
    }
    ws.isAlive = false
    ws.ping()
  }
}, 20_000).unref()

server.listen(config.port, config.host, () => {
  if (config.isOnline) {
    console.log(`\nDungeon Keeper V1 — sessao ONLINE`)
    console.log(`ONLINE: ${config.publicUrl}`)
    console.log(`WebSocket: ${config.publicUrl.replace(/^http/, 'ws')}/ws\n`)
    return
  }

  const addresses = []
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) if (entry.family === 'IPv4' && !entry.internal) addresses.push(`http://${entry.address}:${config.port}`)
  }
  console.log(`\nDungeon Keeper V1 — sessao presencial (LAN)`)
  console.log(`Mestre: http://localhost:${config.port}/session`)
  for (const address of addresses) console.log(`LAN: ${address}`)
  console.log(`WebSocket: ws://0.0.0.0:${config.port}/ws\n`)
})

async function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  clearTimeout(persistTimer)
  stopPersistInterval()
  clearInterval(heartbeatTimer)
  try {
    await sessionMessageQueue.drain()
    await queuePersist()
    await persistenceTail
    await flushPersistence()
  } catch (error) {
    console.error(`[${config.mode.toUpperCase()}] Falha ao salvar sessoes no encerramento:`, error.message)
  }
  await vite?.close()
  // Persistence is complete. Terminate upgraded sockets so a peer that ignores
  // the closing handshake cannot keep SIGTERM shutdown alive indefinitely.
  for (const client of webSocketServer.clients) client.terminate()
  await new Promise((resolveClose) => server.close(resolveClose))
  await new Promise((resolveClose) => webSocketServer.close(resolveClose))
}

process.on('SIGINT', () => { shutdown().catch(() => { process.exitCode = 1 }) })
process.on('SIGTERM', () => { shutdown().catch(() => { process.exitCode = 1 }) })
