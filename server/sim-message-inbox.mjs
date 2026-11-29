export class MessageInbox {
  constructor() {
    this.messages = []
    this.waiters = []
  }

  push(message) {
    const index = this.waiters.findIndex((waiter) => waiter.predicate(message))
    if (index === -1) {
      this.messages.push(message)
      return
    }

    const [waiter] = this.waiters.splice(index, 1)
    clearTimeout(waiter.timer)
    waiter.resolve(message)
  }

  waitFor(predicate, timeout = 5000) {
    const index = this.messages.findIndex(predicate)
    if (index !== -1) return Promise.resolve(this.messages.splice(index, 1)[0])

    return new Promise((resolve) => {
      const waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter)
          if (index !== -1) this.waiters.splice(index, 1)
          resolve(null)
        }, timeout),
      }
      this.waiters.push(waiter)
    })
  }
}
