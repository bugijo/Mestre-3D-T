/**
 * Serialize state-changing messages by session while allowing unrelated
 * sessions to progress independently. Rejections are observable by the caller
 * but never poison the next queued operation.
 */
export class SessionMessageQueue {
  #tails = new Map()

  run(sessionCode, task) {
    if (typeof sessionCode !== 'string' || sessionCode.length === 0) {
      return Promise.reject(new TypeError('Codigo de sessao invalido para serializacao'))
    }
    if (typeof task !== 'function') {
      return Promise.reject(new TypeError('Operacao de sessao invalida'))
    }

    const previous = this.#tails.get(sessionCode) || Promise.resolve()
    const operation = previous.catch(() => {}).then(task)
    this.#tails.set(sessionCode, operation)
    return operation.finally(() => {
      if (this.#tails.get(sessionCode) === operation) this.#tails.delete(sessionCode)
    })
  }

  async drain() {
    while (this.#tails.size > 0) {
      await Promise.allSettled(Array.from(this.#tails.values()))
    }
  }
}

