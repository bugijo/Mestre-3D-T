import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { EVALUATION_CATEGORIES, evaluateInteractionTranscript, type InteractionTranscript } from './agentEvaluation'

const transcriptPaths = [
  '.mission/evidence/playtest-dnd5e-round-1.json',
  '.mission/evidence/playtest-3det-victory-round-1.json',
  '.mission/evidence/playtest-ordem-compatible-round-1.json',
]

function loadTranscript(path: string) {
  return JSON.parse(readFileSync(path, 'utf8')) as InteractionTranscript
}

describe('evidence-only synthetic agent evaluation', () => {
  it.each(transcriptPaths)('computes six agent/category records from %s', (path) => {
    const result = evaluateInteractionTranscript(loadTranscript(path))

    expect(result.agents).toHaveLength(6)
    expect(result.agents.every((agent) => Object.keys(agent.categories).length === EVALUATION_CATEGORIES.length)).toBe(true)
    expect(result.threshold).toEqual({ minimum_player_score: 9, preserved: true, score_generated: false })
    expect(JSON.stringify(result)).not.toMatch(/"score"\s*:/)
    expect(result.agents.flatMap((agent) => Object.values(agent.categories)).some((item) => item.measurement === 'unmeasured')).toBe(true)
    expect(result.agents.flatMap((agent) => Object.values(agent.categories)).every((item) => item.rationale.length > 0 && item.source_evidence !== undefined)).toBe(true)
  })

  it('does not treat player participation as clarity or engagement evidence', () => {
    const result = evaluateInteractionTranscript(loadTranscript(transcriptPaths[0]))
    for (const agent of result.agents) {
      expect(agent.categories.clarity).toMatchObject({ measurement: 'unmeasured', observable_result: 'not_observed', threshold_status: 'below_threshold' })
      expect(agent.categories.engagement).toMatchObject({ measurement: 'unmeasured', observable_result: 'not_observed', threshold_status: 'below_threshold' })
      expect(agent.categories.clarity.source_evidence).toEqual([])
      expect(agent.categories.engagement.source_evidence).toEqual([])
    }
  })

  it('uses only valid explicit observations for an individual category', () => {
    const transcript = loadTranscript(transcriptPaths[0]) as InteractionTranscript & {
      observations: Array<Record<string, unknown>>
    }
    transcript.observations = [{
      observation_id: 'obs-dnd5e-player-1-rules',
      agent_id: 'player-1',
      category: 'rules',
      result: 'pass',
      statement: 'The player explicitly confirmed the displayed roll outcome.',
      source_evidence: ['/observed/player_actions[0]'],
      provenance: { kind: 'synthetic_agent_response', source: 'local_playtest' },
    }]

    const result = evaluateInteractionTranscript(transcript)
    expect(result.agents.find((agent) => agent.agent_id === 'player-1')?.categories.rules).toMatchObject({
      measurement: 'measured',
      observable_result: 'pass',
      source_evidence: ['/observed/player_actions[0]'],
    })
    expect(result.agents.find((agent) => agent.agent_id === 'player-2')?.categories.rules).toMatchObject({
      measurement: 'unmeasured',
      observable_result: 'not_observed',
    })
  })

  it('does not infer any category from interaction events', () => {
    const result = evaluateInteractionTranscript(loadTranscript(transcriptPaths[0]))
    for (const agent of result.agents) {
      for (const category of EVALUATION_CATEGORIES) {
        expect(agent.categories[category].measurement).toBe('unmeasured')
        expect(agent.categories[category].observable_result).toBe('not_observed')
      }
    }
  })

  it('keeps malformed explicit observations unevaluable', () => {
    const transcript = loadTranscript(transcriptPaths[0]) as InteractionTranscript & {
      observations: Array<Record<string, unknown>>
    }
    transcript.observations = [{
      observation_id: 'obs-without-provenance',
      agent_id: 'master',
      category: 'rules',
      result: 'pass',
      statement: 'A response was recorded.',
      source_evidence: ['/events[1]'],
    }]

    const result = evaluateInteractionTranscript(transcript)
    expect(result.agents[0].categories.rules).toMatchObject({
      measurement: 'unmeasured',
      observable_result: 'not_observed',
      source_evidence: [],
      provenance: null,
    })
  })

  it('marks the scorecard not approved when any required agent/category is absent', () => {
    const transcript = loadTranscript(transcriptPaths[0])
    const result = evaluateInteractionTranscript(transcript)

    expect(result.scorecard).toEqual({ status: 'not_approved', reason: 'missing_explicit_agent_category_observations' })
    expect(result.defects).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'task-dnd5e-master-rules' }),
      expect.objectContaining({ id: 'task-dnd5e-player-5-continuity' }),
    ]))
  })

  it('blocks transcripts that do not declare exactly one master and five players', () => {
    const transcript = loadTranscript(transcriptPaths[0])
    transcript.participants = transcript.participants.slice(0, 5)

    const result = evaluateInteractionTranscript(transcript)

    expect(result.scorecard.status).toBe('not_approved')
    expect(result.scorecard.reason).toBe('invalid_six_agent_roster')
    expect(result.defects).toContainEqual(expect.objectContaining({ id: 'blocker-dnd5e-agent-roster' }))
  })

  it('creates an actionable defect when a required observable sequence is missing', () => {
    const transcript = loadTranscript(transcriptPaths[0])
    transcript.events = transcript.events.filter((event) => !(event.agent_id === 'player-5' && event.action === 'session_state_updated'))
    const result = evaluateInteractionTranscript(transcript)
    const playerFive = result.agents.find((agent) => agent.agent_id === 'player-5')!

    expect(playerFive.categories.continuity.measurement).toBe('unmeasured')
    expect(playerFive.categories.continuity.observable_result).toBe('not_observed')
    expect(playerFive.categories.continuity.defect_ids).toContain('task-dnd5e-player-5-continuity')
    expect(result.defects.some((defect) => defect.id === 'task-dnd5e-player-5-continuity' && defect.task.length > 0)).toBe(true)
  })
})
