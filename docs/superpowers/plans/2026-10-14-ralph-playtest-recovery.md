# Ralph playtest recovery plan

## Root cause

The persisted 24-cycle mission has no ready required task because all three round-one playtest tasks and their bounded repair/revalidation tasks are terminal. Round two correctly depends on actual completion of round one. The playtest commands pass `--run <file> -t <system>`, but `.tools/vitest-run.mjs` forwards `-t` and its value as path filters, so a green process does not prove that the named campaign test ran. The six-agent test also manufactured a scorecard containing literal 9s. Finally, recovery recipes use fixed IDs and skip an existing failed generated task, so no evidence-based new strategy can be represented.

## Changes

1. Parse Vitest CLI arguments correctly and prove name filtering selects the requested test.
2. Separate browser interaction evidence from satisfaction evaluation. Keep the six-context browser flow, record observable actions/checks/timestamps, accept system and round explicitly, and never synthesize scores. Require explicit simulated-evaluation provenance and evidence links in the validator where scorecards are used.
3. Add bounded, uniquely identified recovery generations while preserving failed task history. A recovery must have a concrete recipe; dependent campaign rounds remain gated by independently validated completion.
4. Add a regression fixture copied from the persisted 24-cycle backlog/state and prove restart reconciliation creates executable work without changing historical results, while cycle detection and a fixed generation ceiling prevent loops.
5. Back up the mission files under the mission lock, enqueue a narrowly scoped engineering recovery and fresh QA tasks, then start the local supervisor and verify real work/next-task transition.

## Verification

Run focused planner/validator tests, wrapper argument tests, the actual local Playwright scenario for each system/round when supported, then the supervisor suite and project checks. No playtest is approved without its real browser transcript, exact system/round, six isolated contexts, independent validation, and qualifying evaluation evidence. If those evaluations cannot be measured from the synthetic interactions, record that as unmeasured rather than inventing a passing score.
