import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomInt } from 'node:crypto'
import { join } from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { getInitiativeValue } from '@/rulesets/initiative'
import { getRuleset, type RulesetId } from '@/rulesets/registry'
import { buildPlayerAction, getSyntheticAgentProfiles } from '@/playtest/agentBehavior'

const ROOT = process.cwd()
const PORT = 47_500 + randomInt(400)
const ORIGIN = `http://127.0.0.1:${PORT}`
const AGENTS = ['master', 'player-1', 'player-2', 'player-3', 'player-4', 'player-5']
const ROUND = Number(process.env.PLAYTEST_ROUND || '1')
type Message = Record<string, any>

let server: ChildProcess | undefined
let browser: Browser | undefined

function sleep(ms: number) { return new Promise((resolve) => setTimeout(resolve, ms)) }

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try { if ((await fetch(`${ORIGIN}/api/health`)).ok) return } catch { /* binding */ }
    await sleep(100)
  }
  throw new Error('Local LAN server did not become healthy.')
}

async function receive(page: Page, outgoing: Message, type: string, predicate: (message: Message) => boolean = () => true, correlationId?: string): Promise<Message> {
  return page.evaluate(async ({ outgoing, type, correlationId }) => {
    const state = (globalThis as any).__rulesetScenario || { socket: null, queue: [], waiters: [] }
    ;(globalThis as any).__rulesetScenario = state
    const matches = (message: Message) => message.type === type
      && (!correlationId || message.actionId === correlationId || message.event?.actionId === correlationId)
    if (!state.socket) {
      state.socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`)
      state.socket.addEventListener('message', (event: MessageEvent<string>) => {
        const message = JSON.parse(event.data)
        const waiterIndex = state.waiters.findIndex((waiter: any) => waiter.matches(message))
        if (waiterIndex >= 0) state.waiters.splice(waiterIndex, 1)[0].resolve(message)
        else state.queue.push(message)
      })
      await new Promise<void>((resolve, reject) => {
        state.socket.addEventListener('open', () => resolve(), { once: true })
        state.socket.addEventListener('error', () => reject(new Error('WebSocket connection failed')), { once: true })
      })
    }
    const queuedIndex = state.queue.findIndex((message: Message) => matches(message))
    if (queuedIndex >= 0) return state.queue.splice(queuedIndex, 1)[0]
    return await new Promise<Message>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${type}`)), 5_000)
      state.waiters.push({ matches, resolve: (value: Message) => { clearTimeout(timer); resolve(value) } })
      state.socket.send(JSON.stringify(outgoing))
    })
  }, { outgoing, type, correlationId })
    .then((message) => predicate(message) ? message : receive(page, outgoing, type, predicate))
}

async function send(page: Page, message: Message) {
  await page.evaluate((outgoing) => {
    const socket = (globalThis as any).__rulesetScenario?.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error('Scenario WebSocket is not open')
    socket.send(JSON.stringify(outgoing))
  }, message)
}

function fixture(rulesetId: RulesetId) {
  const common = { health: { current: 12, max: 12 } }
  if (rulesetId === 'dnd5e') return {
    id: 'scenario-dnd5e-character', name: 'Synthetic D&D hero', type: 'PLAYER',
    rulesetId, dnd: { abilityScores: { STR: 8, DEX: 16, CON: 14, INT: 12, WIS: 10, CHA: 10 } },
    resources: common,
  }
  if (rulesetId === '3det-victory') return {
    id: 'scenario-3det-character', name: 'Synthetic 3DeT hero', type: 'PLAYER',
    rulesetId, threeDet: { maxHp: 12, maxMp: 8 }, resources: { health: common.health, mana: { current: 8, max: 8 } },
  }
  return {
    id: 'scenario-ordem-character', name: 'Synthetic paranormal agent', type: 'PLAYER',
    rulesetId, ordem: { attributes: { agility: 3, intellect: 2, presence: 2, strength: 1, vigor: 2 }, resources: { health: common.health, effort: { current: 8, max: 8 }, sanity: { current: 10, max: 10 } } },
  }
}

function projection(rulesetId: RulesetId) {
  const character = fixture(rulesetId)
  return {
    campaign: { id: `synthetic-${rulesetId}`, title: `Synthetic ${rulesetId}`, rulesetId },
    session: { isActive: true, startedAt: Date.now(), endedAt: null, activeSceneId: 'opening', activeCombatId: null },
    scene: { id: 'opening', name: 'Synthetic ruleset scene', objective: 'Verify supported ruleset behavior' },
    combat: null, characters: Array.from({ length: 5 }, (_, index) => ({ ...character, id: `${character.id}-${index + 1}`, name: `${character.name} ${index + 1}` })),
    audio: { currentTrackUrl: null, volume: 0.5, isPlaying: false, isMuted: false }, updatedAt: Date.now(),
  }
}

async function runScenario(rulesetId: RulesetId) {
  if (![1, 2].includes(ROUND)) throw new Error(`PLAYTEST_ROUND must be 1 or 2, got ${ROUND}`)
  const ruleset = getRuleset(rulesetId)
  const contexts: BrowserContext[] = []
  const pages: Page[] = []
  const events: Array<{ at: string; agent_id: string; action: string; verified: boolean; details?: unknown }> = []
  const observe = (agent_id: string, action: string, details?: unknown) => events.push({
    at: new Date().toISOString(), agent_id, action, verified: true, ...(details === undefined ? {} : { details }),
  })
  try {
    for (const agent of AGENTS) {
      const context = await browser!.newContext({ storageState: { cookies: [], origins: [] }, userAgent: `ruleset-scenario/${rulesetId}/${agent}` })
      contexts.push(context)
      const page = await context.newPage()
      await page.goto(ORIGIN, { waitUntil: 'domcontentloaded' })
      pages.push(page)
      observe(agent, 'isolated_browser_context_ready', { browser: await browser!.version() })
    }
    const master = pages[0]
    const players = pages.slice(1)
    const initialProjection = projection(rulesetId)
    const ready = await receive(master, { type: 'host:create', campaignId: initialProjection.campaign.id, campaignTitle: initialProjection.campaign.title, projection: initialProjection }, 'host:ready')
    observe('master', 'campaign_created', { campaign_id: initialProjection.campaign.id, ruleset_id: rulesetId })
    const joins = await Promise.all(players.map((page, index) => receive(page, { type: 'player:join', code: ready.code, playerName: `Synthetic ${rulesetId} player ${index + 1}` }, 'player:status')))
    expect(joins).toHaveLength(5)
    players.forEach((_, index) => observe(`player-${index + 1}`, 'joined_campaign', { status: joins[index].participant?.status }))
    const list = await receive(master, {}, 'participant:list', (message) => message.participants?.length === 5)
    const participants = players.map((_, index) => list.participants.find((item: Message) => item.playerName === `Synthetic ${rulesetId} player ${index + 1}`))
    expect(participants.every(Boolean)).toBe(true)
    await Promise.all(players.map((_, index) => send(master, { type: 'participant:approve', participantId: participants[index].id, approved: true, characterId: `${fixture(rulesetId).id}-${index + 1}` })))
    const resumes = await Promise.all(players.map((page) => receive(page, {}, 'session:resume')))
    resumes.forEach((resume, index) => expect(resume.projection.characters[0].id).toBe(`${fixture(rulesetId).id}-${index + 1}`))
    players.forEach((_, index) => observe(`player-${index + 1}`, 'approved_and_resumed_own_character', { character_id: resumes[index].projection.characters[0].id }))

    const randomValues = rulesetId === 'ordem-compatible' ? [0.05, 0.9, 0.3] : [0.9]
    const rolls = randomValues.map((value) => value)
    let cursor = 0
    const result = ruleset.dice.roll({ attributeId: ruleset.combat.initiativeAttributeId, attributeValue: rulesetId === 'ordem-compatible' ? 3 : rulesetId === '3det-victory' ? 4 : undefined, bonus: 2, difficulty: 15 }, () => randomValues[cursor++] ?? 0)
    const initiativeCharacter: any = rulesetId === 'dnd5e' ? { dnd: { abilityScores: { DEX: 16 } }, skill: 0 } : { skill: rulesetId === 'ordem-compatible' ? 3 : 4 }
    const initiative = getInitiativeValue(initiativeCharacter, ruleset.combat.initiativeAttributeId)
    // 3DeT: 1d6=6 + H4 + crítico (H outra vez) + 2 = 16 >= 15 → acerto crítico
    expect(result.outcome).toBe(rulesetId === '3det-victory' ? 'critical' : 'success')
    expect(initiative).toBe(rulesetId === 'dnd5e' ? 16 : rulesetId === '3det-victory' ? 4 : 3)
    observe('master', 'ruleset_dice_and_initiative_verified', { outcome: result.outcome, initiative, expression: ruleset.dice.defaultExpression })

    await send(master, { type: 'stage:present', stage: { id: `public-${rulesetId}`, kind: 'scene', title: 'Public supported scene', body: 'Observed by every synthetic player.', audience: { kind: 'all' } } })
    await Promise.all(players.map((page) => receive(page, {}, 'stage:update')))
    players.forEach((_, index) => observe(`player-${index + 1}`, 'received_public_scene'))
    await send(master, { type: 'stage:present', stage: { id: `private-${rulesetId}`, kind: 'message', title: 'Private clue', body: 'Observed by player three only.', audience: { kind: 'participants', participantIds: [participants[2].id] } } })
    await receive(players[2], {}, 'stage:update')
    await sleep(150)
    const leaks = await Promise.all(players.filter((_, index) => index !== 2).map((page) => page.evaluate((id) => ((globalThis as any).__rulesetScenario?.queue || []).some((message: Message) => message.type === 'stage:update' && message.stage?.id === id), `private-${rulesetId}`)))
    expect(leaks).toEqual([false, false, false, false])
    observe('player-3', 'received_private_clue')
    players.filter((_, index) => index !== 2).forEach((_, index) => observe(`player-${index < 2 ? index + 1 : index + 2}`, 'private_clue_not_received'))

    const playerActions: Message[] = []
    for (const [index, profile] of getSyntheticAgentProfiles(rulesetId).entries()) {
      const characterId = `${fixture(rulesetId).id}-${index + 1}`
      const actionId = `${rulesetId}-r${ROUND}-${profile.agentId}-${Date.now()}`
      const action = buildPlayerAction(rulesetId, profile, characterId, () => (index + 7) / 20)
      const masterEvent = receive(master, {}, 'event:new', () => true, actionId)
      const ack = await receive(players[index], {
        type: 'event:send', actionId, event: { ...action, audience: { kind: 'all' } },
      }, 'event:ack', () => true, actionId)
      expect(ack.duplicate).toBe(false)
      const observedEvent = await masterEvent
      expect(observedEvent.event.actionId).toBe(actionId)
      expect(observedEvent.event.actor.characterId).toBe(characterId)
      expect(observedEvent.event.payload).toMatchObject(action.payload)
      playerActions.push({ agent_id: profile.agentId, action_id: actionId, payload: action.payload, server_event_id: observedEvent.event.id })
      observe(profile.agentId, 'ruleset_action_sent_and_observed_by_master', {
        action_id: actionId, attribute_id: action.payload.attributeId,
        server_event_id: observedEvent.event.id, roll: action.payload.total,
        outcome: action.payload.outcome, intent: action.payload.intent,
      })
    }

    const nextProjection = { ...initialProjection, updatedAt: Date.now(), session: { ...initialProjection.session, activeCombatId: `combat-${rulesetId}` } }
    await send(master, { type: 'session:state', projection: nextProjection })
    const states = await Promise.all(players.map((page) => receive(page, {}, 'session:state')))
    states.forEach((state, index) => expect(state.projection.characters[0].id).toBe(`${fixture(rulesetId).id}-${index + 1}`))
    players.forEach((_, index) => observe(`player-${index + 1}`, 'session_state_updated', { active_combat_id: states[index].projection.session.activeCombatId }))

    const artifact = {
      schema_version: 2, status: 'interaction_evidence_collected', evidence_type: 'synthetic_playtest_interaction',
      evaluation_status: 'not_evaluated', run_id: `${rulesetId}-round-${ROUND}-${Date.now()}`,
      system: rulesetId, round: ROUND, transport: 'local-lan-server', browser: await browser!.version(),
      participants: AGENTS.map((agent_id, index) => ({ agent_id, role: index === 0 ? 'master' : 'player', synthetic: true, isolated_context: true })),
      ruleset: { id: ruleset.id, name: ruleset.name, dice_expression: ruleset.dice.defaultExpression, initiative_attribute: ruleset.combat.initiativeAttributeId },
      observed: { roll: result, initiative, rolls, player_count: players.length, private_visibility: leaks, player_actions: playerActions },
      events, errors: [], blockers: [], safety: { synthetic_data_only: true, local_only: true, paid_services: false, public_deploy: false, jev: false },
      started_at: events[0]?.at, finished_at: new Date().toISOString(),
    }
    const evidenceDirectory = join(ROOT, '.mission', 'evidence')
    await mkdir(evidenceDirectory, { recursive: true })
    const evidencePath = join(evidenceDirectory, `playtest-${rulesetId}-round-${ROUND}.json`)
    await writeFile(evidencePath, `${JSON.stringify(artifact, null, 2)}\n`)
    const written = JSON.parse(await (await import('node:fs/promises')).readFile(evidencePath, 'utf8'))
    if (written.status !== 'interaction_evidence_collected' || written.system !== rulesetId || written.round !== ROUND
      || written.participants.length !== 6 || new Set(written.participants.map((item: Message) => item.agent_id)).size !== 6
      || written.events.length < 10 || written.events.some((event: Message) => !event.verified || !event.at)
      || written.observed.player_actions.length !== 5
      || new Set(written.observed.player_actions.map((action: Message) => action.agent_id)).size !== 5
      || written.evaluation_status !== 'not_evaluated') throw new Error('Playtest evidence contract validation failed')
    console.log(`PLAYTEST_EVIDENCE ${rulesetId} round=${ROUND} agents=6 run_id=${written.run_id} evidence=${evidencePath}`)
    return artifact
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
  }
}

beforeAll(async () => {
  server = spawn(process.execPath, ['./server/lan-server.mjs', '--production'], { cwd: ROOT, env: { ...process.env, APP_MODE: 'lan', LAN_HOST: '127.0.0.1', LAN_PORT: String(PORT) }, stdio: 'ignore' })
  await waitForServer()
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] })
})

afterAll(async () => { await browser?.close(); if (server && !server.killed) server.kill('SIGTERM') })

describe('ruleset-specific six-context local scenarios', () => {
  it('dnd5e executes D&D 5e registry roll and isolated state flow', async () => { const artifact = await runScenario('dnd5e'); expect(artifact.status).toBe('interaction_evidence_collected') })
  it('3det-victory executes 3DeT Victory registry roll and isolated state flow', async () => { const artifact = await runScenario('3det-victory'); expect(artifact.status).toBe('interaction_evidence_collected') })
  it('ordem-compatible executes Paranormal registry roll and isolated state flow', async () => { const artifact = await runScenario('ordem-compatible'); expect(artifact.status).toBe('interaction_evidence_collected') })
}, 90_000)
