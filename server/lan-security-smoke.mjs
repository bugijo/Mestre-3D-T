import http from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { respondToHttpFailure } from './http-boundary.mjs'
import { validateOrigin } from './origin-validator.mjs'

const port = 48_000 + (process.pid % 1_000)
const origin = `http://127.0.0.1:${port}`
const websocketUrl = `ws://127.0.0.1:${port}/ws`
const dataDirectory = await mkdtemp(join(tmpdir(), 'rpg-lan-security-'))
const dataFile = join(dataDirectory, 'sessions.json')
let serverProcess = null
let serverOutput = ''
let clients = []

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

class JsonClient {
  constructor(socket) {
    this.socket = socket
    this.queue = []
    this.waiters = []
    this.closed = false
    socket.on('message', (raw) => {
      const message = JSON.parse(String(raw))
      const index = this.waiters.findIndex((waiter) => waiter.predicate(message))
      if (index >= 0) {
        const [waiter] = this.waiters.splice(index, 1)
        clearTimeout(waiter.timer)
        waiter.resolve(message)
      } else {
        this.queue.push(message)
      }
    })
    socket.on('close', () => { this.closed = true })
  }

  send(message) {
    this.socket.send(JSON.stringify(message))
  }

  sendRaw(message) {
    this.socket.send(message)
  }

  next(predicate, timeoutMs = 3_000) {
    const index = this.queue.findIndex(predicate)
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0])
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, timer: null }
      waiter.timer = setTimeout(() => {
        const waiterIndex = this.waiters.indexOf(waiter)
        if (waiterIndex >= 0) this.waiters.splice(waiterIndex, 1)
        reject(new Error(`Timeout esperando mensagem; fila=${JSON.stringify(this.queue.map((entry) => `${entry.type}:${entry.code || ''}`))}`))
      }, timeoutMs)
      this.waiters.push(waiter)
    })
  }

  async waitForClose(timeoutMs = 3_000) {
    if (this.closed) return
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Socket substituído não fechou.')), timeoutMs)
      this.socket.once('close', () => { clearTimeout(timer); resolve() })
    })
  }

  close() {
    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) this.socket.close()
  }
}

async function connect(customOrigin = origin) {
  const socket = new WebSocket(websocketUrl, { headers: { Origin: customOrigin } })
  await new Promise((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  const client = new JsonClient(socket)
  clients.push(client)
  return client
}

async function expectUpgradeRejected(customOrigin, expectedStatus) {
  const socket = new WebSocket(websocketUrl, { headers: { Origin: customOrigin } })
  await new Promise((resolve, reject) => {
    let settled = false
    const finish = (error) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve()
    }
    socket.once('open', () => finish(new Error(`Origin ${customOrigin} foi aceita indevidamente.`)))
    socket.once('unexpected-response', (_request, response) => {
      response.resume()
      finish(response.statusCode === expectedStatus ? null : new Error(`Upgrade retornou ${response.statusCode}, esperado ${expectedStatus}.`))
    })
    socket.once('error', () => {})
    setTimeout(() => finish(new Error('Timeout esperando rejeição de upgrade.')), 3_000)
  })
}

async function rawHttp(path, headers = {}) {
  return new Promise((resolveRequest, rejectRequest) => {
    const request = http.request({ hostname: '127.0.0.1', port, method: 'GET', path, headers }, (response) => {
      const chunks = []
      response.on('data', (chunk) => {
        if (chunks.reduce((sum, entry) => sum + entry.length, 0) < 64 * 1024) chunks.push(chunk)
      })
      response.on('end', () => resolveRequest({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }))
    })
    request.once('error', rejectRequest)
    request.end()
  })
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${origin}/api/health`)
      if (response.ok) return
    } catch {}
    await sleep(100)
  }
  throw new Error(`Servidor não iniciou.\n${serverOutput}`)
}

async function startServer() {
  serverOutput = ''
  serverProcess = spawn(process.execPath, ['./server/lan-server.mjs', '--production'], {
    cwd: new URL('..', import.meta.url),
    env: {
      ...process.env,
      APP_MODE: 'lan',
      NODE_ENV: 'test',
      LAN_HOST: '127.0.0.1',
      LAN_PORT: String(port),
      LAN_DATA_FILE: dataFile,
      ALLOWED_ORIGINS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  serverProcess.stdout.on('data', (chunk) => { serverOutput += String(chunk) })
  serverProcess.stderr.on('data', (chunk) => { serverOutput += String(chunk) })
  await waitForServer()
}

async function stopServer() {
  const connectedClients = clients
  clients = []
  if (!serverProcess || serverProcess.exitCode != null) {
    for (const client of connectedClients) client.close()
    return
  }
  const exited = new Promise((resolve) => serverProcess.once('exit', (code, signal) => resolve({ code, signal })))
  serverProcess.kill('SIGTERM')
  const outcome = await Promise.race([
    exited,
    sleep(4_000).then(() => { throw new Error(`Servidor não encerrou.\n${serverOutput}`) }),
  ])
  assert(outcome.code === 0 && outcome.signal === null, `Servidor encerrou de forma anormal: ${JSON.stringify(outcome)}.\n${serverOutput}`)
  for (const client of connectedClients) client.close()
  serverProcess = null
}

function baseProjection() {
  return {
    campaign: { id: 'campaign-security', title: 'Mesa Segurança', gameMasterUserId: 'private-master-id' },
    session: { isActive: true, startedAt: Date.now(), endedAt: null, activeSceneId: 'scene-a', activeCombatId: 'combat-a' },
    scene: { id: 'scene-a', name: 'Arquivo', objective: 'Investigar', enemyIds: ['enemy-secret'], hooks: ['private-hook'] },
    combat: {
      id: 'combat-a', sceneId: 'scene-a', round: 1, currentTurnIndex: 0, isActive: true,
      participants: [
        { id: 'char-a', characterId: 'char-a', name: 'Agente A', initiative: 18, currentHp: 12, maxHp: 20, currentMp: 4, maxMp: 8, isPlayer: true, isDefeated: false, activeConditions: [] },
        { id: 'enemy-a', characterId: 'enemy-a', name: 'Ameaça', initiative: 12, currentHp: 99, maxHp: 99, isPlayer: false, isDefeated: false, activeConditions: [{ id: 'secret-condition' }] },
      ],
    },
    characters: [
      {
        id: 'char-a', name: 'Agente A', equipment: [], powers: [], ordem: { attributes: {}, resources: {}, abilities: [] },
        secrets: { gm: 'não pode sair do servidor' }, history: [{ detail: 'privado' }], ownerUserId: 'private-user',
        sourceAttachment: { dataUrl: 'data:text/plain;base64,c2VncmVkbw==' },
      },
      {
        id: 'char-b', name: 'Agente B', equipment: [], powers: [],
        dnd: {
          level: 3, class: 'Rogue', race: 'Human', background: 'Investigator',
          abilityScores: { STR: 10, DEX: 16, CON: 12, INT: 14, WIS: 13, CHA: 8 },
          proficiencyBonus: 2, armorClass: 14, maxHp: 21, startingEquipment: ['Lanterna'],
        },
      },
    ],
    audio: { currentTrackUrl: null, volume: 0.5, isPlaying: false, isMuted: false },
    mapState: {
      viewport: { zoom: 1, offsetX: 0, offsetY: 0 }, fogEnabled: true, showGrid: true,
      canvasSize: { width: 1_000, height: 700 },
      revealedAreas: [{ id: 'visible-area', x: 10, y: 10, radius: 20 }],
      tokens: [
        { id: 'own-token', characterId: 'char-a', name: 'Agente A', x: 200, y: 200 },
        { id: 'visible-token', characterId: 'char-b', name: 'Aliado', x: 10, y: 10 },
        { id: 'hidden-token', characterId: 'enemy-a', name: 'Ameaça oculta', x: 500, y: 500 },
      ],
    },
    updatedAt: Date.now(),
  }
}

async function createHost(client, campaignId, projection = baseProjection()) {
  client.send({ type: 'host:create', campaignId, campaignTitle: `Mesa ${campaignId}`, projection })
  return client.next((message) => message.type === 'host:ready')
}

let persistReady
let persistPlayerToken

try {
  // Deterministically simulate a static-file pipeline failure after headers
  // were committed. The boundary must destroy the response, never writeHead.
  let boundaryDestroyed = false
  let boundaryWriteHeadCalled = false
  const boundaryResult = respondToHttpFailure({
    writableEnded: false,
    destroyed: false,
    headersSent: true,
    destroy() { boundaryDestroyed = true },
    writeHead() { boundaryWriteHeadCalled = true; throw new Error('ERR_HTTP_HEADERS_SENT') },
  }, new Error('simulated stream race'), { log: () => {} })
  assert(boundaryResult === 'destroyed' && boundaryDestroyed && !boundaryWriteHeadCalled, 'Boundary HTTP tentou reenviar headers após falha de pipeline.')

  let disconnectLogged = false
  const disconnectedError = Object.assign(new Error('Premature close'), { code: 'ERR_STREAM_PREMATURE_CLOSE' })
  const disconnectResult = respondToHttpFailure({
    writableEnded: false,
    destroyed: true,
  }, disconnectedError, { log: () => { disconnectLogged = true } })
  assert(disconnectResult === 'closed' && !disconnectLogged, 'Cancelamento normal do cliente foi registrado como erro interno.')

  // The canonical online frontend works without duplicating PUBLIC_APP_URL in
  // ALLOWED_ORIGINS; unrelated and wildcard origins remain denied.
  const priorPublicUrl = process.env.PUBLIC_APP_URL
  const priorAllowedOrigins = process.env.ALLOWED_ORIGINS
  process.env.PUBLIC_APP_URL = 'https://rpg.example.test'
  process.env.ALLOWED_ORIGINS = '*'
  assert(validateOrigin('https://rpg.example.test', 'internal:4173', 'online'), 'PUBLIC_APP_URL não foi aceita como Origin online canônica.')
  assert(!validateOrigin('https://evil.example.test', 'internal:4173', 'online'), 'Wildcard liberou Origin online não confiável.')
  if (priorPublicUrl === undefined) delete process.env.PUBLIC_APP_URL
  else process.env.PUBLIC_APP_URL = priorPublicUrl
  if (priorAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS
  else process.env.ALLOWED_ORIGINS = priorAllowedOrigins

  await startServer()

  // Real browser Origins are checked against the actual Host before upgrade.
  const capacitor = await connect('https://localhost')
  capacitor.close()
  const capacitorIos = await connect('capacitor://localhost')
  capacitorIos.close()
  await expectUpgradeRejected(`http://127.0.0.1:${port + 1}`, 403)
  await expectUpgradeRejected('http://evil.local', 403)

  // Malformed paths, directories and encoded traversal must not crash or leak.
  const malformedPath = await rawHttp('/%')
  assert(malformedPath.status === 400, `/% retornou ${malformedPath.status}.`)
  const malformedHost = await rawHttp('/api/health', { Host: 'bad host' })
  assert(malformedHost.status === 400, `Host inválido retornou ${malformedHost.status}.`)
  const commaHost = await rawHttp('/api/health', { Host: 'evil.example,good.example' })
  assert(commaHost.status === 400, `Host com lista retornou ${commaHost.status}.`)
  const directoryPath = await rawHttp('/assets')
  assert(directoryPath.status === 404, `/assets retornou ${directoryPath.status}.`)
  const traversal = await rawHttp('/..%2fpackage.json')
  assert(traversal.status === 403 && !traversal.body.includes('"scripts"'), 'Traversal expôs arquivo fora de dist.')
  assert((await fetch(`${origin}/api/health`)).ok, 'Servidor caiu após requests adversariais.')

  const masterA = await connect()
  const readyA = await createHost(masterA, 'session-a')

  // A socket may have exactly one session binding. Reusing a pending player
  // socket as host elsewhere must remove it from the first session audience.
  const switchingSocket = await connect()
  switchingSocket.send({ type: 'player:join', code: readyA.code, playerName: 'Troca de sessão' })
  await switchingSocket.next((message) => message.type === 'player:status')
  await createHost(switchingSocket, 'session-b', null)
  masterA.send({ type: 'event:send', actionId: 'cross-session-secret', event: { kind: 'message', payload: { text: 'A-only' }, audience: { kind: 'master' } } })
  await masterA.next((message) => message.type === 'event:ack' && message.actionId === 'cross-session-secret')
  await sleep(120)
  assert(!switchingSocket.queue.some((message) => message.type === 'event:new' && message.event?.actionId === 'cross-session-secret'), 'Socket reaproveitado recebeu segredo de outra sessão.')

  const playerA = await connect()
  playerA.send({ type: 'player:join', code: readyA.code, playerName: 'Jogador A' })
  const pendingA = await playerA.next((message) => message.type === 'player:status')
  const participantA = (await masterA.next((message) => message.type === 'participant:list' && message.participants.some((entry) => entry.playerName === 'Jogador A')))
    .participants.find((entry) => entry.playerName === 'Jogador A')
  masterA.send({ type: 'participant:approve', participantId: participantA.id, approved: true, characterId: 'char-a' })
  await playerA.next((message) => message.type === 'player:status' && message.participant.status === 'approved')
  const initialResume = await playerA.next((message) => message.type === 'session:resume')
  const ownCharacter = initialResume.projection.characters[0]
  assert(ownCharacter.id === 'char-a' && !('secrets' in ownCharacter) && !('history' in ownCharacter) && !('ownerUserId' in ownCharacter) && !('sourceAttachment' in ownCharacter), 'Campos privados da ficha vazaram.')
  const enemyCombat = initialResume.projection.combat.participants.find((entry) => entry.id === 'enemy-a')
  assert(enemyCombat && !('currentHp' in enemyCombat) && !('maxHp' in enemyCombat) && !('activeConditions' in enemyCombat), 'Estado privado do inimigo vazou.')
  assert(initialResume.projection.mapState.tokens.some((entry) => entry.id === 'own-token'), 'Token próprio sumiu sob fog.')
  assert(initialResume.projection.mapState.tokens.some((entry) => entry.id === 'visible-token'), 'Token em área revelada sumiu.')
  assert(!initialResume.projection.mapState.tokens.some((entry) => entry.id === 'hidden-token'), 'Token oculto vazou sob fog.')
  assert(initialResume.projection.mapState.canvasSize.width === 1_000 && initialResume.projection.mapState.canvasSize.height === 700, 'canvasSize válido não foi preservado.')

  const playerB = await connect()
  playerB.send({ type: 'player:join', code: readyA.code, playerName: 'Jogador B' })
  const pendingB = await playerB.next((message) => message.type === 'player:status')
  const participantB = (await masterA.next((message) => message.type === 'participant:list' && message.participants.some((entry) => entry.playerName === 'Jogador B')))
    .participants.find((entry) => entry.playerName === 'Jogador B')
  masterA.send({ type: 'participant:approve', participantId: participantB.id, approved: true, characterId: 'char-b' })
  await playerB.next((message) => message.type === 'player:status' && message.participant.status === 'approved')
  await playerB.next((message) => message.type === 'session:resume')

  masterA.send({ type: 'stage:present', stage: { id: 'stage-public', kind: 'scene', title: 'Público', body: 'Todos', transition: 'fade', audience: { kind: 'all' } } })
  await playerA.next((message) => message.type === 'stage:update' && message.stage.id === 'stage-public')
  await playerB.next((message) => message.type === 'stage:update' && message.stage.id === 'stage-public')
  masterA.send({ type: 'stage:present', stage: { id: 'stage-private-a', kind: 'message', title: 'Privado', body: 'Somente A', transition: 'reveal', audience: { kind: 'participants', participantIds: [participantA.id] } } })
  await playerA.next((message) => message.type === 'stage:update' && message.stage.id === 'stage-private-a')
  masterA.send({ type: 'stage:present', stage: { id: 'stage-master', kind: 'message', title: 'Mestre', body: 'Só mestre', transition: 'fade', audience: { kind: 'master' } } })

  // Reconnect while the old socket is still open: the old close cannot mark the
  // replacement offline, and resume selects the last relevant private stage.
  const replacementA = await connect()
  replacementA.send({ type: 'player:join', code: readyA.code, playerName: 'Jogador A', reconnectToken: pendingA.participant.reconnectToken })
  await replacementA.next((message) => message.type === 'player:status' && message.participant.status === 'approved')
  const replacementResume = await replacementA.next((message) => message.type === 'session:resume')
  assert(replacementResume.stage?.id === 'stage-private-a', 'Resume não recuperou o último palco relevante.')
  await playerA.waitForClose()
  const connectedRoster = await masterA.next((message) => message.type === 'participant:list' && message.participants.some((entry) => entry.id === participantA.id && entry.connected === true))
  assert(connectedRoster, 'Close do socket antigo marcou a conexão nova offline.')
  const replacementB = await connect()
  replacementB.send({ type: 'player:join', code: readyA.code, playerName: 'Jogador B', reconnectToken: pendingB.participant.reconnectToken })
  await replacementB.next((message) => message.type === 'player:status' && message.participant.status === 'approved')
  const replacementResumeB = await replacementB.next((message) => message.type === 'session:resume')
  assert(replacementResumeB.stage?.id === 'stage-public', 'Resume de não-destinatário não recuperou o último palco público relevante.')
  assert(replacementResumeB.projection.characters[0]?.dnd?.abilityScores?.DEX === 16, 'Bloco dnd válido não foi preservado pela allowlist.')

  // Malformed schemas and prototype-pollution keys fail closed without killing
  // the connection or process.
  masterA.send({ type: 'stage:present', stage: { kind: { replace: 'boom' }, title: 'x', body: '', audience: { kind: 'all' } } })
  await masterA.next((message) => message.type === 'error' && message.code === 'INVALID_MESSAGE')
  masterA.sendRaw('{"type":"session:state","projection":{"__proto__":{"polluted":true}}}')
  await masterA.next((message) => message.type === 'error' && message.code === 'INVALID_MESSAGE')
  masterA.send({ type: 'session:state', projection: { unexpected: true } })
  await masterA.next((message) => message.type === 'error' && message.code === 'INVALID_MESSAGE')
  masterA.send({ type: 'session:state', projection: { ...baseProjection(), campaign: { id: 'campaign-security', title: { crash: true } } } })
  await masterA.next((message) => message.type === 'error' && message.code === 'INVALID_MESSAGE')
  masterA.send({ type: 'session:state', projection: { ...baseProjection(), mapState: { ...baseProjection().mapState, canvasSize: { width: 0, height: 700 } } } })
  await masterA.next((message) => message.type === 'error' && message.code === 'INVALID_MESSAGE')
  const invalidDndProjection = baseProjection()
  invalidDndProjection.characters[1].dnd.privateNotes = 'não permitido'
  masterA.send({ type: 'session:state', projection: invalidDndProjection })
  await masterA.next((message) => message.type === 'error' && message.code === 'INVALID_MESSAGE')
  masterA.send({ type: 'event:send', actionId: 'invalid-event-schema', event: { kind: 'system', payload: { command: 'arbitrary' }, audience: { kind: 'master' } } })
  await masterA.next((message) => message.type === 'error' && message.code === 'INVALID_MESSAGE')
  assert((await fetch(`${origin}/api/health`)).ok, 'Servidor caiu após mensagens inválidas.')

  // Authorization precedes actionId reservation.
  replacementA.send({ type: 'event:send', actionId: 'authorization-before-dedup', event: { kind: 'reward', payload: { xp: 999 }, audience: { kind: 'all' } } })
  await replacementA.next((message) => message.type === 'error' && message.code === 'FORBIDDEN')
  masterA.send({ type: 'event:send', actionId: 'authorization-before-dedup', event: { kind: 'reward', payload: { xp: 10 }, audience: { kind: 'all' } } })
  const legitimateAck = await masterA.next((message) => message.type === 'event:ack' && message.actionId === 'authorization-before-dedup')
  assert(legitimateAck.duplicate === false, 'Pedido não autorizado envenenou actionId.')

  // A resumed master is singleton; only it may continue the session.
  const replacementMaster = await connect()
  replacementMaster.send({ type: 'host:create', campaignId: 'session-a', campaignTitle: 'Mesa A', projection: baseProjection(), resumeToken: readyA.masterToken })
  await replacementMaster.next((message) => message.type === 'host:ready' && message.resumed === true)
  await replacementMaster.next((message) => message.type === 'session:resume')
  await masterA.waitForClose()

  replacementMaster.send({ type: 'session:end' })
  await replacementA.next((message) => message.type === 'session:ended')
  replacementMaster.send({ type: 'session:state', projection: baseProjection() })
  await replacementMaster.next((message) => message.type === 'error' && message.code === 'SESSION_ENDED')
  replacementA.send({ type: 'event:send', actionId: 'after-end', event: { kind: 'dice', payload: { total: 1 }, audience: { kind: 'all' } } })
  await replacementA.next((message) => message.type === 'error' && message.code === 'SESSION_ENDED')

  // Create a distinct active session for atomic persistence + restart recovery.
  const persistMaster = await connect()
  persistReady = await createHost(persistMaster, 'persist-session')
  await sleep(300)
  const persistPlayer = await connect()
  persistPlayer.send({ type: 'player:join', code: persistReady.code, playerName: 'Persistente' })
  const persistPending = await persistPlayer.next((message) => message.type === 'player:status')
  persistPlayerToken = persistPending.participant.reconnectToken
  const persistParticipant = (await persistMaster.next((message) => message.type === 'participant:list' && message.participants.some((entry) => entry.playerName === 'Persistente')))
    .participants.find((entry) => entry.playerName === 'Persistente')
  persistMaster.send({ type: 'participant:approve', participantId: persistParticipant.id, approved: true, characterId: 'char-a' })
  await persistPlayer.next((message) => message.type === 'session:resume')
  await sleep(300)
  persistMaster.send({ type: 'stage:present', stage: { id: 'persist-stage', kind: 'message', title: 'Persistido', body: 'Volta no resume', transition: 'fade', audience: { kind: 'all' } } })
  await persistPlayer.next((message) => message.type === 'stage:update' && message.stage.id === 'persist-stage')
  await sleep(300)
  persistPlayer.send({ type: 'event:send', actionId: 'persisted-action', event: { kind: 'dice', payload: { total: 7 }, audience: { kind: 'all' } } })
  await persistPlayer.next((message) => message.type === 'event:ack' && message.actionId === 'persisted-action')
  await sleep(300)
  persistMaster.send({ type: 'session:state', projection: { ...baseProjection(), updatedAt: Date.now() } })
  await sleep(350)

  await stopServer()
  const persisted = JSON.parse(await readFile(dataFile, 'utf8'))
  const persistedSession = persisted.find((entry) => entry.code === persistReady.code)
  assert(persistedSession?.stageHistory?.some((entry) => entry.id === 'persist-stage'), 'Histórico de palco não foi persistido.')
  assert(Object.hasOwn(persistedSession, 'masterUserId'), 'masterUserId desapareceu na serialização.')
  const dataMode = (await stat(dataFile)).mode & 0o777
  assert(dataMode === 0o600, `Arquivo LAN está em modo ${dataMode.toString(8)}, esperado 600.`)
  assert((await readdir(dataDirectory)).every((entry) => !entry.endsWith('.tmp')), 'Persistência deixou arquivo temporário órfão.')
  assert(JSON.parse(await readFile(`${dataFile}.bak`, 'utf8')).some((entry) => entry.code === persistReady.code), 'Backup atômico não contém a sessão ativa.')

  // Corrupt main file: loader must recover from the valid backup and the next
  // atomic write must not overwrite that backup with corrupt bytes.
  await writeFile(dataFile, '{corrompido', 'utf8')
  await startServer()
  const resumedMaster = await connect()
  resumedMaster.send({ type: 'host:create', campaignId: 'persist-session', campaignTitle: 'Persistência', projection: baseProjection(), resumeToken: persistReady.masterToken })
  await resumedMaster.next((message) => message.type === 'host:ready' && message.resumed === true)
  const masterResume = await resumedMaster.next((message) => message.type === 'session:resume')
  assert(masterResume.stage?.id === 'persist-stage', 'Backup não recuperou o palco persistido.')
  const resumedPlayer = await connect()
  resumedPlayer.send({ type: 'player:join', code: persistReady.code, playerName: 'Persistente', reconnectToken: persistPlayerToken })
  const playerResume = await resumedPlayer.next((message) => message.type === 'session:resume')
  assert(playerResume.stage?.id === 'persist-stage', 'Jogador não retomou palco após recovery.')
  resumedPlayer.send({ type: 'event:send', actionId: 'persisted-action', event: { kind: 'dice', payload: { total: 7 }, audience: { kind: 'all' } } })
  const duplicateAfterRestart = await resumedPlayer.next((message) => message.type === 'event:ack' && message.actionId === 'persisted-action')
  assert(duplicateAfterRestart.duplicate === true, 'Deduplicação não sobreviveu ao restart/backup.')
  assert((await fetch(`${origin}/api/health`)).ok, 'Servidor indisponível após recovery.')

  console.log('LAN security smoke: Origin/Host, socket binding, schemas, privacidade/fog, terminalidade, traversal/crash e persistência/restart passaram.')
} finally {
  await stopServer().catch(() => {})
  await rm(dataDirectory, { recursive: true, force: true })
}
