import assert from 'node:assert/strict'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import {
  claimOnlineSessionEventWithClient,
  persistOnlineSessionEvents,
} from './persistence.mjs'
import { SessionMessageQueue } from './session-message-queue.mjs'

const CONFLICT_TARGET = 'session_code,action_id'

function event(actionId, overrides = {}) {
  return {
    id: overrides.id || `row-${actionId}`,
    actionId,
    kind: 'dice',
    payload: { total: 17 },
    audience: { kind: 'all' },
    actor: { role: 'player', id: 'player-1', name: 'Jogador' },
    createdAt: 1_700_000_000_000,
    seq: 1,
    ...overrides,
  }
}

function persistedRow(sessionCode, value) {
  return {
    id: value.id,
    session_code: sessionCode,
    action_id: value.actionId,
    seq: value.seq,
    kind: value.kind,
    payload: value.payload,
    audience: value.audience,
    actor: value.actor,
    created_at: new Date(value.createdAt).toISOString(),
  }
}

function rowKey(row) {
  return JSON.stringify([row.session_code, row.action_id])
}

/**
 * Minimal PostgREST/Supabase double. Concurrent upserts wait at a barrier and
 * then compete at a synchronous UNIQUE boundary. `select()` on the upsert
 * returns only rows inserted by that call, matching ON CONFLICT DO NOTHING
 * RETURNING; a loser must query the canonical committed row afterwards.
 */
function atomicEventClient({
  seed = [],
  barrierCalls = 0,
  upsertError = null,
  readError = null,
  beforeUpsert = null,
} = {}) {
  const rows = new Map(seed.map((row) => [rowKey(row), row]))
  const upsertCalls = []
  const readCalls = []
  let releaseBarrier = () => {}
  const barrier = new Promise((resolve) => {
    releaseBarrier = resolve
  })

  async function executeUpsert(batch, options, returnRepresentation) {
    upsertCalls.push({ batch, options, returnRepresentation })
    if (beforeUpsert) await beforeUpsert(upsertCalls.length - 1)
    if (barrierCalls > 0) {
      if (upsertCalls.length === barrierCalls) releaseBarrier()
      await barrier
    }
    if (upsertError) return { data: null, error: upsertError }

    const inserted = []
    for (const row of batch) {
      const key = rowKey(row)
      if (rows.has(key)) continue
      rows.set(key, row)
      inserted.push(row)
    }
    return { data: returnRepresentation ? inserted : null, error: null }
  }

  const client = {
    from(table) {
      assert.equal(table, 'session_events')
      return {
        upsert(batch, options) {
          let execution = null
          const run = (returnRepresentation) => {
            if (!execution) execution = executeUpsert(batch, options, returnRepresentation)
            return execution
          }
          return {
            select() {
              return run(true)
            },
            then(resolve, reject) {
              return run(false).then(resolve, reject)
            },
          }
        },
        select() {
          const filters = new Map()
          const query = {
            eq(column, value) {
              filters.set(column, value)
              return query
            },
            async maybeSingle() {
              readCalls.push(Object.fromEntries(filters))
              if (readError) return { data: null, error: readError }
              const matches = Array.from(rows.values()).filter((row) =>
                Array.from(filters).every(([column, value]) => row[column] === value))
              if (matches.length > 1) {
                return { data: null, error: { code: 'PGRST116', message: 'multiple rows returned' } }
              }
              return { data: matches[0] || null, error: null }
            },
          }
          return query
        },
      }
    },
  }

  return { client, rows, upsertCalls, readCalls }
}

function supabaseJsContractClient({ barrierCalls = 0 } = {}) {
  const rows = new Map()
  const requests = []
  let postCount = 0
  let releaseBarrier = () => {}
  const barrier = new Promise((resolve) => {
    releaseBarrier = resolve
  })

  const fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    const method = init.method || 'GET'
    const headers = new Headers(init.headers)
    requests.push({ method, url, prefer: headers.get('prefer') || '' })

    if (method === 'POST') {
      postCount += 1
      if (barrierCalls > 0) {
        if (postCount === barrierCalls) releaseBarrier()
        await barrier
      }
      const batch = JSON.parse(String(init.body || '[]'))
      const inserted = []
      for (const row of Array.isArray(batch) ? batch : [batch]) {
        const key = rowKey(row)
        if (rows.has(key)) continue
        rows.set(key, row)
        inserted.push(row)
      }
      return new Response(JSON.stringify(inserted), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const sessionCode = (url.searchParams.get('session_code') || '').replace(/^eq\./, '')
    const actionId = (url.searchParams.get('action_id') || '').replace(/^eq\./, '')
    const row = rows.get(JSON.stringify([sessionCode, actionId]))
    return new Response(JSON.stringify(row ? [row] : []), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const client = createClient('http://supabase.test', 'test-public-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch },
  })
  return { client, rows, requests }
}

test('supabase-js envia ON CONFLICT ignore + return representation e identifica o vencedor', async () => {
  const store = supabaseJsContractClient({ barrierCalls: 2 })
  const results = await Promise.all([
    claimOnlineSessionEventWithClient(store.client, 'SESSION1', event('http-contract', { id: 'http-a' })),
    claimOnlineSessionEventWithClient(store.client, 'SESSION1', event('http-contract', { id: 'http-b' })),
  ])

  assert.deepEqual(results.map((result) => result.status).sort(), ['duplicate', 'inserted'])
  assert.equal(store.rows.size, 1)
  const writes = store.requests.filter((request) => request.method === 'POST')
  assert.equal(writes.length, 2)
  for (const write of writes) {
    assert.equal(write.url.searchParams.get('on_conflict'), CONFLICT_TARGET)
    assert.match(write.prefer, /resolution=ignore-duplicates/)
    assert.match(write.prefer, /return=representation/)
  }
  assert.equal(store.requests.filter((request) => request.method === 'GET').length, 1)
})

test('UNIQUE elege um unico broadcaster e o concorrente recebe duplicate canonico', async () => {
  const store = atomicEventClient({ barrierCalls: 2 })
  const first = event('same-action', { id: 'row-from-server-a', createdAt: 1_700_000_000_001 })
  const second = event('same-action', { id: 'row-from-server-b', createdAt: 1_700_000_000_002 })

  const results = await Promise.all([
    claimOnlineSessionEventWithClient(store.client, 'SESSION1', first),
    claimOnlineSessionEventWithClient(store.client, 'SESSION1', second),
  ])

  assert.deepEqual(results.map((result) => result.status).sort(), ['duplicate', 'inserted'])
  assert.equal(results.filter((result) => result.status === 'inserted').length, 1, 'somente o vencedor pode fazer broadcast/ACK false')
  assert.equal(results[0].event.id, results[1].event.id, 'ambas as respostas devem apontar para a linha canonica')
  assert.equal(store.rows.size, 1)
  assert.equal(store.readCalls.length, 1, 'somente o perdedor precisa consultar o vencedor')
  for (const call of store.upsertCalls) {
    assert.deepEqual(call.options, {
      onConflict: CONFLICT_TARGET,
      ignoreDuplicates: true,
    })
    assert.equal(call.returnRepresentation, true)
  }
})

test('reuso concorrente do actionId com payload divergente retorna conflict', async () => {
  const store = atomicEventClient({ barrierCalls: 2 })

  const results = await Promise.all([
    claimOnlineSessionEventWithClient(store.client, 'SESSION1', event('conflicting-action', {
      id: 'row-a',
      payload: { total: 17 },
    })),
    claimOnlineSessionEventWithClient(store.client, 'SESSION1', event('conflicting-action', {
      id: 'row-b',
      payload: { total: 18 },
    })),
  ])

  assert.deepEqual(results.map((result) => result.status).sort(), ['conflict', 'inserted'])
  assert.equal(store.rows.size, 1)
  assert.equal(results.filter((result) => result.status === 'inserted').length, 1)
  assert.equal(results.filter((result) => result.status === 'conflict').length, 1)
})

test('mantem actionId independente por sessao sob concorrencia', async () => {
  const store = atomicEventClient({ barrierCalls: 2 })

  const results = await Promise.all([
    claimOnlineSessionEventWithClient(store.client, 'SESSION1', event('shared-action', { id: 'row-a' })),
    claimOnlineSessionEventWithClient(store.client, 'SESSION2', event('shared-action', { id: 'row-b' })),
  ])

  assert.deepEqual(results.map((result) => result.status), ['inserted', 'inserted'])
  assert.equal(store.rows.size, 2)
  assert(store.rows.has(JSON.stringify(['SESSION1', 'shared-action'])))
  assert(store.rows.has(JSON.stringify(['SESSION2', 'shared-action'])))
})

test('um conflito nao descarta eventos novos no mesmo lote de snapshot', async () => {
  const existingEvent = event('action-000', { id: 'persisted-row', seq: 100 })
  const existing = persistedRow('SESSION1', existingEvent)
  const store = atomicEventClient({ seed: [existing] })
  const events = Array.from({ length: 51 }, (_, index) => {
    const suffix = String(index).padStart(3, '0')
    return event(`action-${suffix}`, { id: `row-${suffix}`, seq: 100 + index })
  })

  await persistOnlineSessionEvents(store.client, {
    code: 'SESSION1',
    seq: 150,
    events,
  })

  assert.equal(store.upsertCalls.length, 2, '51 eventos devem respeitar lotes de no maximo 50')
  assert.equal(store.upsertCalls[0].batch.length, 50)
  assert.equal(store.upsertCalls[1].batch.length, 1)
  assert.equal(store.rows.size, 51, 'o duplicado existente nao pode impedir os outros 50 inserts')
  assert.equal(store.rows.get(rowKey(existing)).id, 'persisted-row', 'o evento vencedor nao deve ser sobrescrito')
})

test('rejeita actionId ausente, invalido ou repetido antes de tocar o banco', async () => {
  const store = atomicEventClient()

  await assert.rejects(
    persistOnlineSessionEvents(store.client, { code: 'SESSION1', events: [event(undefined)] }),
    /sem actionId valido/,
  )
  await assert.rejects(
    persistOnlineSessionEvents(store.client, { code: 'SESSION1', events: [event('not allowed')] }),
    /sem actionId valido/,
  )
  await assert.rejects(
    persistOnlineSessionEvents(store.client, {
      code: 'SESSION1',
      events: [event('duplicate', { id: 'row-a' }), event('duplicate', { id: 'row-b' })],
    }),
    /actionId duplicado no snapshot/,
  )

  assert.equal(store.upsertCalls.length, 0)
})

test('falha fechado sem ACK possivel quando UNIQUE ou persistencia falham', async () => {
  const missingConstraint = atomicEventClient({
    upsertError: {
      code: '42P10',
      message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification',
    },
  })
  await assert.rejects(
    claimOnlineSessionEventWithClient(
      missingConstraint.client,
      'SESSION1',
      event('schema-contract'),
    ),
    /schema requer UNIQUE\(session_code,action_id\)/,
  )
  assert.equal(missingConstraint.rows.size, 0)

  const unavailable = atomicEventClient({
    upsertError: { code: '08006', message: 'connection failure' },
  })
  await assert.rejects(
    claimOnlineSessionEventWithClient(
      unavailable.client,
      'SESSION1',
      event('retry-after-failure'),
    ),
    /Erro ao arbitrar evento: connection failure/,
  )
  assert.equal(unavailable.rows.size, 0)
})

test('fila por sessao preserva seq crescente durante claims concorrentes de sockets distintos', async () => {
  const queue = new SessionMessageQueue()
  const order = []
  let seq = 0
  let releaseFirst = () => {}
  let markFirstStarted = () => {}
  const firstGate = new Promise((resolve) => { releaseFirst = resolve })
  const firstStarted = new Promise((resolve) => { markFirstStarted = resolve })
  const store = atomicEventClient({
    beforeUpsert: async (index) => {
      if (index !== 0) return
      markFirstStarted()
      await firstGate
    },
  })

  const commit = (actionId) => queue.run('SESSION1', async () => {
    const candidateSeq = seq + 1
    const claim = await claimOnlineSessionEventWithClient(
      store.client,
      'SESSION1',
      event(actionId, { id: `row-${actionId}`, seq: candidateSeq }),
    )
    assert.equal(claim.status, 'inserted')
    seq = claim.event.seq
    order.push({ actionId, seq: claim.event.seq })
    return claim.event.seq
  })

  const first = commit('socket-a')
  const second = commit('socket-b')
  await firstStarted
  await Promise.resolve()
  assert.deepEqual(order, [], 'o segundo socket nao pode ultrapassar o claim em voo')
  assert.equal(store.upsertCalls.length, 1, 'o segundo claim nao pode iniciar antes do primeiro commit')
  releaseFirst()

  assert.deepEqual(await Promise.all([first, second]), [1, 2])
  assert.deepEqual(order, [
    { actionId: 'socket-a', seq: 1 },
    { actionId: 'socket-b', seq: 2 },
  ])
  assert.deepEqual(Array.from(store.rows.values()).map((row) => row.seq), [1, 2])
})

test('falha nao cria gap e session:end ocupa a fila sem deadlock', async () => {
  const queue = new SessionMessageQueue()
  const order = []
  let seq = 0
  let status = 'active'
  let ending = false
  let releaseEvent = () => {}
  let markEventStarted = () => {}
  const eventGate = new Promise((resolve) => { releaseEvent = resolve })
  const eventStarted = new Promise((resolve) => { markEventStarted = resolve })

  const failed = queue.run('SESSION1', async () => {
    const candidateSeq = seq + 1
    assert.equal(candidateSeq, 1)
    throw new Error('database unavailable')
  })
  const accepted = queue.run('SESSION1', async () => {
    const candidateSeq = seq + 1
    markEventStarted()
    await eventGate
    seq = candidateSeq
    order.push(`event:${candidateSeq}`)
  })
  const end = queue.run('SESSION1', async () => {
    ending = true
    status = 'ended'
    seq += 1
    order.push(`end:${seq}`)
  })
  const afterEnd = queue.run('SESSION1', async () => {
    if (status !== 'active' || ending) {
      order.push('rejected-after-end')
      return
    }
    throw new Error('mutacao posterior ao encerramento foi aceita')
  })

  await assert.rejects(failed, /database unavailable/)
  await eventStarted
  assert.equal(status, 'active', 'session:end deve aguardar o claim anterior na fila')
  assert.equal(ending, false)
  releaseEvent()
  await Promise.all([accepted, end, afterEnd])
  await queue.drain()
  assert.equal(seq, 2, 'falha anterior ao commit nao deve consumir seq')
  assert.deepEqual(order, ['event:1', 'end:2', 'rejected-after-end'])
})
