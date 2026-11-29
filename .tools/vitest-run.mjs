import { startVitest } from 'vitest/node'
import { parseVitestArgs } from './vitest-args.mjs'

const { filters, options } = parseVitestArgs(process.argv.slice(2))
const context = await startVitest('test', filters, options)

if (!context) process.exitCode = 1
