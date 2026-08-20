import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveSessionProvider, useLiveSession } from './LiveSessionContext'

vi.mock('@/config/env', () => ({
  apiBaseUrl: () => 'http://localhost:4173',
  wsUrl: () => 'ws://localhost:4173',
}))

type SocketEventType = 'open' | 'message' | 'close' | 'error'
type SocketListener = (event: any) => void

class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static instances: FakeWebSocket[] = []

  readonly url: string
  readyState = FakeWebSocket.CONNECTING
  sent: string[] = []
  private readonly listeners = new Map<SocketEventType, SocketListener[]>()

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  addEventListener(type: SocketEventType, listener: SocketListener) {
    const current = this.listeners.get(type) ?? []
    current.push(listener)
    this.listeners.set(type, current)
  }

  send(data: string) {
    if (this.readyState !== FakeWebSocket.OPEN) throw new Error('socket is not open')
    this.sent.push(String(data))
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close', { code: 1000 })
  }

  open() {
    this.readyState = FakeWebSocket.OPEN
    this.emit('open', {})
  }

  receive(message: unknown) {
    const data = typeof message === 'string' ? message : JSON.stringify(message)
    this.emit('message', { data })
  }

  serverClose() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close', { code: 1006 })
  }

  emitOldClose() {
    this.emit('close', { code: 1006 })
  }

  emitError() {
    this.emit('error', {})
  }

  private emit(type: SocketEventType, event: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

function sentMessages(socket: FakeWebSocket, type?: string) {
  const messages = socket.sent.map((entry) => JSON.parse(entry) as Record<string, any>)
  return type ? messages.filter((message) => message.type === type) : messages
}

function approvedParticipant() {
  return {
    id: 'participant-1',
    playerName: 'Ana',
    characterId: 'character-1',
    status: 'approved',
    connected: true,
    joinedAt: 1,
    lastSeenAt: 1,
    reconnectToken: 'reconnect-token',
  }
}

function pendingParticipant() {
  return { ...approvedParticipant(), status: 'pending', characterId: null }
}

function hostInput() {
  return {
    campaignId: 'campaign-1',
    campaignTitle: 'Mesa Segura',
    projection: {
      campaign: null,
      session: { isActive: true, startedAt: 1, endedAt: null, activeSceneId: null, activeCombatId: null },
      scene: null,
      combat: null,
      characters: [],
      audio: { currentTrackUrl: null, volume: 0.5, isPlaying: false, isMuted: false, loop: true },
      updatedAt: 1,
    },
  }
}

function renderLiveSession() {
  let current: ReturnType<typeof useLiveSession> | null = null
  function Probe() {
    current = useLiveSession()
    return null
  }
  render(<LiveSessionProvider><Probe /></LiveSessionProvider>)
  return () => current!
}

beforeEach(() => {
  localStorage.clear()
  FakeWebSocket.instances = []
  vi.stubGlobal('WebSocket', FakeWebSocket)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('LiveSessionContext resiliente', () => {
  it('ignora JSON inválido ou estrutura inválida e continua processando mensagens válidas', () => {
    const live = renderLiveSession()
    act(() => live().hostSession(hostInput()))
    const socket = FakeWebSocket.instances[0]

    act(() => socket.open())
    expect(() => {
      act(() => {
        socket.receive('{json-incompleto')
        socket.receive('null')
        socket.receive('[]')
        socket.receive({ type: 'player:status', participant: null })
      })
    }).not.toThrow()

    act(() => socket.receive({ type: 'host:ready', code: 'SAFE01', masterToken: 'master-token' }))
    expect(live().code).toBe('SAFE01')
    expect(live().joinStatus).toBe('approved')
    expect(live().connectionStatus).toBe('connected')
  })

  it('retém um evento até vínculo, reenvia o mesmo actionId após reconnect e remove no ACK', () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const live = renderLiveSession()

    act(() => live().joinSession({ code: 'abc123', playerName: 'Ana' }))
    const firstSocket = FakeWebSocket.instances[0]
    act(() => firstSocket.open())

    let stableActionId = ''
    act(() => {
      stableActionId = live().sendEvent('message', { text: 'segredo' }, { kind: 'master' })
      live().sendEvent('message', { text: 'duplicado' }, { kind: 'master' }, stableActionId)
    })
    expect(sentMessages(firstSocket, 'event:send')).toHaveLength(0)

    act(() => firstSocket.receive({ type: 'player:status', participant: pendingParticipant(), campaignTitle: 'Mesa' }))
    expect(sentMessages(firstSocket, 'event:send')).toHaveLength(0)

    act(() => firstSocket.receive({ type: 'player:status', participant: approvedParticipant(), campaignTitle: 'Mesa' }))
    expect(sentMessages(firstSocket, 'event:send')).toHaveLength(1)
    expect(sentMessages(firstSocket, 'event:send')[0].actionId).toBe(stableActionId)
    expect(sentMessages(firstSocket, 'event:send')[0].event.payload).toEqual({ text: 'segredo' })

    act(() => firstSocket.serverClose())
    expect(live().connectionStatus).toBe('reconnecting')
    act(() => vi.advanceTimersByTime(500))
    const secondSocket = FakeWebSocket.instances[1]
    act(() => secondSocket.open())
    expect(sentMessages(secondSocket, 'event:send')).toHaveLength(0)

    act(() => secondSocket.receive({ type: 'player:status', participant: approvedParticipant(), campaignTitle: 'Mesa' }))
    expect(sentMessages(secondSocket, 'event:send')).toHaveLength(1)
    expect(sentMessages(secondSocket, 'event:send')[0].actionId).toBe(stableActionId)

    act(() => secondSocket.receive({
      type: 'session:resume',
      code: 'ABC123',
      campaignTitle: 'Mesa',
      participant: approvedParticipant(),
      projection: null,
      stage: null,
      events: [],
    }))
    expect(sentMessages(secondSocket, 'event:send')).toHaveLength(1)

    act(() => secondSocket.receive({ type: 'event:ack', actionId: stableActionId, duplicate: false }))
    act(() => secondSocket.serverClose())
    act(() => vi.advanceTimersByTime(500))
    const thirdSocket = FakeWebSocket.instances[2]
    act(() => thirdSocket.open())
    act(() => thirdSocket.receive({ type: 'player:status', participant: approvedParticipant(), campaignTitle: 'Mesa' }))
    expect(sentMessages(thirdSocket, 'event:send')).toHaveLength(0)

    act(() => live().sendEvent('message', { text: 'acknowledged' }, { kind: 'all' }, stableActionId))
    expect(sentMessages(thirdSocket, 'event:send')).toHaveLength(0)
  })

  it('limita a outbox e mantém apenas uma entrada para cada actionId', () => {
    const live = renderLiveSession()
    act(() => live().joinSession({ code: 'limit1', playerName: 'Ana' }))
    const socket = FakeWebSocket.instances[0]
    act(() => socket.open())

    act(() => {
      for (let index = 0; index < 105; index += 1) {
        live().sendEvent('message', { index }, { kind: 'all' }, `action-${index}`)
      }
      live().sendEvent('message', { index: 999 }, { kind: 'all' }, 'action-104')
    })
    expect(sentMessages(socket, 'event:send')).toHaveLength(0)

    act(() => socket.receive({ type: 'player:status', participant: approvedParticipant(), campaignTitle: 'Mesa' }))
    const events = sentMessages(socket, 'event:send')
    expect(events).toHaveLength(100)
    expect(events[0].actionId).toBe('action-5')
    expect(events.at(-1)?.actionId).toBe('action-104')
    expect(new Set(events.map((event) => event.actionId)).size).toBe(100)
  })

  it('ignora mensagens, erros e close tardios de um socket substituído', () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const live = renderLiveSession()
    act(() => live().hostSession(hostInput()))
    const oldSocket = FakeWebSocket.instances[0]
    act(() => oldSocket.open())
    act(() => oldSocket.receive({ type: 'host:ready', code: 'OLD001', masterToken: 'old-token' }))

    act(() => oldSocket.serverClose())
    act(() => vi.advanceTimersByTime(500))
    const currentSocket = FakeWebSocket.instances[1]
    act(() => currentSocket.open())
    act(() => currentSocket.receive({ type: 'host:ready', code: 'NEW001', masterToken: 'new-token' }))

    act(() => {
      oldSocket.receive({ type: 'session:ended', code: 'OLD001' })
      oldSocket.receive({ type: 'error', message: 'erro obsoleto' })
      oldSocket.emitError()
      oldSocket.emitOldClose()
    })

    expect(live().code).toBe('NEW001')
    expect(live().connectionStatus).toBe('connected')
    expect(live().joinStatus).toBe('approved')
    expect(live().error).toBeNull()
    expect(FakeWebSocket.instances).toHaveLength(2)
  })
})
