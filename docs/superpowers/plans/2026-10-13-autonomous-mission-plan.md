# Autonomous Mission Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and activate a recoverable local supervisor, then drive RPG Alpha audit, engineering, and evidence-backed playtest work from persistent mission state.

**Architecture:** A Python supervisor owns `.mission/` state, bounded subprocesses, locks, checkpoints, watchdogs, retries, validators, and reports. JavaScript project commands remain the validation surface for the existing app; later Playwright campaigns consume the same task/backlog protocol.

**Tech Stack:** Python 3.9+, standard library, Node/npm project scripts, Vitest, TypeScript, Playwright, systemd user service when available.

**Spec:** `docs/superpowers/specs/2026-10-13-autonomous-mission-design.md`

## Global Constraints

- Never modify or merge into `alpha-online`.
- Never use paid services, real user data, public deployment, or non-zero JEV spend.
- No task passes without validator-authored evidence.
- Every worker run is bounded by timeout, retry, and no-progress limits.
- Missing runtime, credentials, or browser dependencies are recorded as blocked, not passed.

## Review Focus

- Concurrent supervisors must never run the same mission: lock contention test.
- Interrupted worker must resume from checkpoint without losing task state: recovery test.
- Malformed or partially written state must be quarantined safely: corruption test.
- A worker that exits successfully without changing anything must not create progress: no-progress test.
- A validator rejection must prevent task completion and be persisted: rejection test.

### Task 1: Mission state and supervisor core

**Files:**
- Create: `orchestration/state.py`
- Create: `orchestration/supervisor.py`
- Create: `orchestration/validator.py`
- Create: `orchestration/__init__.py`
- Test: `orchestration/test_supervisor.py`
- Create: `.mission/OBJECTIVE.md`, `.mission/ACCEPTANCE.json`, `.mission/BACKLOG.json`, `.mission/STATE.json`, `.mission/PROGRESS.md`, `.mission/ISSUES.json`, `.mission/DECISIONS.md`, `.mission/BUDGET.json`, `.mission/METRICS.json`, `.mission/NEXT_ACTION.md`

**Interfaces:** `MissionStore.load_state()`, `MissionStore.save_state()`, `Supervisor.run_once()`, `Supervisor.status()`, `Supervisor.pause()`, `Supervisor.resume()`, and `Validator.validate(result)`.

- [ ] Write failing tests for atomic state, lock exclusivity, selection, validator approval/rejection, and no-progress handling.
- [ ] Run the focused test file and observe failure.
- [ ] Implement the standard-library state store, lock, bounded task runner, and validator contract.
- [ ] Run focused tests and confirm all pass.
- [ ] Commit `feat: add persistent mission supervisor core`.

### Task 2: Recovery, watchdog, and operator commands

**Files:**
- Modify: `orchestration/supervisor.py`
- Create: `orchestration/recovery.py`
- Create: `orchestration/codex_runner.py`
- Test: `orchestration/test_recovery.py`
- Create: `scripts/mission-supervisor.sh`

**Interfaces:** Runner returns `{exit_code, timed_out, output_path, changed}`; recovery restores only incomplete checkpoint state.

- [ ] Add failing tests for timeout, retry budget, stale lock reclaim, checkpoint recovery, and corrupted state quarantine.
- [ ] Implement runner, recovery, CLI commands (`run`, `once`, `status`, `pause`, `resume`, `stop`).
- [ ] Verify focused recovery tests pass.
- [ ] Commit `feat: make mission supervisor recoverable`.

### Task 3: Audit backlog and service activation

**Files:**
- Modify: `.mission/BACKLOG.json`, `.mission/NEXT_ACTION.md`
- Create: `orchestration/agent_runner.py`, `orchestration/playtest_runner.py`
- Create: `orchestration/install-service.sh`
- Create: `.mission/reports/baseline-audit.md`

- [ ] Add named audit and simulation tasks with prerequisites and independent validators.
- [ ] Run project audit commands and capture actual outputs.
- [ ] Add best-effort user service installation without admin privileges.
- [ ] Start the supervisor and independently verify its PID, lock, heartbeat, and active/scheduled task.
- [ ] Commit `feat: activate autonomous audit mission`.

### Task 4: Continuous mission cycles

**Files:**
- Modify: `.mission/BACKLOG.json`, `.mission/PROGRESS.md`, `.mission/reports/*`
- Modify: application files only when a failing audit task has a reproducible defect.
- Create: evidence and playtest artifacts under `.mission/evidence/`.

- [ ] Execute each ready audit task through the supervisor.
- [ ] Fix defects with regression tests and independent validation.
- [ ] Run six isolated browser identities and three rule-system campaigns only when the application and environment support them.
- [ ] Repeat until acceptance criteria pass or the supervisor records a real external blocker.

