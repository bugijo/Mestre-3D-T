import { spawn } from 'node:child_process'
import { WebSocket } from 'ws'

const port = 47_000 + (process.pid % 1_000)
const origin = `http://127.0.0.1:${port}`
let serverOutput = ''

class JsonClient {
  constructor(socket) {
    this.socket = socket
    this.queue = []
    this.waiters = []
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
  }

  send(message) {
    this.socket.send(JSON.stringify(message))
  }

  next(predicate, timeoutMs = 3_000) {
    const index = this.queue.findIndex(predicate)
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0])
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, timer: null }
      waiter.timer = setTimeout(() => {
        const waiterIndex = this.waiters.indexOf(waiter)
        if (waiterIndex >= 0) this.waiters.splice(waiterIndex, 1)
        reject(new Error(`Tempo esgotado esperando mensagem. Fila: ${JSON.stringify(this.queue.map((entry) => entry.type))}`))
      }, timeoutMs)
      this.waiters.push(waiter)
    })
  }

  close() {
    this.socket.close()
  }
}

async function connect() {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`)
  await new Promise((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  return new JsonClient(socket)
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function waitForServer() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${origin}/api/health`)
      if (response.ok) return
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Servidor LAN não iniciou.\n${serverOutput}`)
}

const server = spawn(process.execPath, ['./server/lan-server.mjs', '--production'], {
  cwd: new URL('..', import.meta.url),
  env: { ...process.env, LAN_HOST: '127.0.0.1', LAN_PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
})
server.stdout.on('data', (chunk) => { serverOutput += String(chunk) })
server.stderr.on('data', (chunk) => { serverOutput += String(chunk) })

const clients = []
try {
  await waitForServer()
  const master = await connect(); clients.push(master)
  master.send({
    type: 'host:create',
    campaignId: 'campaign-smoke',
    campaignTitle: 'Mesa Smoke LAN',
    projection: { campaign: { id: 'campaign-smoke', title: 'Mesa Smoke LAN' }, characters: [{ id: 'char-a', name: 'A' }, { id: 'char-b', name: 'B' }], scene: { id: 'scene-a', name: 'Arquivo' }, combat: null, audio: { currentTrackUrl: null }, session: { isActive: true }, updatedAt: Date.now() },
  })
  const ready = await master.next((message) => message.type === 'host:ready')
  assert(/^[A-Z2-9]{8}$/.test(ready.code), 'Código curto inválido.')

  const playerA = await connect(); clients.push(playerA)
  playerA.send({ type: 'player:join', code: ready.code, playerName: 'Jogador A' })
  const statusA = await playerA.next((message) => message.type === 'player:status')
  assert(statusA.participant.status === 'pending', 'Jogador A deveria aguardar aprovação.')
  const tokenA = statusA.participant.reconnectToken

  const playerB = await connect(); clients.push(playerB)
  playerB.send({ type: 'player:join', code: ready.code, playerName: 'Jogador B' })
  const statusB = await playerB.next((message) => message.type === 'player:status')
  const tokenB = statusB.participant.reconnectToken
  const participantList = await master.next((message) => message.type === 'participant:list' && message.participants.length === 2)
  const participantA = participantList.participants.find((entry) => entry.playerName === 'Jogador A')
  const participantB = participantList.participants.find((entry) => entry.playerName === 'Jogador B')
  assert(participantA && participantB, 'Roster do Mestre incompleto.')

  master.send({ type: 'participant:approve', participantId: participantA.id, approved: true, characterId: 'char-a' })
  master.send({ type: 'participant:approve', participantId: participantB.id, approved: true, characterId: 'char-b' })
  await playerA.next((message) => message.type === 'player:status' && message.participant.status === 'approved')
  await playerB.next((message) => message.type === 'player:status' && message.participant.status === 'approved')
  const resumeA = await playerA.next((message) => message.type === 'session:resume')
  const resumeB = await playerB.next((message) => message.type === 'session:resume')
  assert(resumeA.projection.characters.length === 1 && resumeA.projection.characters[0].id === 'char-a', 'Projeção do jogador A expôs outra ficha.')
  assert(resumeB.projection.characters.length === 1 && resumeB.projection.characters[0].id === 'char-b', 'Projeção do jogador B expôs outra ficha.')

  master.send({ type: 'stage:present', stage: { id: 'private-stage', kind: 'message', title: 'Pista', body: 'Só A recebe', transition: 'reveal', audience: { kind: 'participants', participantIds: [participantA.id] } } })
  const privateStage = await playerA.next((message) => message.type === 'stage:update' && message.stage.id === 'private-stage')
  assert(privateStage.stage.body === 'Só A recebe', 'Palco privado não chegou ao destinatário.')
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert(!playerB.queue.some((message) => message.type === 'stage:update' && message.stage?.id === 'private-stage'), 'Palco privado vazou para outro jogador.')

  playerA.send({ type: 'event:send', actionId: 'same-action', event: { kind: 'dice', payload: { total: 17 }, audience: { kind: 'all' } } })
  playerA.send({ type: 'event:send', actionId: 'same-action', event: { kind: 'dice', payload: { total: 17 }, audience: { kind: 'all' } } })
  const event = await master.next((message) => message.type === 'event:new' && message.event.actionId === 'same-action')
  const duplicateAck = await playerA.next((message) => message.type === 'event:ack' && message.actionId === 'same-action' && message.duplicate === true)
  assert(event.event.payload.total === 17 && duplicateAck.duplicate, 'Deduplicação de ações falhou.')

  // Player attempts to send a 'reward' event (master-only)
  playerB.send({ type: 'event:send', actionId: 'player-reward-attempt', event: { kind: 'reward', payload: { xp: 100 }, audience: { kind: 'all' } } })
  const forbiddenAck = await playerB.next((msg) => msg.type === 'error' && msg.code === 'FORBIDDEN', 2000)
  assert(forbiddenAck, 'Jogador deveria ser bloqueado ao enviar evento master-only.')
  assert(forbiddenAck.actionId === 'player-reward-attempt', 'Erro FORBIDDEN precisa correlacionar o actionId do jogador.')
  console.log('  Autorização: jogador bloqueado ao usar evento master-only.')

  // Player B tries to send an event about Player A's character
  playerB.send({ type: 'event:send', actionId: 'player-b-other-char', event: { kind: 'dice', payload: { characterId: 'char-a', expression: '1d20', total: 15 }, audience: { kind: 'all' } } })
  const forbiddenChar = await playerB.next((msg) => msg.type === 'error' && msg.code === 'FORBIDDEN', 2000)
  assert(forbiddenChar, 'Jogador deveria ser bloqueado ao modificar personagem alheio.')
  assert(forbiddenChar.actionId === 'player-b-other-char', 'Erro de personagem alheio precisa correlacionar o actionId.')
  console.log('  Autorização: jogador bloqueado ao referenciar personagem de outro.')

  // Player-to-master events are intentionally private, not forbidden.
  playerB.send({ type: 'event:send', actionId: 'player-private-note', event: {
    kind: 'message', payload: { text: 'Nota privada do jogador B' }, audience: { kind: 'master' },
  } })
  const privateNote = await master.next((msg) => msg.type === 'event:new' && msg.event.actionId === 'player-private-note')
  assert(privateNote.event.actor.characterId === 'char-b', 'Nota privada perdeu a identidade do personagem.')
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert(!playerA.queue.some((msg) => msg.type === 'event:new' && msg.event?.actionId === 'player-private-note'),
    'Evento privado do jogador vazou para outro jogador.')
  console.log('  Privacidade: evento audience=master chega ao Mestre sem vazar para outro jogador.')

  for (const [actionId, message] of [
    ['player-state-forbidden', { type: 'session:state', projection: { malicious: true } }],
    ['player-approve-forbidden', { type: 'participant:approve', participantId: participantA.id, approved: true }],
    ['player-stage-forbidden', { type: 'stage:present', stage: { id: 'forbidden', title: 'No' } }],
  ]) {
    playerB.send({ ...message, actionId })
    const denied = await playerB.next((msg) => msg.type === 'error' && msg.actionId === actionId && msg.code === 'FORBIDDEN')
    assert(denied, `${message.type} deve responder FORBIDDEN com o actionId correlacionado.`)
  }

  // Test that actionId dedup works after reconnection
  playerB.send({ type: 'event:send', actionId: 'dedup-after-reconnect', event: { kind: 'dice', payload: { total: 10 }, audience: { kind: 'all' } } })
  await playerB.next((msg) => msg.type === 'event:ack' && msg.actionId === 'dedup-after-reconnect')
  playerB.close()
  await new Promise((resolve) => setTimeout(resolve, 100))
  const reconnectedB = await connect(); clients.push(reconnectedB)
  reconnectedB.send({ type: 'player:join', code: ready.code, playerName: 'Jogador B', reconnectToken: tokenB })
  await reconnectedB.next((msg) => msg.type === 'session:resume')
  // Try same actionId after reconnect - should still be deduped
  reconnectedB.send({ type: 'event:send', actionId: 'dedup-after-reconnect', event: { kind: 'dice', payload: { total: 10 }, audience: { kind: 'all' } } })
  const dedupAfterReconnect = await reconnectedB.next((msg) => msg.type === 'event:ack' && msg.actionId === 'dedup-after-reconnect' && msg.duplicate === true, 2000)
  assert(dedupAfterReconnect, 'Deduplicação deveria persistir após reconexão.')
  console.log('  Deduplicação: actionId persiste após reconexão.')

  // Two players send events concurrently - both should be accepted with different actionIds
  const actionA = 'concurrent-a-' + Date.now()
  const actionB = 'concurrent-b-' + Date.now()
  reconnectedB.send({ type: 'event:send', actionId: actionA, event: { kind: 'dice', payload: { total: 7 }, audience: { kind: 'all' } } })
  playerA.send({ type: 'event:send', actionId: actionB, event: { kind: 'dice', payload: { total: 8 }, audience: { kind: 'all' } } })
  const ackA = await reconnectedB.next((msg) => msg.type === 'event:ack' && msg.actionId === actionA && msg.duplicate === false, 2000)
  const ackB = await playerA.next((msg) => msg.type === 'event:ack' && msg.actionId === actionB && msg.duplicate === false, 2000)
  assert(ackA && ackB, 'Eventos concorrentes deveriam ser aceitos.')
  // Master should receive both
  const eventA = await master.next((msg) => msg.type === 'event:new' && msg.event.actionId === actionA, 2000)
  const eventB = await master.next((msg) => msg.type === 'event:new' && msg.event.actionId === actionB, 2000)
  assert(eventA && eventB, 'Mestre deveria receber ambos eventos concorrentes.')
  console.log('  Concorrência: 2 jogadores agindo simultaneamente funcionou.')

  playerA.close()
  await new Promise((resolve) => setTimeout(resolve, 100))
  const reconnectedA = await connect(); clients.push(reconnectedA)
  reconnectedA.send({ type: 'player:join', code: ready.code, playerName: 'Jogador A', reconnectToken: tokenA })
  const reconnectStatus = await reconnectedA.next((message) => message.type === 'player:status')
  const reconnectState = await reconnectedA.next((message) => message.type === 'session:resume')
  assert(reconnectStatus.participant.status === 'approved', 'Reconexão perdeu aprovação.')
  assert(reconnectState.projection.characters[0].id === 'char-a', 'Reconexão perdeu a ficha atribuída.')
  assert(reconnectState.stage?.id === 'private-stage', 'Reconexão não recuperou o palco atual.')

  master.send({ type: 'session:end' })
  await reconnectedA.next((message) => message.type === 'session:ended')
  console.log('LAN smoke: aprovação, projeção privada, palco, deduplicação, autorização jogador, eventos concorrentes, encerramento e reconexão passaram.')
} finally {
  for (const client of clients) client.close()
  server.kill('SIGTERM')
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 2_000)
    server.once('exit', () => { clearTimeout(timer); resolve() })
  })
}
