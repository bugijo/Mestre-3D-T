import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const sourcePath = (name) => resolve(process.cwd(), 'server', name)
const masterSource = await readFile(sourcePath('virtual-table-master-sim.mjs'), 'utf8')
const player4Source = await readFile(sourcePath('virtual-table-player-4-sim.mjs'), 'utf8')
const playerSources = await Promise.all(
  [1, 2, 3, 4].map((id) => readFile(sourcePath(`virtual-table-player-${id}-sim.mjs`), 'utf8')),
)

describe('virtual-table simulator regressions', () => {
  it('uses master-visible participant lists and does not wait for player-only broadcasts', () => {
    expect(masterSource).toContain("m.type === 'participant:list' && m.participants.some")
    expect(masterSource).not.toContain("m.type === 'player:status' && m.participant.id === participantId")
    expect(masterSource).not.toContain("m.type === 'stage:update' && m.stage.id === stage.id")
    expect(masterSource).not.toContain("m.type === 'stage:update' && m.stage.id === secretStage.id")
  })

  it('gives the serial approval flow enough time for player 4', () => {
    expect(player4Source).toContain("m.type === 'player:status' && m.participant.status === 'approved', 30000")
  })

  it('waits for the final session broadcast beyond the full simulation runtime', () => {
    expect(player4Source).toContain("m.type === 'session:ended', 60000")
  })

  it('logs numeric retry attempts in every simulator', () => {
    for (const source of playerSources) {
      expect(source).toContain('tentativa ${attempts}/${MAX_CONNECT_ATTEMPTS}')
      expect(source).not.toContain('attempt/${MAX_CONNECT_ATTEMPTS}')
    }
    expect(masterSource).toContain('tentativa ${attempts}/${MAX_CONNECT_ATTEMPTS}')
    expect(masterSource).not.toContain('attempt/${MAX_CONNECT_ATTEMPTS}')
  })

  it('propagates player failures through the process exit status', () => {
    for (const source of playerSources) {
      expect(source).toContain("process.exitCode = summary.failures > 0 ? 1 : 0")
    }
  })
})
