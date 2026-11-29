import assert from 'node:assert/strict'
import test from 'node:test'
import { MessageInbox } from './sim-message-inbox.mjs'

test('a message delivered to a waiter is not also left queued for the next read', async () => {
  const inbox = new MessageInbox()
  const matches = (message) => message.type === 'event:ack' && message.actionId === 'same-action'
  const firstWait = inbox.waitFor(matches)
  const firstAck = { type: 'event:ack', actionId: 'same-action', duplicate: false }

  inbox.push(firstAck)
  assert.equal(await firstWait, firstAck)

  const secondWait = inbox.waitFor(matches, 20)
  assert.equal(await secondWait, null)
  assert.deepEqual(inbox.messages, [])

  const duplicateWait = inbox.waitFor(matches)
  const duplicateAck = { type: 'event:ack', actionId: 'same-action', duplicate: true }
  inbox.push(duplicateAck)
  assert.equal(await duplicateWait, duplicateAck)
})

test('messages received before a waiter are consumed once', async () => {
  const inbox = new MessageInbox()
  const message = { type: 'ready' }
  inbox.push(message)
  assert.equal(await inbox.waitFor((item) => item.type === 'ready'), message)
  assert.deepEqual(inbox.messages, [])
})
