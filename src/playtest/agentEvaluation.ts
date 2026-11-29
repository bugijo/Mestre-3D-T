/**
 * Evidence-only evaluation for local synthetic playtest transcripts.
 *
 * Interaction events describe what happened. They do not describe what an
 * agent understood, preferred, or judged. Category measurements therefore
 * require an explicit, attributed observation with provenance and evidence.
 */

export const EVALUATION_CATEGORIES = ['rules', 'clarity', 'engagement', 'fairness', 'continuity'] as const
export type EvaluationCategory = (typeof EVALUATION_CATEGORIES)[number]
export type EvaluationAgentId = 'master' | `player-${1 | 2 | 3 | 4 | 5}`
export type MeasurementStatus = 'measured' | 'unmeasured' | 'below_threshold'
export type ObservableResult = 'pass' | 'fail' | 'not_observed'

export type InteractionEvent = {
  agent_id: EvaluationAgentId
  action: string
  verified: boolean
  details?: Record<string, unknown>
}

export type AgentObservation = {
  observation_id: string
  agent_id: EvaluationAgentId
  category: EvaluationCategory
  result: ObservableResult
  statement: string
  source_evidence: string[]
  provenance: Record<string, string>
}

export type InteractionTranscript = {
  schema_version: number
  run_id: string
  system: string
  round: number
  participants: Array<{ agent_id: EvaluationAgentId; role: 'master' | 'player'; synthetic: boolean; isolated_context: boolean }>
  observed?: {
    player_count?: number
    private_visibility?: boolean[]
    player_actions?: Array<{ agent_id: EvaluationAgentId; action_id?: string; payload?: Record<string, unknown> }>
  }
  observations?: AgentObservation[]
  events: InteractionEvent[]
  safety?: Record<string, unknown>
}

export type CategoryEvaluation = {
  category: EvaluationCategory
  measurement: MeasurementStatus
  observable_result: ObservableResult
  threshold_status: 'not_evaluable' | 'below_threshold'
  rationale: string
  provenance: Record<string, string> | null
  source_evidence: string[]
  defect_ids: string[]
}

export type AgentEvaluation = {
  agent_id: EvaluationAgentId
  role: 'master' | 'player'
  categories: Record<EvaluationCategory, CategoryEvaluation>
}

export type TranscriptEvaluation = {
  run_id: string
  system: string
  round: number
  threshold: { minimum_player_score: number; preserved: true; score_generated: false }
  agents: AgentEvaluation[]
  defects: Array<{ id: string; category: EvaluationCategory; severity: 'high' | 'medium'; task: string; source_evidence: string[] }>
  scorecard: { status: 'not_approved'; reason: 'missing_explicit_agent_category_observations' | 'invalid_six_agent_roster' }
}

const REQUIRED_AGENT_IDS: EvaluationAgentId[] = ['master', 'player-1', 'player-2', 'player-3', 'player-4', 'player-5']

function hasValidRoster(transcript: InteractionTranscript) {
  const participants = transcript.participants ?? []
  const ids = participants.map((participant) => participant.agent_id)
  return participants.length === REQUIRED_AGENT_IDS.length
    && new Set(ids).size === REQUIRED_AGENT_IDS.length
    && REQUIRED_AGENT_IDS.every((agentId) => ids.includes(agentId))
    && participants.filter((participant) => participant.role === 'master').length === 1
    && participants.filter((participant) => participant.role === 'player').length === 5
}

function validObservation(observation: AgentObservation | undefined, agentId: EvaluationAgentId, category: EvaluationCategory) {
  return observation?.agent_id === agentId
    && observation.category === category
    && typeof observation.observation_id === 'string' && observation.observation_id.trim().length > 0
    && typeof observation.statement === 'string' && observation.statement.trim().length > 0
    && Array.isArray(observation.source_evidence)
    && observation.source_evidence.length > 0
    && observation.source_evidence.every((reference) => typeof reference === 'string' && reference.trim().length > 0)
    && observation.provenance !== null
    && typeof observation.provenance === 'object'
    && Object.values(observation.provenance).every((value) => typeof value === 'string' && value.trim().length > 0)
    && ['pass', 'fail', 'not_observed'].includes(observation.result)
}

function category(
  categoryName: EvaluationCategory,
  observation: AgentObservation | undefined,
  agentId: EvaluationAgentId,
  system: string,
): CategoryEvaluation {
  const explicit = validObservation(observation, agentId, categoryName) ? observation : undefined
  const missingId = `task-${system}-${agentId}-${categoryName}`
  if (!explicit || explicit.result === 'not_observed') {
    return {
      category: categoryName,
      measurement: 'unmeasured',
      observable_result: 'not_observed',
      threshold_status: 'below_threshold',
      rationale: explicit?.statement || 'No valid explicit observation is recorded for this agent and category; interaction alone is insufficient.',
      provenance: explicit?.provenance ?? null,
      source_evidence: explicit?.source_evidence ?? [],
      defect_ids: [missingId],
    }
  }
  const failing = explicit.result === 'fail'
  return {
    category: categoryName,
    measurement: failing ? 'below_threshold' : 'measured',
    observable_result: explicit.result,
    threshold_status: failing ? 'below_threshold' : 'not_evaluable',
    rationale: explicit.statement,
    provenance: explicit.provenance,
    source_evidence: explicit.source_evidence,
    defect_ids: failing ? [`defect-${system}-${agentId}-${categoryName}`] : [],
  }
}

export function evaluateInteractionTranscript(transcript: InteractionTranscript): TranscriptEvaluation {
  const agents = transcript.participants.map((participant) => {
    const observations = transcript.observations ?? []
    const categories = Object.fromEntries(EVALUATION_CATEGORIES.map((categoryName) => [
      categoryName,
      category(categoryName, observations.find((observation) => validObservation(observation, participant.agent_id, categoryName)), participant.agent_id, transcript.system),
    ])) as Record<EvaluationCategory, CategoryEvaluation>
    return { agent_id: participant.agent_id, role: participant.role, categories }
  })
  const defectRecords = agents.flatMap((agent) => Object.values(agent.categories).flatMap((result) => result.defect_ids.map((id) => ({
    id,
    category: result.category,
    severity: result.measurement === 'below_threshold' ? 'high' as const : 'medium' as const,
    task: result.category === 'clarity'
      ? 'Collect an explicit comprehension, explanation, feedback, or UI-legibility observation for this agent.'
      : result.category === 'engagement'
        ? 'Collect an explicit preference, enjoyment, sustained-choice, or retention observation for this agent.'
        : `Collect a valid explicit ${result.category} observation for ${agent.agent_id}.`,
    source_evidence: result.source_evidence,
  }))))
  const rosterValid = hasValidRoster(transcript)
  if (!rosterValid) {
    defectRecords.unshift({
      id: `blocker-${transcript.system}-agent-roster`,
      category: 'continuity',
      severity: 'high',
      task: 'Provide exactly one master and five distinct synthetic player agents before evaluating the transcript.',
      source_evidence: [],
    })
  }
  const hasMissingObservation = agents.some((agent) => Object.values(agent.categories).some((result) => result.measurement !== 'measured'))
  return {
    run_id: transcript.run_id,
    system: transcript.system,
    round: transcript.round,
    threshold: { minimum_player_score: 9, preserved: true, score_generated: false },
    agents,
    defects: defectRecords,
    scorecard: {
      status: 'not_approved',
      reason: !rosterValid ? 'invalid_six_agent_roster' : hasMissingObservation ? 'missing_explicit_agent_category_observations' : 'missing_explicit_agent_category_observations',
    },
  }
}
