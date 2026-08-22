/**
 * persistence.mjs — Dual-mode session persistence
 *
 * LAN mode:    flat JSON file at .data/lan-sessions.json
 * ONLINE mode: Supabase (service-role) — live_sessions + session_participants + session_events
 *
 * Writes are awaited by the server; failures propagate so callers can report
 * and retry them instead of silently treating data loss as success.
 */

import { chmod, copyFile, mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { createClient } from '@supabase/supabase-js'
import { getConfig } from './app-config.mjs'

// --- Helpers ---

const MODULE_DIR = dirname(fileURLToPath(import.meta.url))
const DATA_DIR = join(MODULE_DIR, '..', '.data')
const SESSIONS_FILE = join(DATA_DIR, 'lan-sessions.json')

let _supabase = null
let lanWriteTail = Promise.resolve()
const MAX_LAN_FILE_BYTES = 64 * 1024 * 1024
const ONLINE_EVENT_CHUNK_SIZE = 50
const ONLINE_EVENT_CONFLICT_TARGET = 'session_code,action_id'
const ACTION_ID_PATTERN = /^[A-Za-z0-9._:-]+$/

function lanSessionsFile() {
  const configured = getConfig().lanDataFile
  return configured ? resolve(configured) : SESSIONS_FILE
}

function getSupabaseClient(config) {
  if (_supabase) return _supabase
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    console.warn('[PERSIST] Supabase nao configurado: SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausentes')
    return null
  }
  _supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return _supabase
}

// --- Timestamp mapping helpers ---

function toISO(ts) {
  return ts ? new Date(ts).toISOString() : new Date().toISOString()
}

function toMs(iso) {
  return iso ? new Date(iso).getTime() : Date.now()
}

// --- LAN persistence (file) ---

async function loadLanSessions() {
  const sessionsFile = lanSessionsFile()
  const backupFile = `${sessionsFile}.bak`
  const loadFile = async (file) => {
    const metadata = await stat(file)
    if (metadata.size > MAX_LAN_FILE_BYTES) throw new Error('arquivo excede o limite de 64 MiB')
    const raw = await readFile(file, 'utf8')
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('o arquivo nao contem uma lista de sessoes')
    return parsed
  }
  try {
    return await loadFile(sessionsFile)
  } catch (error) {
    if (error?.code === 'ENOENT' && !existsSync(backupFile)) return []
    if (error?.code !== 'ENOENT') console.warn('[LAN] Arquivo principal de sessoes invalido; tentando backup:', error.message)
    try {
      return await loadFile(backupFile)
    } catch (backupError) {
      if (backupError?.code !== 'ENOENT') console.warn('[LAN] Backup de sessoes também esta invalido:', backupError.message)
      return []
    }
  }
}

async function saveLanSessions(sessionsArray) {
  const sessionsFile = lanSessionsFile()
  const targetDir = dirname(sessionsFile)
  const contents = JSON.stringify(sessionsArray, null, 2)
  if (Buffer.byteLength(contents, 'utf8') > MAX_LAN_FILE_BYTES) throw new Error('persistencia LAN excede o limite de 64 MiB')
  const operation = lanWriteTail.then(async () => {
    await mkdir(targetDir, { recursive: true, mode: 0o700 })
    await chmod(targetDir, 0o700).catch(() => {})

    const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    const temporaryFile = `${sessionsFile}.${suffix}.tmp`
    const backupFile = `${sessionsFile}.bak`
    const temporaryBackup = `${backupFile}.${suffix}.tmp`
    let handle = null
    try {
      handle = await open(temporaryFile, 'wx', 0o600)
      await handle.writeFile(contents, 'utf8')
      await handle.sync()
      await handle.close()
      handle = null

      if (existsSync(sessionsFile)) {
        let currentIsValid = false
        try {
          const metadata = await stat(sessionsFile)
          if (metadata.size <= MAX_LAN_FILE_BYTES) {
            const current = JSON.parse(await readFile(sessionsFile, 'utf8'))
            currentIsValid = Array.isArray(current)
          }
        } catch {}
        if (currentIsValid) {
          await copyFile(sessionsFile, temporaryBackup)
          await chmod(temporaryBackup, 0o600).catch(() => {})
          await rename(temporaryBackup, backupFile)
        }
      }

      await rename(temporaryFile, sessionsFile)
      await chmod(sessionsFile, 0o600).catch(() => {})
    } finally {
      await handle?.close().catch(() => {})
      await unlink(temporaryFile).catch(() => {})
      await unlink(temporaryBackup).catch(() => {})
    }
  })

  // Preserve ordering after a failed write while still returning the failure to
  // the caller that requested that write.
  lanWriteTail = operation.catch(() => {})
  return operation
}

export async function flushPersistence() {
  await lanWriteTail
}

// --- ONLINE persistence (Supabase service role) ---

/**
 * Map in-memory session participant to DB row shape.
 */
function participantToDb(sessionCode, p) {
  return {
    id: p.id,
    session_code: sessionCode,
    user_id: null,
    reconnect_token: p.reconnectToken || null,
    player_name: p.playerName || '',
    character_id: p.characterId || null,
    character_name: null,
    status: p.status || 'pending',
    connected: false,
    joined_at: toISO(p.joinedAt),
    last_seen_at: toISO(p.lastSeenAt),
  }
}

/**
 * Map DB row participant back to in-memory shape.
 */
function participantFromDb(row) {
  return {
    id: row.id,
    reconnectToken: row.reconnect_token,
    playerName: row.player_name,
    characterId: row.character_id,
    status: row.status,
    connected: false,
    joinedAt: toMs(row.joined_at),
    lastSeenAt: toMs(row.last_seen_at),
  }
}

/**
 * Map in-memory event to DB row.
 */
function eventToDb(sessionCode, ev, seq) {
  return {
    id: ev.id,
    session_code: sessionCode,
    action_id: ev.actionId || null,
    seq: ev.seq ?? seq ?? null,
    kind: ev.kind || '',
    payload: ev.payload ?? {},
    audience: ev.audience ?? { kind: 'all' },
    actor: ev.actor ?? {},
    created_at: toISO(ev.createdAt),
  }
}

/**
 * Map DB row event back to in-memory shape.
 */
function eventFromDb(row) {
  return {
    id: row.id,
    actionId: row.action_id,
    kind: row.kind,
    payload: row.payload ?? {},
    audience: row.audience ?? { kind: 'all' },
    actor: row.actor ?? {},
    createdAt: toMs(row.created_at),
    seq: row.seq ?? null,
  }
}

function assertOnlineEventBoundary(supabase, sessionCode, event) {
  if (!supabase || typeof supabase.from !== 'function') {
    throw new TypeError('Cliente Supabase invalido para persistir eventos')
  }
  if (typeof sessionCode !== 'string' || sessionCode.length === 0) {
    throw new TypeError('Sessao online sem codigo valido')
  }
  const actionId = event?.actionId
  if (typeof actionId !== 'string' || actionId.length === 0 || actionId.length > 100 || !ACTION_ID_PATTERN.test(actionId)) {
    throw new TypeError('Evento online sem actionId valido para deduplicacao atomica')
  }
}

function onlineEventError(prefix, error) {
  const schemaHint = error?.code === '42P10'
    ? `; schema requer UNIQUE(${ONLINE_EVENT_CONFLICT_TARGET})`
    : ''
  const wrapped = new Error(`${prefix}: ${error?.message || 'erro desconhecido'}${schemaHint}`)
  if (typeof error?.code === 'string') wrapped.code = error.code
  return wrapped
}

function sameEventIntent(candidate, canonical) {
  return candidate.actionId === canonical.actionId
    && candidate.kind === canonical.kind
    && isDeepStrictEqual(candidate.payload, canonical.payload)
    && isDeepStrictEqual(candidate.audience, canonical.audience)
    && isDeepStrictEqual(candidate.actor, canonical.actor)
}

/**
 * Ask the database to arbitrate one realtime action and return the canonical
 * outcome. The inserted row is returned only to the UNIQUE winner. A loser
 * reads the committed winner and distinguishes an idempotent retry from reuse
 * of the same actionId with different content.
 */
export async function claimOnlineSessionEventWithClient(supabase, sessionCode, event) {
  assertOnlineEventBoundary(supabase, sessionCode, event)
  const dbEvent = eventToDb(sessionCode, event, event.seq)
  const { data: insertedData, error: insertError } = await supabase
    .from('session_events')
    .upsert([dbEvent], {
      onConflict: ONLINE_EVENT_CONFLICT_TARGET,
      ignoreDuplicates: true,
    })
    .select('*')

  if (insertError) throw onlineEventError('Erro ao arbitrar evento', insertError)

  const insertedRows = Array.isArray(insertedData)
    ? insertedData
    : (insertedData ? [insertedData] : [])
  if (insertedRows.length > 1) throw new Error('Persistencia retornou mais de um evento para um unico actionId')
  if (insertedRows.length === 1) {
    return { status: 'inserted', event: eventFromDb(insertedRows[0]) }
  }

  const { data: existing, error: existingError } = await supabase
    .from('session_events')
    .select('*')
    .eq('session_code', sessionCode)
    .eq('action_id', event.actionId)
    .maybeSingle()

  if (existingError) throw onlineEventError('Erro ao consultar evento vencedor', existingError)
  if (!existing) throw new Error('Persistencia nao retornou o evento vencedor do conflito')

  const canonical = eventFromDb(existing)
  return {
    status: sameEventIntent(event, canonical) ? 'duplicate' : 'conflict',
    event: canonical,
  }
}

/**
 * Production entry point used by the ONLINE WebSocket path.
 */
export async function claimOnlineSessionEvent(sessionCode, event) {
  const config = getConfig()
  const supabase = getSupabaseClient(config)
  if (!supabase) throw new Error('Supabase nao configurado para persistencia online')
  return claimOnlineSessionEventWithClient(supabase, sessionCode, event)
}

/**
 * Persist the current in-memory event window without a read-before-write race.
 *
 * ONLINE deployments must enforce UNIQUE(session_code, action_id). PostgREST
 * then translates this upsert into INSERT ... ON CONFLICT DO NOTHING, so two
 * server processes can submit the same action concurrently without creating a
 * second row. A missing constraint is treated as an incompatible schema rather
 * than falling back to a non-atomic SELECT followed by INSERT.
 *
 * Exported separately so the database contract can be tested without creating
 * a real Supabase client or mutating an external project.
 */
export async function persistOnlineSessionEvents(supabase, sessionData) {
  if (!sessionData || typeof sessionData.code !== 'string' || sessionData.code.length === 0) {
    throw new TypeError('Sessao online sem codigo valido')
  }
  if (!Array.isArray(sessionData.events) || sessionData.events.length === 0) return

  const seenActionIds = new Set()
  const totalEvents = sessionData.events.length
  const dbEvents = sessionData.events.map((event, index) => {
    assertOnlineEventBoundary(supabase, sessionData.code, event)
    const actionId = event.actionId
    if (seenActionIds.has(actionId)) {
      throw new Error(`Sessao ${sessionData.code} contem actionId duplicado no snapshot`)
    }
    seenActionIds.add(actionId)
    const fallbackSeq = (sessionData.seq || 0) - totalEvents + index + 1
    return eventToDb(sessionData.code, event, fallbackSeq)
  })

  for (let i = 0; i < dbEvents.length; i += ONLINE_EVENT_CHUNK_SIZE) {
    const chunk = dbEvents.slice(i, i + ONLINE_EVENT_CHUNK_SIZE)
    const { error } = await supabase
      .from('session_events')
      .upsert(chunk, {
        onConflict: ONLINE_EVENT_CONFLICT_TARGET,
        ignoreDuplicates: true,
      })

    if (error) throw onlineEventError('Erro ao inserir eventos', error)
  }
}

/**
 * Map serialized session to DB live_sessions row.
 */
function sessionToDb(s) {
  const stageEnvelope = {
    __liveStageEnvelope: 1,
    current: s.stage ?? null,
    history: Array.isArray(s.stageHistory) ? s.stageHistory.slice(-20) : [],
    actionIds: Array.isArray(s.actionIds) ? s.actionIds.slice(-5_000) : [],
  }
  return {
    id: s.id,
    code: s.code,
    master_token: s.masterToken,
    master_user_id: s.masterUserId || null,
    campaign_id: s.campaignId || '',
    campaign_title: s.campaignTitle || '',
    mode: s.mode || 'in_person',
    status: s.status || 'active',
    ruleset: s.ruleset || 'ordem-compatible',
    projection: s.projection ?? null,
    stage: stageEnvelope,
    seq: s.seq ?? 0,
    created_at: toISO(s.createdAt),
    updated_at: toISO(s.updatedAt),
    ended_at: s.status === 'ended' ? new Date().toISOString() : null,
  }
}

/**
 * Map DB live_sessions row back to serialized session shape.
 */
function sessionFromDb(row) {
  const isStageEnvelope = row.stage?.__liveStageEnvelope === 1
  return {
    id: row.id,
    code: row.code,
    masterToken: row.master_token,
    masterUserId: row.master_user_id,
    campaignId: row.campaign_id,
    campaignTitle: row.campaign_title,
    mode: row.mode,
    status: row.status,
    ruleset: row.ruleset,
    projection: row.projection,
    stage: isStageEnvelope ? row.stage.current ?? null : row.stage,
    stageHistory: isStageEnvelope
      ? (Array.isArray(row.stage.history) ? row.stage.history.slice(-20) : [])
      : (row.stage ? [row.stage] : []),
    seq: row.seq,
    createdAt: toMs(row.created_at),
    updatedAt: toMs(row.updated_at),
    events: [],
    participants: [],
    actionIds: isStageEnvelope && Array.isArray(row.stage.actionIds)
      ? row.stage.actionIds.filter((entry) => typeof entry === 'string').slice(-5_000)
      : [],
  }
}

/**
 * Upsert a single session into Supabase (ONLINE mode).
 */
async function saveOnlineSession(sessionData) {
  const config = getConfig()
  const supabase = getSupabaseClient(config)
  if (!supabase) throw new Error('Supabase nao configurado para persistencia online')

  // --- Upsert live_sessions row ---
  const dbSession = sessionToDb(sessionData)
  const { error: sessionError } = await supabase
    .from('live_sessions')
    .upsert(dbSession, { onConflict: 'code' })

  if (sessionError) {
    throw new Error(`Erro ao salvar live_sessions: ${sessionError.message}`)
  }

  // --- Replace participants ---
  if (Array.isArray(sessionData.participants)) {
    // Delete existing participants for this session
    const { error: delPartError } = await supabase
      .from('session_participants')
      .delete()
      .eq('session_code', sessionData.code)

    if (delPartError) {
      throw new Error(`Erro ao limpar participantes: ${delPartError.message}`)
    }

    // Insert current participants
    if (sessionData.participants.length > 0) {
      const dbParticipants = sessionData.participants.map((p) => participantToDb(sessionData.code, p))
      const { error: insPartError } = await supabase
        .from('session_participants')
        .insert(dbParticipants)

      if (insPartError) {
        throw new Error(`Erro ao inserir participantes: ${insPartError.message}`)
      }
    }
  }

  // The UNIQUE(session_code, action_id) constraint is the concurrency boundary;
  // do not reintroduce a SELECT-before-INSERT deduplication check here.
  await persistOnlineSessionEvents(supabase, sessionData)
}

/**
 * Load active sessions from Supabase (ONLINE mode).
 */
async function loadOnlineSessions() {
  const config = getConfig()
  const supabase = getSupabaseClient(config)
  if (!supabase) return []

  const cutoff = new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString()

  const { data: sessions, error: sessError } = await supabase
    .from('live_sessions')
    .select('*')
    .eq('status', 'active')
    .gte('updated_at', cutoff)
    .order('updated_at', { ascending: false })

  if (sessError) {
    console.warn('[ONLINE] Erro ao carregar sessoes:', sessError.message)
    return []
  }

  const result = []
  for (const row of sessions || []) {
    const session = sessionFromDb(row)

    // Load participants
    const { data: participants } = await supabase
      .from('session_participants')
      .select('*')
      .eq('session_code', session.code)

    session.participants = (participants || []).map(participantFromDb)

    // Load recent events
    const { data: events } = await supabase
      .from('session_events')
      .select('*')
      .eq('session_code', session.code)
      .order('seq', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(200)

    const hydratedEvents = (events || []).reverse().map(eventFromDb)
    session.events = hydratedEvents
    const maxEventSeq = hydratedEvents.reduce((maximum, event) =>
      Number.isSafeInteger(event.seq) && event.seq >= 0 ? Math.max(maximum, event.seq) : maximum, 0)
    session.seq = Math.max(Number.isSafeInteger(session.seq) ? session.seq : 0, maxEventSeq)

    // Reconstruct actionIds from events
    const actionIds = new Set(session.actionIds || [])
    for (const ev of hydratedEvents) {
      if (ev.actionId) actionIds.add(ev.actionId)
    }
    session.actionIds = Array.from(actionIds)

    result.push(session)
  }

  return result
}

/**
 * Delete a session from Supabase (ONLINE mode) — FK cascade handles children.
 */
async function deleteOnlineSession(code) {
  const config = getConfig()
  const supabase = getSupabaseClient(config)
  if (!supabase) return

  const { error } = await supabase
    .from('live_sessions')
    .delete()
    .eq('code', code)

  if (error) {
    console.warn('[ONLINE] Erro ao deletar sessao:', error.message)
  }
}

// --- Token verification ---

/**
 * Verify a Supabase JWT access token and return the user.
 *
 * Uses the existing service-role Supabase client. Returns null if Supabase
 * is not configured, the token is invalid, or the user cannot be found.
 *
 * @param {string} accessToken
 * @returns {Promise<import('@supabase/supabase-js').User|null>}
 */
export async function verifyToken(accessToken) {
  if (!accessToken || typeof accessToken !== 'string') return null
  const config = getConfig()
  const supabase = getSupabaseClient(config)
  if (!supabase) return null
  try {
    const { data, error } = await supabase.auth.getUser(accessToken)
    if (error || !data?.user) return null
    return data.user
  } catch {
    return null
  }
}

/**
 * Sign up a new user via Supabase Auth (admin API).
 *
 * Uses the service-role client so it can create users without
 * requiring email confirmation. Only available in ONLINE mode.
 *
 * @param {string} email
 * @param {string} password
 * @returns {Promise<{user: object|null, error: string|null}>}
 */
export async function signUpUser(email, password) {
  const config = getConfig()
  const supabase = getSupabaseClient(config)
  if (!supabase) return { user: null, error: 'Supabase não configurado' }
  try {
    const { data, error } = await supabase.auth.admin.createUser({
      email, password, email_confirm: true,
    })
    if (error) return { user: null, error: error.message }
    return { user: data.user, error: null }
  } catch (err) {
    return { user: null, error: err.message || 'Erro ao criar usuário' }
  }
}

/**
 * Sign in a user via Supabase Auth REST API.
 *
 * Returns a JWT session that can be used with auth:login on WebSocket.
 *
 * @param {string} email
 * @param {string} password
 * @returns {Promise<{session: {access_token: string, user: object}|null, error: string|null}>}
 */
export async function signInUser(email, password) {
  const config = getConfig()
  if (!config.supabaseUrl) return { session: null, error: 'Supabase não configurado' }
  try {
    // Use the Supabase client's signInWithPassword for proper auth flow
    const anonKey = config.supabasePublishableKey || ''
    const authClient = createClient(config.supabaseUrl, anonKey, { auth: { persistSession: false } })
    const { data, error } = await authClient.auth.signInWithPassword({ email, password })
    if (error) return { session: null, error: error.message }
    if (!data.session) return { session: null, error: 'Falha na autenticação' }
    return { session: { access_token: data.session.access_token, user: data.user }, error: null }
  } catch (err) {
    return { session: null, error: err.message || 'Erro ao autenticar' }
  }
}

// --- Public API ---

/**
 * Save session data.
 *
 * LAN mode:  `sessionData` is an array of serialized sessions (all sessions written at once).
 * ONLINE mode: `sessionData` is a single serialized session object.
 *
 * @param {object|object[]} sessionData
 */
export async function saveSession(sessionData) {
  const config = getConfig()

  if (!config.isOnline) {
    // LAN mode — sessionData is an array of all sessions
    if (!Array.isArray(sessionData)) return
    return saveLanSessions(sessionData)
  }

  // ONLINE mode — sessionData is a single session object
  if (!sessionData || typeof sessionData !== 'object' || Array.isArray(sessionData)) return
  return saveOnlineSession(sessionData)
}

/**
 * Load sessions from persistent storage.
 *
 * @returns {Promise<object[]>} Array of serialized session objects (ready for hydrateSession).
 */
export async function loadSessions() {
  const config = getConfig()

  if (!config.isOnline) {
    return loadLanSessions()
  }

  try {
    return await loadOnlineSessions()
  } catch (error) {
    console.warn('[ONLINE] Falha ao carregar sessoes:', error.message)
    return []
  }
}

/**
 * Delete a session by code.
 *
 * LAN mode: no-op (deletion handled by not saving ended sessions).
 * ONLINE mode: deletes from Supabase (cascade handles children).
 *
 * @param {string} code
 */
export async function deleteSession(code) {
  const config = getConfig()

  if (!config.isOnline) return

  try {
    await deleteOnlineSession(code)
  } catch (error) {
    console.warn('[ONLINE] Falha ao deletar sessao:', error.message)
  }
}
