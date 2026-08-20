import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createId } from '@/lib/id'
import { apiBaseUrl, wsUrl } from '@/config/env'
import type {
  ConnectionStatus,
  HostSessionInput,
  JoinSessionInput,
  JoinStatus,
  LiveAudience,
  LiveEvent,
  LiveParticipant,
  SessionProjection,
  StagePresentation,
} from './protocol'

// --- Auth token management ---
const AUTH_TOKEN_KEY = 'dk-live:auth-token'

function getAuthToken() {
  return localStorage.getItem(AUTH_TOKEN_KEY)
}

function setAuthToken(token: string) {
  localStorage.setItem(AUTH_TOKEN_KEY, token)
}

function clearAuthToken() {
  localStorage.removeItem(AUTH_TOKEN_KEY)
}

const MASTER_TOKEN_KEY = 'dk-live:master-token'
const MASTER_CODE_KEY = 'dk-live:master-code'
const PLAYER_TOKEN_PREFIX = 'dk-live:player-token:'

type LiveSessionApi = {
  connectionStatus: ConnectionStatus
  joinStatus: JoinStatus
  code: string | null
  campaignTitle: string | null
  isMaster: boolean
  participant: LiveParticipant | null
  participants: LiveParticipant[]
  projection: SessionProjection | null
  stage: StagePresentation | null
  events: LiveEvent[]
  error: string | null
  isAuthenticated: boolean
  authUser: { id: string; email: string } | null
  hostSession: (input: HostSessionInput) => void
  joinSession: (input: JoinSessionInput) => void
  approveParticipant: (participantId: string, approved: boolean, characterId?: string | null) => void
  syncProjection: (projection: SessionProjection) => void
  presentStage: (stage: StagePresentation) => void
  sendEvent: (kind: string, payload: Record<string, unknown>, audience?: LiveAudience, actionId?: string) => string
  endSession: () => void
  disconnect: () => void
  login: (email: string, password: string) => Promise<string | null>
  signup: (email: string, password: string) => Promise<string | null>
  logout: () => void
}

const LiveSessionContext = createContext<LiveSessionApi | null>(null)

function actionId() {
  return createId()
}

const EVENT_OUTBOX_LIMIT = 100
const ACKNOWLEDGED_ACTION_LIMIT = 200

type EventSendMessage = {
  type: 'event:send'
  actionId: string
  event: {
    kind: string
    payload: Record<string, unknown>
    audience: LiveAudience
  }
}

type PendingEvent = {
  message: EventSendMessage
  sentGeneration: number | null
}

function isSocketRecord(value: unknown): value is Record<string, any> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseSocketMessage(data: unknown): Record<string, any> | null {
  try {
    const parsed = JSON.parse(String(data)) as unknown
    return isSocketRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function LiveSessionProvider({ children }: { children: React.ReactNode }) {
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('offline')
  const [joinStatus, setJoinStatus] = useState<JoinStatus>('idle')
  const [code, setCode] = useState<string | null>(null)
  const [campaignTitle, setCampaignTitle] = useState<string | null>(null)
  const [isMaster, setIsMaster] = useState(false)
  const [participant, setParticipant] = useState<LiveParticipant | null>(null)
  const [participants, setParticipants] = useState<LiveParticipant[]>([])
  const [projection, setProjection] = useState<SessionProjection | null>(null)
  const [stage, setStage] = useState<StagePresentation | null>(null)
  const [events, setEvents] = useState<LiveEvent[]>([])
  const [error, setError] = useState<string | null>(null)
  const [isAuthenticated, setIsAuthenticated] = useState(!!getAuthToken())
  const [authUser, setAuthUser] = useState<{ id: string; email: string } | null>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const authRef = useRef<{ role: 'master'; input: HostSessionInput; token?: string } | { role: 'player'; input: JoinSessionInput; token?: string } | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const reconnectAttemptsRef = useRef(0)
  const intentionalCloseRef = useRef(false)
  const socketGenerationRef = useRef(0)
  const bindingConfirmedRef = useRef(false)
  const eventOutboxRef = useRef(new Map<string, PendingEvent>())
  const acknowledgedActionIdsRef = useRef(new Set<string>())

  const send = useCallback((message: unknown) => {
    const socket = socketRef.current
    if (socket?.readyState !== WebSocket.OPEN) return false
    try {
      socket.send(JSON.stringify(message))
      return true
    } catch {
      return false
    }
  }, [])

  const rememberAcknowledgedAction = useCallback((id: string) => {
    const acknowledged = acknowledgedActionIdsRef.current
    acknowledged.delete(id)
    acknowledged.add(id)
    while (acknowledged.size > ACKNOWLEDGED_ACTION_LIMIT) {
      const oldest = acknowledged.values().next().value as string | undefined
      if (!oldest) break
      acknowledged.delete(oldest)
    }
  }, [])

  const flushEventOutbox = useCallback((socket: WebSocket, generation: number) => {
    if (
      socketRef.current !== socket ||
      socketGenerationRef.current !== generation ||
      !bindingConfirmedRef.current ||
      socket.readyState !== WebSocket.OPEN
    ) return

    for (const pending of eventOutboxRef.current.values()) {
      if (pending.sentGeneration === generation) continue
      try {
        socket.send(JSON.stringify(pending.message))
        pending.sentGeneration = generation
      } catch {
        return
      }
    }
  }, [])

  const confirmSocketBinding = useCallback((socket: WebSocket, generation: number) => {
    if (socketRef.current !== socket || socketGenerationRef.current !== generation) return
    bindingConfirmedRef.current = true
    flushEventOutbox(socket, generation)
  }, [flushEventOutbox])

  const enqueueEvent = useCallback((message: EventSendMessage) => {
    if (acknowledgedActionIdsRef.current.has(message.actionId)) return

    const outbox = eventOutboxRef.current
    if (!outbox.has(message.actionId)) {
      while (outbox.size >= EVENT_OUTBOX_LIMIT) {
        const oldest = outbox.keys().next().value as string | undefined
        if (!oldest) break
        outbox.delete(oldest)
      }
      outbox.set(message.actionId, { message, sentGeneration: null })
    }

    const socket = socketRef.current
    if (socket) flushEventOutbox(socket, socketGenerationRef.current)
  }, [flushEventOutbox])

  const resetEventDelivery = useCallback(() => {
    bindingConfirmedRef.current = false
    eventOutboxRef.current.clear()
    acknowledgedActionIdsRef.current.clear()
  }, [])

  const connect = useCallback((auth: NonNullable<typeof authRef.current>, reconnecting = false) => {
    if (socketRef.current?.readyState === WebSocket.OPEN || socketRef.current?.readyState === WebSocket.CONNECTING) return
    if (!reconnecting) resetEventDelivery()
    if (reconnectTimerRef.current != null) {
      window.clearTimeout(reconnectTimerRef.current)
      reconnectTimerRef.current = null
    }
    authRef.current = auth
    intentionalCloseRef.current = false
    bindingConfirmedRef.current = false
    setConnectionStatus(reconnecting ? 'reconnecting' : 'connecting')
    setError(null)
    const socket = new WebSocket(wsUrl())
    const generation = ++socketGenerationRef.current
    socketRef.current = socket

    socket.addEventListener('open', () => {
      if (socketRef.current !== socket || socketGenerationRef.current !== generation) return
      reconnectAttemptsRef.current = 0
      setConnectionStatus('connected')
      if (auth.role === 'master') {
        // ONLINE mode: auth:login first, then host:create
        const authToken = getAuthToken()
        if (authToken) {
          socket.send(JSON.stringify({ type: 'auth:login', token: authToken }))
          // The host:create will be sent after auth:ready is received
        } else {
          socket.send(JSON.stringify({ type: 'host:create', ...auth.input, resumeToken: auth.token }))
        }
      } else {
        socket.send(JSON.stringify({ type: 'player:join', ...auth.input, reconnectToken: auth.token }))
      }
    })

    socket.addEventListener('message', (event) => {
      if (socketRef.current !== socket || socketGenerationRef.current !== generation) return
      const message = parseSocketMessage(event.data)
      if (!message) return
      if (message.type === 'auth:ready') {
        setIsAuthenticated(true)
        setAuthUser({ id: String(message.userId), email: 'Mestre' })
        // Now send host:create after successful auth
        const masterAuth = authRef.current
        if (masterAuth?.role === 'master') {
          socket.send(JSON.stringify({ type: 'host:create', ...masterAuth.input, resumeToken: masterAuth.token }))
        }
      } else if (message.type === 'host:ready') {
        const nextCode = String(message.code)
        setCode(nextCode)
        setIsMaster(true)
        setJoinStatus('approved')
        localStorage.setItem(MASTER_TOKEN_KEY, String(message.masterToken))
        localStorage.setItem(MASTER_CODE_KEY, nextCode)
        authRef.current = { ...authRef.current!, token: String(message.masterToken) } as typeof authRef.current
        confirmSocketBinding(socket, generation)
      } else if (message.type === 'player:status') {
        if (!isSocketRecord(message.participant)) return
        const next = message.participant as LiveParticipant
        if (!['pending', 'approved', 'declined'].includes(next.status)) return
        setParticipant(next)
        setCode((currentCode) => auth.role === 'player' ? auth.input.code.toUpperCase() : currentCode)
        setCampaignTitle(String(message.campaignTitle || 'Sessão presencial'))
        setJoinStatus(next.status)
        if (next.reconnectToken && auth.role === 'player') {
          localStorage.setItem(`${PLAYER_TOKEN_PREFIX}${auth.input.code.toUpperCase()}`, next.reconnectToken)
          authRef.current = { ...authRef.current!, token: next.reconnectToken } as typeof authRef.current
        }
        if (next.status === 'approved') confirmSocketBinding(socket, generation)
      } else if (message.type === 'participant:list') {
        if (Array.isArray(message.participants)) setParticipants(message.participants as LiveParticipant[])
      } else if (message.type === 'session:resume') {
        setCode(String(message.code))
        setCampaignTitle(String(message.campaignTitle || 'Sessão presencial'))
        if (isSocketRecord(message.participant)) {
          setParticipant(message.participant as LiveParticipant)
          setJoinStatus((message.participant as LiveParticipant).status)
        }
        if (Array.isArray(message.participants)) setParticipants(message.participants as LiveParticipant[])
        setProjection((message.projection as SessionProjection | null) ?? null)
        setStage((message.stage as StagePresentation | null) ?? null)
        setEvents(Array.isArray(message.events) ? (message.events as LiveEvent[]) : [])
        confirmSocketBinding(socket, generation)
      } else if (message.type === 'session:state') {
        setProjection((message.projection as SessionProjection | null) ?? null)
      } else if (message.type === 'stage:update') {
        setStage((message.stage as StagePresentation | null) ?? null)
      } else if (message.type === 'event:new') {
        if (!isSocketRecord(message.event) || typeof message.event.id !== 'string') return
        const next = message.event as LiveEvent
        setEvents((current) => current.some((entry) => entry.id === next.id) ? current : [...current, next].slice(-200))
      } else if (message.type === 'event:ack') {
        const acknowledgedId = typeof message.actionId === 'string' ? message.actionId : ''
        if (acknowledgedId) {
          eventOutboxRef.current.delete(acknowledgedId)
          rememberAcknowledgedAction(acknowledgedId)
        }
      } else if (message.type === 'session:ended') {
        bindingConfirmedRef.current = false
        eventOutboxRef.current.clear()
        setJoinStatus('idle')
        setStage(null)
        setError('A sessão foi encerrada pelo Mestre.')
      } else if (message.type === 'error') {
        setConnectionStatus('error')
        setError(String(message.message || 'Falha na sessão LAN.'))
      }
    })

    socket.addEventListener('close', () => {
      if (socketRef.current !== socket || socketGenerationRef.current !== generation) return
      socketRef.current = null
      bindingConfirmedRef.current = false
      if (intentionalCloseRef.current || !authRef.current) {
        setConnectionStatus('offline')
        return
      }
      setConnectionStatus('reconnecting')
      const delay = Math.min(10_000, 500 * 2 ** reconnectAttemptsRef.current) * (0.5 + Math.random() * 0.5)
      reconnectAttemptsRef.current += 1
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null
        if (socketGenerationRef.current !== generation) return
        if (authRef.current) connect(authRef.current, true)
      }, delay)
    })

    socket.addEventListener('error', () => {
      if (socketRef.current !== socket || socketGenerationRef.current !== generation) return
      const auth = authRef.current
      const isOnline = auth?.role === 'master' && getAuthToken()
      setError(isOnline
        ? 'Não foi possível conectar ao servidor online.'
        : 'Servidor LAN indisponível. Inicie com npm run dev:lan.')
    })
  }, [confirmSocketBinding, rememberAcknowledgedAction, resetEventDelivery])

  useEffect(() => () => {
    intentionalCloseRef.current = true
    bindingConfirmedRef.current = false
    socketGenerationRef.current += 1
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current)
    const socket = socketRef.current
    socketRef.current = null
    socket?.close()
  }, [])

  const api = useMemo<LiveSessionApi>(() => ({
    connectionStatus,
    joinStatus,
    code,
    campaignTitle,
    isMaster,
    participant,
    participants,
    projection,
    stage,
    events,
    error,
    isAuthenticated,
    authUser,
    hostSession(input) {
      setCampaignTitle(input.campaignTitle)
      setIsMaster(true)
      const savedToken = localStorage.getItem(MASTER_TOKEN_KEY) || undefined
      connect({ role: 'master', input, token: savedToken })
    },
    joinSession(input) {
      const normalized = { ...input, code: input.code.replace(/[^a-z0-9]/gi, '').toUpperCase() }
      setCode(normalized.code)
      setIsMaster(false)
      const savedToken = localStorage.getItem(`${PLAYER_TOKEN_PREFIX}${normalized.code}`) || undefined
      connect({ role: 'player', input: normalized, token: savedToken })
    },
    approveParticipant(participantId, approved, characterId) {
      send({ type: 'participant:approve', participantId, approved, characterId })
    },
    syncProjection(nextProjection) {
      setProjection(nextProjection)
      send({ type: 'session:state', projection: nextProjection })
    },
    presentStage(nextStage) {
      setStage(nextStage)
      send({ type: 'stage:present', stage: nextStage })
    },
    sendEvent(kind, payload, audience = { kind: 'all' }, explicitActionId) {
      const id = explicitActionId || actionId()
      enqueueEvent({ type: 'event:send', actionId: id, event: { kind, payload, audience } })
      return id
    },
    endSession() {
      send({ type: 'session:end' })
    },
    disconnect() {
      intentionalCloseRef.current = true
      authRef.current = null
      resetEventDelivery()
      socketGenerationRef.current += 1
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current)
      const socket = socketRef.current
      socketRef.current = null
      socket?.close()
      setConnectionStatus('offline')
      setJoinStatus('idle')
    },
    async login(email, password) {
      try {
        const res = await fetch(`${apiBaseUrl()}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        })
        const data = await res.json()
        if (data.error) return data.error
        setAuthToken(data.access_token)
        setIsAuthenticated(true)
        setAuthUser({ id: data.user.id, email: data.user.email })
        return null
      } catch {
        return 'Erro de conexão com o servidor.'
      }
    },
    async signup(email, password) {
      try {
        const res = await fetch(`${apiBaseUrl()}/api/auth/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        })
        const data = await res.json()
        if (data.error) return data.error
        return null
      } catch {
        return 'Erro de conexão com o servidor.'
      }
    },
    logout() {
      clearAuthToken()
      setIsAuthenticated(false)
      setAuthUser(null)
      intentionalCloseRef.current = true
      authRef.current = null
      resetEventDelivery()
      socketGenerationRef.current += 1
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current)
      const socket = socketRef.current
      socketRef.current = null
      socket?.close()
      setConnectionStatus('offline')
      setJoinStatus('idle')
    },
  }), [campaignTitle, code, connect, connectionStatus, enqueueEvent, error, events, isAuthenticated, authUser, isMaster, joinStatus, participant, participants, projection, resetEventDelivery, send, stage])

  return <LiveSessionContext.Provider value={api}>{children}</LiveSessionContext.Provider>
}

export function useLiveSession() {
  const context = useContext(LiveSessionContext)
  if (!context) throw new Error('LiveSessionProvider ausente')
  return context
}

export function useOptionalLiveSession() {
  return useContext(LiveSessionContext)
}
