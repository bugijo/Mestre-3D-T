import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { join } from 'node:path'

const ROOT = process.cwd()
const PORT = 47_500 + randomInt(400)
const ORIGIN = `http://127.0.0.1:${PORT}`
const SYNTHETIC_AGENTS = ['master', 'player-1', 'player-2', 'player-3', 'player-4', 'player-5'] as const

type Message = Record<string, any>
type Matcher = { type: string; participantStatus?: string; participantCount?: number; stageId?: string }

let server: ChildProcess | undefined
let browser: Browser | undefined
const contexts: BrowserContext[] = []
const pages: Page[] = []

function sleep(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${ORIGIN}/api/health`)
      if (response.ok) return
    } catch {
      // The local server can take a moment to bind its loopback port.
    }
    await sleep(100)
  }
  throw new Error('The local LAN playtest server did not become healthy.')
}

async function message(page: Page, outgoing: Message, matcher: Matcher) {
  return page.evaluate(async ({ outgoing, match }) => {
    const state = (globalThis as any).__sixAgentHarness || {
      socket: null,
      queue: [],
      waiters: [],
    }
    ;(globalThis as any).__sixAgentHarness = state
    state.queue ||= []
    state.waiters ||= []
    const find = (item: Message) => item.type === match.type
      && (match.participantStatus === undefined || item.participant?.status === match.participantStatus)
      && (match.participantCount === undefined || item.participants?.length === match.participantCount)
      && (match.stageId === undefined || item.stage?.id === match.stageId)
    if (!state.socket) {
      state.socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`)
      state.socket.addEventListener('message', (event: MessageEvent<string>) => {
        try {
          const item = JSON.parse(event.data)
          const index = state.waiters.findIndex((waiter: any) => waiter.predicate(item))
          if (index >= 0) {
            const waiter = state.waiters.splice(index, 1)[0]
            clearTimeout(waiter.timer)
            waiter.resolve(item)
          } else {
            state.queue.push(item)
          }
        } catch (error) {
          console.error('Invalid playtest server message', error)
        }
      })
      await new Promise<void>((resolve, reject) => {
        state.socket.addEventListener('open', () => resolve(), { once: true })
        state.socket.addEventListener('error', () => reject(new Error('WebSocket connection failed')), { once: true })
      })
    }
    const queued = state.queue.findIndex((item: Message) => find(item) === true)
    if (queued >= 0) return state.queue.splice(queued, 1)[0]
    return await new Promise<Message>((resolve, reject) => {
      const waiter = { resolve, predicate: (item: Message) => find(item) === true, timer: setTimeout(() => reject(new Error(`Timed out waiting for ${JSON.stringify(match)}`)), 5_000) }
      state.waiters.push(waiter)
      state.socket.send(JSON.stringify(outgoing))
    })
  }, { outgoing, match: matcher })
}

async function sendMessage(page: Page, outgoing: Message) {
  await page.evaluate(async (outgoing) => {
    const state = (globalThis as any).__sixAgentHarness
    if (!state?.socket || state.socket.readyState !== WebSocket.OPEN) throw new Error('Harness WebSocket is not open')
    state.socket.send(JSON.stringify(outgoing))
  }, outgoing)
}

function projection(rulesetId: 'dnd5e' | '3det-victory' | 'ordem-compatible') {
  return {
    campaign: { id: `synthetic-${rulesetId}`, title: `Synthetic ${rulesetId} Campaign`, rulesetId },
    session: { isActive: true, startedAt: Date.now(), endedAt: null, activeSceneId: 'opening', activeCombatId: null },
    scene: { id: 'opening', name: 'Synthetic Opening', objective: 'Verify local playtest isolation' },
    combat: null,
    characters: Array.from({ length: 5 }, (_, index) => ({
      id: `synthetic-character-${index + 1}`,
      name: `Synthetic Character ${index + 1}`,
      type: 'PLAYER',
      ordem: { resources: { health: { current: 10 + index, max: 10 + index } } },
    })),
    audio: { currentTrackUrl: null, volume: 0.5, isPlaying: false, isMuted: false },
    updatedAt: Date.now(),
  }
}

beforeAll(async () => {
  server = spawn(process.execPath, ['./server/lan-server.mjs', '--production'], {
    cwd: ROOT,
    env: { ...process.env, APP_MODE: 'lan', LAN_HOST: '127.0.0.1', LAN_PORT: String(PORT) },
    stdio: 'ignore',
  })
  await waitForServer()
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })
  for (const agent of SYNTHETIC_AGENTS) {
    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
      userAgent: `six-agent-harness/${agent}`,
    })
    contexts.push(context)
    const page = await context.newPage()
    await page.goto(ORIGIN, { waitUntil: 'domcontentloaded' })
    pages.push(page)
  }
})

afterAll(async () => {
  await Promise.all(contexts.map((context) => context.close()))
  await browser?.close()
  if (server && !server.killed) server.kill('SIGTERM')
})

describe.each(['dnd5e', '3det-victory', 'ordem-compatible'] as const)('six-agent %s local Playwright playtest harness', (rulesetId) => {
  it(`runs one master and five isolated synthetic browser contexts for ${rulesetId}`, async () => {
    const master = pages[0]
    const players = pages.slice(1)
    expect(pages).toHaveLength(6)

    const ready = await message(master, {
      type: 'host:create',
      campaignId: `synthetic-${rulesetId}`,
      campaignTitle: `Synthetic ${rulesetId} Campaign`,
      projection: projection(rulesetId),
    }, { type: 'host:ready' })
    expect(ready.resumed).toBe(false)

    const pending = await Promise.all(players.map((page, index) => message(page, {
      type: 'player:join', code: ready.code, playerName: `Synthetic Player ${index + 1}`,
    }, { type: 'player:status' })))
    expect(pending).toHaveLength(5)
    const participantList = await message(master, {}, { type: 'participant:list', participantCount: 5 })
    const playerParticipants = players.map((_, index) => participantList.participants.find(
      (participant: Message) => participant.playerName === `Synthetic Player ${index + 1}`,
    ))
    expect(playerParticipants.every(Boolean)).toBe(true)

    await Promise.all(players.map((_, index) => sendMessage(master, {
      type: 'participant:approve',
      participantId: playerParticipants[index].id,
      approved: true,
      characterId: `synthetic-character-${index + 1}`,
    })))

    // Approval messages are delivered to each player; asking each isolated page for its
    // resume proves that browser storage and projected state are not shared.
    const resumes = await Promise.all(players.map((page) => message(page, {}, { type: 'session:resume' })))
    resumes.forEach((resume, index) => {
      expect(resume.projection.characters).toHaveLength(1)
      expect(resume.projection.characters[0].id).toBe(`synthetic-character-${index + 1}`)
    })

    await sendMessage(master, {
      type: 'stage:present',
      stage: { id: 'public-stage', kind: 'scene', title: 'Public synthetic scene', body: 'Visible to all synthetic players.', audience: { kind: 'all' } },
    })
    await Promise.all(players.map((page) => message(page, {}, { type: 'stage:update', stageId: 'public-stage' })))

    const privateTarget = playerParticipants[2].id
    await sendMessage(master, {
      type: 'stage:present',
      stage: { id: 'private-stage', kind: 'message', title: 'Private synthetic clue', body: 'Only synthetic player 3 may see this.', audience: { kind: 'participants', participantIds: [privateTarget] } },
    })
    await message(players[2], {}, { type: 'stage:update', stageId: 'private-stage' })
    await sleep(150)
    const privateLeaks = await Promise.all(players.filter((_, index) => index !== 2).map((page) => page.evaluate(() => {
      const state = (globalThis as any).__sixAgentHarness
      return state?.queue?.some((item: Message) => item.type === 'stage:update' && item.stage?.id === 'private-stage') ?? false
    })))
    expect(privateLeaks).toEqual([false, false, false, false])

    const agents = SYNTHETIC_AGENTS.map((agentId, index) => ({
      agent_id: agentId,
      role: agentId === 'master' ? 'master' : 'player',
      synthetic: true,
      isolated_context: true,
      participant_id: index === 0 ? null : participantList.participants[index - 1].id,
      character_id: index === 0 ? null : `synthetic-character-${index}`,
      checks: index === 0
        ? ['host-created', 'five-players-joined', 'all-players-approved', 'public-stage-delivered', 'private-stage-isolated']
        : ['joined', 'approved', 'resumed-own-character', 'received-public-stage', ...(index === 3 ? ['received-private-stage'] : ['did-not-receive-private-stage'])],
    }))
    const artifact = {
      schema_version: 1,
      status: 'harness_verified',
      transport: 'local-lan-server',
      browser: await browser.version(),
      agent_count: 6,
      agents,
      observed_flows: ['participant-join', 'master-approval', 'session-resume', 'public-stage', 'private-stage-isolation'],
      safety: { synthetic_data_only: true, local_only: true, paid_services: false, public_deploy: false, jev: false },
    }
    expect(artifact.transport).toBe('local-lan-server')
    expect(artifact.status).toBe('harness_verified')
    expect(artifact.agents).toHaveLength(6)
    const evidenceDirectory = join(ROOT, '.mission', 'evidence')
    await mkdir(evidenceDirectory, { recursive: true })
    await writeFile(join(evidenceDirectory, 'six-agent-harness.json'), `${JSON.stringify(artifact, null, 2)}\n`)
    console.log('SIX_AGENT_HARNESS transport=local-lan-server agents=6')
  }, 30_000)
})
