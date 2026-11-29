export function parseVitestArgs(args) {
  const filters = []
  const options = { run: true }
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]
    if (argument === '--run' || argument === 'run') continue
    if (argument === '--coverage') {
      options.coverage = { enabled: true }
      continue
    }
    if (argument === '-t' || argument === '--testNamePattern') {
      const value = args[++index]
      if (!value) throw new Error(`${argument} requires a pattern`)
      options.testNamePattern = value
      continue
    }
    if (argument.startsWith('--testNamePattern=')) {
      options.testNamePattern = argument.slice('--testNamePattern='.length)
      continue
    }
    if (argument.startsWith('-')) throw new Error(`Unsupported Vitest option: ${argument}`)
    filters.push(argument)
  }
  return { filters, options }
}
