/**
 * Playtest E2E — simulação real de 1 Mestre + 3 jogadores.
 *
 * O harness só marca uma capacidade após receber e validar as mensagens dos
 * clientes envolvidos. Persistência fica isolada por LAN_DATA_FILE temporário.
 *
 * Uso: node server/playtest-e2e.mjs
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'

const port = 47_100 + (process.pid % 1_000)
const origin = `http://127.0.0.1:${port}`
const dataDirectory = await mkdtemp(join(tmpdir(), 'rpg-playtest-'))
const dataFile = join(dataDirectory, 'sessions.json')
let serverOutput = ''

function delay(ms) {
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

  next(predicate, timeoutMs = 5_000) {
    const index = this.queue.findIndex(predicate)
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0])
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, timer: null }
      waiter.timer = setTimeout(() => {
        const waiterIndex = this.waiters.indexOf(waiter)
        if (waiterIndex >= 0) this.waiters.splice(waiterIndex, 1)
        reject(new Error(`Timeout esperando mensagem; fila=${JSON.stringify(this.queue.map((entry) => `${entry.type}:${entry.code || entry.actionId || ''}`))}`))
      }, timeoutMs)
      this.waiters.push(waiter)
    })
  }

  async waitForClose(timeoutMs = 5_000) {
    if (this.closed) return
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout esperando fechamento do WebSocket.')), timeoutMs)
      this.socket.once('close', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  close() {
    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) this.socket.close()
  }
}

async function connect() {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: origin } })
  await new Promise((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  return new JsonClient(socket)
}

let assertionCount = 0
function assert(condition, message) {
  assertionCount += 1
  if (!condition) throw new Error(`❌ ${message}`)
}

let stepCount = 0
function step(description) {
  stepCount += 1
  console.log(`  ${String(stepCount).padStart(2, '0')}. ${description}`)
}

function ok(description) {
  console.log(`     ✅ ${description}`)
}

async function waitForServer() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${origin}/api/health`)
      if (response.ok) return
    } catch {}
    await delay(100)
  }
  throw new Error(`Servidor LAN não iniciou.\n${serverOutput}`)
}

function messageCount(client, predicate) {
  return client.queue.filter(predicate).length
}

function assertMapProjection(message, ownTokenId, hiddenTokenIds) {
  const mapState = message.projection?.mapState
  assert(mapState?.canvasSize?.width === 1_200 && mapState.canvasSize.height === 800, 'canvasSize do mapa não chegou corretamente.')
  const tokenIds = new Set((mapState?.tokens || []).map((token) => token.id))
  assert(tokenIds.has(ownTokenId), `Token próprio ${ownTokenId} não chegou sob fog.`)
  assert(tokenIds.has('token-visible'), 'Token dentro da área revelada não chegou.')
  assert(hiddenTokenIds.every((tokenId) => !tokenIds.has(tokenId)), `Token oculto vazou: ${[...tokenIds].join(', ')}.`)
}

function assertCombatProjection(message, ownCharacterId, expectedHp) {
  const participants = message.projection?.combat?.participants
  assert(Array.isArray(participants) && participants.length === 4, 'Projeção de combate não contém os quatro participantes.')
  const own = participants.find((participant) => participant.characterId === ownCharacterId)
  assert(own?.currentHp === expectedHp, `PV próprio de ${ownCharacterId} não chegou.`)
  assert(Array.isArray(own?.activeConditions) && own.activeConditions.length === 1, `Condições próprias de ${ownCharacterId} não chegaram.`)
  const others = participants.filter((participant) => participant.characterId !== ownCharacterId)
  assert(others.every((participant) =>
    !Object.hasOwn(participant, 'currentHp') &&
    !Object.hasOwn(participant, 'maxHp') &&
    !Object.hasOwn(participant, 'currentMp') &&
    !Object.hasOwn(participant, 'maxMp') &&
    !Object.hasOwn(participant, 'activeConditions')),
  `PV/condições de outro participante vazaram para ${ownCharacterId}.`)
}

const server = spawn(process.execPath, ['./server/lan-server.mjs', '--production'], {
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
server.stdout.on('data', (chunk) => { serverOutput += String(chunk) })
server.stderr.on('data', (chunk) => { serverOutput += String(chunk) })

const clients = []

try {
  await waitForServer()
  console.log('\n🧪 PLAYTEST V1 PRESENCIAL — 1 MESTRE + 3 JOGADORES\n')

  step('Mestre conecta e verifica o servidor')
  const master = await connect(); clients.push(master)
  const health = await fetch(`${origin}/api/health`).then((response) => response.json())
  assert(health.ok === true, 'Health endpoint falhou.')
  ok('Mestre conectado e servidor saudável')

  step('Mestre cria a sessão da campanha')
  const projection = {
    campaign: { id: 'camp-demo', title: 'O Caso de Santa Aurora', rulesetId: 'ordem-compatible' },
    session: { isActive: true, startedAt: Date.now(), endedAt: null, activeSceneId: 'scene-investigation', activeCombatId: null },
    scene: { id: 'scene-investigation', name: 'Arquivo Municipal', objective: 'Descobrir a localização da Estação Aurora' },
    combat: null,
    characters: [
      { id: 'char-lia', name: 'Lia Azevedo', type: 'PLAYER', ordem: { resources: { health: { current: 18, max: 18 }, effort: { current: 12, max: 12 }, sanity: { current: 20, max: 20 } } } },
      { id: 'char-caio', name: 'Caio Rocha', type: 'PLAYER', ordem: { resources: { health: { current: 24, max: 24 }, effort: { current: 10, max: 10 }, sanity: { current: 18, max: 18 } } } },
      { id: 'char-taina', name: 'Tainá Vargas', type: 'PLAYER', ordem: { resources: { health: { current: 14, max: 14 }, effort: { current: 14, max: 14 }, sanity: { current: 22, max: 22 } } } },
    ],
    audio: { currentTrackUrl: null, volume: 0.5, isPlaying: false, isMuted: false },
    updatedAt: Date.now(),
  }
  master.send({ type: 'host:create', campaignId: 'camp-demo', campaignTitle: 'O Caso de Santa Aurora', projection })
  const ready = await master.next((message) => message.type === 'host:ready')
  assert(/^[A-Z2-9]{8}$/.test(ready.code), `Código inválido: ${ready.code}.`)
  assert(ready.resumed === false, 'A sessão deveria ser nova.')
  await master.next((message) => message.type === 'session:resume' && message.code === ready.code)
  ok(`Sessão criada com código ${ready.code}`)

  step('URL e QR de entrada são gerados')
  const joinUrl = `${origin}/join/${ready.code}`
  const qrResponse = await fetch(`${origin}/api/qr?text=${encodeURIComponent(joinUrl)}`)
  assert(qrResponse.status === 200, `QR endpoint retornou ${qrResponse.status}.`)
  assert(qrResponse.headers.get('content-type') === 'image/png', 'QR não retornou PNG.')
  ok('Código, URL e QR válidos')

  step('Três jogadores solicitam entrada')
  let p1 = await connect(); clients.push(p1)
  p1.send({ type: 'player:join', code: ready.code, playerName: 'Jogador Lia' })
  const s1 = await p1.next((message) => message.type === 'player:status')
  let p2 = await connect(); clients.push(p2)
  p2.send({ type: 'player:join', code: ready.code, playerName: 'Jogador Caio' })
  const s2 = await p2.next((message) => message.type === 'player:status')
  const p3 = await connect(); clients.push(p3)
  p3.send({ type: 'player:join', code: ready.code, playerName: 'Jogadora Tainá' })
  const s3 = await p3.next((message) => message.type === 'player:status')
  assert([s1, s2, s3].every((status) => status.participant.status === 'pending'), 'Nem todos os jogadores ficaram pendentes.')
  assert(new Set([s1.participant.reconnectToken, s2.participant.reconnectToken, s3.participant.reconnectToken]).size === 3, 'Reconnect tokens não são únicos.')
  ok('Três solicitações pendentes recebidas')

  step('Mestre vê e aprova os três jogadores')
  const participantList = await master.next((message) => message.type === 'participant:list' && message.participants.length === 3)
  const p1data = participantList.participants.find((participant) => participant.playerName === 'Jogador Lia')
  const p2data = participantList.participants.find((participant) => participant.playerName === 'Jogador Caio')
  const p3data = participantList.participants.find((participant) => participant.playerName === 'Jogadora Tainá')
  assert(p1data && p2data && p3data, 'Mestre não recebeu os três pedidos esperados.')
  master.send({ type: 'participant:approve', participantId: p1data.id, approved: true, characterId: 'char-lia' })
  master.send({ type: 'participant:approve', participantId: p2data.id, approved: true, characterId: 'char-caio' })
  master.send({ type: 'participant:approve', participantId: p3data.id, approved: true, characterId: 'char-taina' })
  await Promise.all([
    p1.next((message) => message.type === 'player:status' && message.participant.status === 'approved'),
    p2.next((message) => message.type === 'player:status' && message.participant.status === 'approved'),
    p3.next((message) => message.type === 'player:status' && message.participant.status === 'approved'),
  ])
  ok('Três jogadores aprovados')

  step('Cada jogador recebe somente o personagem correto')
  const [initialResume1, initialResume2, initialResume3] = await Promise.all([
    p1.next((message) => message.type === 'session:resume'),
    p2.next((message) => message.type === 'session:resume'),
    p3.next((message) => message.type === 'session:resume'),
  ])
  const expectedCharacters = [
    [initialResume1, 'char-lia', 18],
    [initialResume2, 'char-caio', 24],
    [initialResume3, 'char-taina', 14],
  ]
  for (const [resume, characterId, hp] of expectedCharacters) {
    assert(resume.projection.characters.length === 1, `${characterId} recebeu mais de um personagem.`)
    assert(resume.projection.characters[0].id === characterId, `${characterId} recebeu personagem incorreto.`)
    assert(resume.projection.characters[0].ordem.resources.health.current === hp, `PV inicial de ${characterId} incorreto.`)
  }
  ok('Personagens e recursos isolados corretamente')

  step('Cena pública chega aos três jogadores')
  master.send({
    type: 'stage:present',
    stage: { id: 'stage-scene-1', kind: 'scene', title: 'Arquivo Municipal', body: 'Fotografias queimadas e relatórios de uma estação inexistente.', transition: 'fade', audience: { kind: 'all' } },
  })
  const publicSceneMessages = await Promise.all([p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'stage:update' && message.stage.id === 'stage-scene-1')))
  assert(publicSceneMessages.every((message) => message.stage.kind === 'scene'), 'Cena pública chegou com payload incorreto.')
  ok('Cena pública recebida pelos três')

  step('NPC revelado chega aos três jogadores')
  master.send({
    type: 'stage:present',
    stage: { id: 'stage-npc-1', kind: 'npc_reveal', title: 'Dra. Ester Vale', body: 'Arquivista municipal — precisa, exausta e preocupada.', transition: 'reveal', audience: { kind: 'all' } },
  })
  const npcMessages = await Promise.all([p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'stage:update' && message.stage.id === 'stage-npc-1')))
  assert(npcMessages.every((message) => message.stage.title === 'Dra. Ester Vale'), 'Revelação do NPC chegou incorreta.')
  ok('NPC revelado para os três')

  step('Segredo chega somente ao jogador Caio')
  const secretText = 'O rádio captou um sinal reservado no subsolo.'
  master.send({
    type: 'stage:present',
    stage: { id: 'stage-secret-caio', kind: 'message', title: 'Informação reservada', body: secretText, transition: 'reveal', audience: { kind: 'participants', participantIds: [p2data.id] } },
  })
  const privateStage = await p2.next((message) => message.type === 'stage:update' && message.stage.id === 'stage-secret-caio')
  assert(privateStage.stage.body === secretText, 'Caio recebeu segredo incorreto.')
  await delay(150)
  assert(messageCount(p1, (message) => message.type === 'stage:update' && message.stage?.id === 'stage-secret-caio') === 0, 'Segredo vazou para Lia.')
  assert(messageCount(p3, (message) => message.type === 'stage:update' && message.stage?.id === 'stage-secret-caio') === 0, 'Segredo vazou para Tainá.')
  ok('Segredo isolado no backend')

  step('Lia desconecta enquanto o Mestre muda a cena pública')
  p1.close()
  await p1.waitForClose()
  await master.next((message) => message.type === 'participant:list' &&
    message.participants.some((participant) => participant.id === p1data.id && participant.connected === false))
  master.send({
    type: 'stage:present',
    stage: { id: 'stage-during-reconnect', kind: 'scene', title: 'Entrada da Estação', body: 'A porta se abre enquanto Lia está reconectando.', transition: 'fade', audience: { kind: 'all' } },
  })
  await Promise.all([p2, p3].map((client) =>
    client.next((message) => message.type === 'stage:update' && message.stage.id === 'stage-during-reconnect')))
  ok('Cena mudou com Lia offline')

  step('Lia reconecta no mesmo participante e retoma a cena correta')
  p1 = await connect(); clients.push(p1)
  p1.send({ type: 'player:join', code: ready.code, playerName: 'Jogador Lia', reconnectToken: s1.participant.reconnectToken })
  const reconnectedStatus1 = await p1.next((message) => message.type === 'player:status' && message.participant.status === 'approved')
  const reconnectResume1 = await p1.next((message) => message.type === 'session:resume')
  assert(reconnectedStatus1.participant.id === p1data.id, 'Reconexão duplicou o participante de Lia.')
  assert(reconnectResume1.projection.characters.length === 1 && reconnectResume1.projection.characters[0].id === 'char-lia', 'Lia retomou o personagem incorreto.')
  assert(reconnectResume1.stage?.id === 'stage-during-reconnect', 'Lia não retomou o último palco público relevante.')
  assert(!JSON.stringify(reconnectResume1).includes(secretText), 'Resume de Lia contém segredo destinado a Caio.')
  ok('Reconexão recuperou personagem e palco sem segredo alheio')

  step('Mapa, canvas e fog chegam corretamente aos três jogadores')
  master.send({
    type: 'stage:present',
    stage: { id: 'stage-map-1', kind: 'map', title: 'Subsolo da Estação Aurora', body: 'Um corredor circular ao redor de uma antena.', transition: 'zoom', audience: { kind: 'all' } },
  })
  await Promise.all([p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'stage:update' && message.stage.id === 'stage-map-1')))
  const mapProjection = {
    ...projection,
    mapState: {
      viewport: { zoom: 1, offsetX: 0, offsetY: 0 },
      canvasSize: { width: 1_200, height: 800 },
      tokens: [
        { id: 'token-lia', characterId: 'char-lia', name: 'Lia', x: 900, y: 700 },
        { id: 'token-caio', characterId: 'char-caio', name: 'Caio', x: 800, y: 700 },
        { id: 'token-taina', characterId: 'char-taina', name: 'Tainá', x: 700, y: 700 },
        { id: 'token-visible', characterId: 'npc-visible', name: 'Aliado revelado', x: 100, y: 100 },
        { id: 'token-eco', characterId: 'npc-eco', name: 'Eco oculto', x: 500, y: 500 },
      ],
      showGrid: true,
      fogEnabled: true,
      revealedAreas: [{ id: 'area-visible', x: 100, y: 100, radius: 40 }],
    },
    updatedAt: Date.now(),
  }
  master.send({ type: 'session:state', projection: mapProjection })
  const [mapState1, mapState2, mapState3] = await Promise.all([p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'session:state' && message.projection?.mapState?.canvasSize?.width === 1_200)))
  assertMapProjection(mapState1, 'token-lia', ['token-caio', 'token-taina', 'token-eco'])
  assertMapProjection(mapState2, 'token-caio', ['token-lia', 'token-taina', 'token-eco'])
  assertMapProjection(mapState3, 'token-taina', ['token-lia', 'token-caio', 'token-eco'])
  ok('Três projeções confirmam canvasSize e filtragem de tokens sob fog')

  step('Combate chega aos três sem HP ou condições de terceiros')
  const combatProjection = {
    ...mapProjection,
    session: { ...mapProjection.session, activeSceneId: 'scene-combat', activeCombatId: 'combat-1' },
    combat: {
      id: 'combat-1',
      sceneId: 'scene-combat',
      round: 1,
      currentTurnIndex: 0,
      isActive: true,
      participants: [
        { id: 'combat-lia', characterId: 'char-lia', name: 'Lia Azevedo', initiative: 18, currentHp: 18, maxHp: 18, currentMp: 12, maxMp: 12, isPlayer: true, isDefeated: false, activeConditions: [{ id: 'lia-focus', name: 'Focada' }] },
        { id: 'combat-caio', characterId: 'char-caio', name: 'Caio Rocha', initiative: 14, currentHp: 24, maxHp: 24, currentMp: 10, maxMp: 10, isPlayer: true, isDefeated: false, activeConditions: [{ id: 'caio-cover', name: 'Em cobertura' }] },
        { id: 'combat-taina', characterId: 'char-taina', name: 'Tainá Vargas', initiative: 16, currentHp: 14, maxHp: 14, currentMp: 14, maxMp: 14, isPlayer: true, isDefeated: false, activeConditions: [{ id: 'taina-alert', name: 'Alerta' }] },
        { id: 'combat-eco', characterId: 'npc-eco', name: 'Eco sem Origem', initiative: 20, currentHp: 99, maxHp: 99, currentMp: 30, maxMp: 30, isNPC: true, isDefeated: false, activeConditions: [{ id: 'eco-secret', name: 'Fraqueza secreta' }] },
      ],
    },
    updatedAt: Date.now(),
  }
  master.send({ type: 'session:state', projection: combatProjection })
  const combatStates = await Promise.all([p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'session:state' && message.projection?.combat?.id === 'combat-1')))
  assertCombatProjection(combatStates[0], 'char-lia', 18)
  assertCombatProjection(combatStates[1], 'char-caio', 24)
  assertCombatProjection(combatStates[2], 'char-taina', 14)
  ok('Cada jogador recebeu apenas o próprio estado sensível de combate')

  step('Rolagem pública chega ao Mestre e aos três jogadores')
  const publicDiceActionId = 'dice-lia-public-1'
  p1.send({
    type: 'event:send',
    actionId: publicDiceActionId,
    event: {
      kind: 'dice',
      payload: { expression: '3d20kh1', rolls: [15, 8, 12], kept: [15], total: 17, outcome: 'success', attributeId: 'intellect', context: 'Investigação nos arquivos' },
      audience: { kind: 'all' },
    },
  })
  const publicDiceMessages = await Promise.all([master, p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'event:new' && message.event?.actionId === publicDiceActionId)))
  const publicDiceAck = await p1.next((message) => message.type === 'event:ack' && message.actionId === publicDiceActionId)
  assert(publicDiceMessages.every((message) => message.event.payload.total === 17), 'Algum destinatário recebeu resultado público incorreto.')
  assert(publicDiceAck.duplicate === false, 'Primeira rolagem pública foi marcada como duplicada.')
  ok('Rolagem pública confirmada nos quatro destinatários')

  step('Rolagem privada chega somente ao Mestre')
  const privateDiceActionId = 'dice-taina-master-1'
  p3.send({
    type: 'event:send',
    actionId: privateDiceActionId,
    event: {
      kind: 'dice',
      payload: { expression: '2d20kh1', rolls: [5, 3], kept: [5], total: 5, outcome: 'failure', attributeId: 'presence', context: 'Percepção paranormal' },
      audience: { kind: 'master' },
    },
  })
  const privateDiceMaster = await master.next((message) => message.type === 'event:new' && message.event?.actionId === privateDiceActionId)
  const privateDiceAck = await p3.next((message) => message.type === 'event:ack' && message.actionId === privateDiceActionId)
  assert(privateDiceMaster.event.payload.total === 5, 'Mestre recebeu rolagem privada incorreta.')
  assert(privateDiceAck.duplicate === false, 'Primeira rolagem privada foi marcada como duplicada.')
  await delay(150)
  for (const [client, playerName] of [[p1, 'Lia'], [p2, 'Caio'], [p3, 'Tainá']]) {
    assert(messageCount(client, (message) => message.type === 'event:new' && message.event?.actionId === privateDiceActionId) === 0, `Rolagem privada vazou para ${playerName}.`)
  }
  ok('Rolagem privada isolada e ACK entregue ao remetente')

  step('Mestre encerra o combate para os três jogadores')
  const postCombatProjection = {
    ...mapProjection,
    session: { ...mapProjection.session, activeSceneId: 'scene-combat', activeCombatId: null },
    combat: null,
    updatedAt: Date.now(),
  }
  master.send({ type: 'session:state', projection: postCombatProjection })
  const endedCombatStates = await Promise.all([p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'session:state' && message.projection?.combat === null)))
  assert(endedCombatStates.every((message) => message.projection.session.activeCombatId === null), 'Fim de combate não chegou corretamente aos três.')
  master.send({
    type: 'stage:present',
    stage: { id: 'stage-aftermath', kind: 'scene', title: 'Após o confronto', body: 'A antena silencia e o Eco se dissipa.', transition: 'fade', audience: { kind: 'all' } },
  })
  const aftermathMessages = await Promise.all([p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'stage:update' && message.stage.id === 'stage-aftermath')))
  assert(aftermathMessages.length === 3, 'Palco narrativo não retornou para os três.')
  ok('Combate removido e palco narrativo restaurado')

  step('Recompensa é emitida uma única vez com actionId estável')
  const rewardActionId = 'reward-santa-aurora-final'
  const rewardMessage = {
    type: 'event:send',
    actionId: rewardActionId,
    event: {
      kind: 'reward',
      payload: { xp: 20, items: ['Fragmento de Cristal Ressonante'], description: 'Recompensa final da Estação Aurora' },
      audience: { kind: 'all' },
    },
  }
  master.send(rewardMessage)
  const rewardEvents = await Promise.all([master, p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'event:new' && message.event?.actionId === rewardActionId)))
  const rewardAck = await master.next((message) => message.type === 'event:ack' && message.actionId === rewardActionId)
  assert(rewardEvents.every((message) => message.event.kind === 'reward' && message.event.payload.xp === 20), 'Recompensa não chegou corretamente a todos.')
  assert(rewardAck.duplicate === false, 'Primeira recompensa foi marcada como duplicada.')

  master.send(rewardMessage)
  const duplicateRewardAck = await master.next((message) => message.type === 'event:ack' && message.actionId === rewardActionId && message.duplicate === true)
  assert(duplicateRewardAck.duplicate === true, 'Reenvio da recompensa não retornou ACK duplicate=true.')
  await delay(200)
  for (const [client, recipient] of [[master, 'Mestre'], [p1, 'Lia'], [p2, 'Caio'], [p3, 'Tainá']]) {
    assert(messageCount(client, (message) => message.type === 'event:new' && message.event?.actionId === rewardActionId) === 0, `Segundo evento de recompensa chegou a ${recipient}.`)
  }
  ok('Recompensa recebida por todos e reenvio deduplicado sem segundo evento')

  step('Caio reconecta e recebe exatamente uma recompensa no resume')
  p2.close()
  await p2.waitForClose()
  await master.next((message) => message.type === 'participant:list' &&
    message.participants.some((participant) => participant.id === p2data.id && participant.connected === false))
  p2 = await connect(); clients.push(p2)
  p2.send({ type: 'player:join', code: ready.code, playerName: 'Jogador Caio', reconnectToken: s2.participant.reconnectToken })
  const reconnectedStatus2 = await p2.next((message) => message.type === 'player:status' && message.participant.status === 'approved')
  const reconnectResume2 = await p2.next((message) => message.type === 'session:resume')
  const resumedRewards = reconnectResume2.events.filter((event) => event.kind === 'reward' && event.actionId === rewardActionId)
  assert(reconnectedStatus2.participant.id === p2data.id, 'Reconexão duplicou o participante de Caio.')
  assert(reconnectResume2.projection.characters.length === 1 && reconnectResume2.projection.characters[0].id === 'char-caio', 'Caio retomou personagem incorreto.')
  assert(resumedRewards.length === 1 && resumedRewards[0].payload.xp === 20, `Resume contém ${resumedRewards.length} recompensas finais.`)
  assert(!reconnectResume2.events.some((event) => event.actionId === privateDiceActionId), 'Resume de Caio vazou rolagem privada da Tainá.')
  ok('Resume de Caio preservou personagem, audiência e recompensa exatamente uma vez')

  step('Mestre encerra a sessão para os três jogadores')
  master.send({ type: 'session:end' })
  const endedMessages = await Promise.all([p1, p2, p3].map((client) =>
    client.next((message) => message.type === 'session:ended' && message.code === ready.code)))
  assert(endedMessages.length === 3, 'Nem todos receberam session:ended.')
  ok('Sessão encerrada nos três clientes ativos')

  step('Persistência contém uma única recompensa e um único actionId correspondente')
  await delay(300)
  const sessionsData = await readFile(dataFile, 'utf8')
  const parsedSessions = JSON.parse(sessionsData)
  const persistedSession = parsedSessions.find((session) => session.code === ready.code)
  assert(persistedSession, 'Sessão não foi encontrada no arquivo isolado.')
  assert(persistedSession.status === 'ended', `Sessão persistida com status ${persistedSession.status}.`)
  const persistedRewards = persistedSession.events.filter((event) => event.kind === 'reward')
  assert(persistedRewards.length === 1, `Persistência contém ${persistedRewards.length} recompensas.`)
  assert(persistedRewards[0].actionId === rewardActionId && persistedRewards[0].payload.xp === 20, 'Recompensa persistida está incorreta.')
  assert(persistedSession.events.filter((event) => event.actionId === rewardActionId).length === 1, 'actionId da recompensa aparece mais de uma vez nos eventos.')
  assert(persistedSession.actionIds.filter((actionId) => actionId === rewardActionId).length === 1, 'actionId da recompensa aparece mais de uma vez no índice de deduplicação.')
  assert(persistedSession.events.length === 3, `Histórico deveria conter duas rolagens e uma recompensa; contém ${persistedSession.events.length}.`)
  ok('Sessão encerrada persistiu duas rolagens e exatamente uma recompensa')

  console.log(`\n📋 RESULTADO: ${stepCount} etapas executadas, ${assertionCount} asserções passaram, 0 falhas`)
  console.log('\n✅ PLAYTEST E2E CONCLUÍDO')
} finally {
  for (const client of clients) client.close()
  server.kill('SIGTERM')
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 2_000)
    server.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
  await rm(dataDirectory, { recursive: true, force: true })
}
