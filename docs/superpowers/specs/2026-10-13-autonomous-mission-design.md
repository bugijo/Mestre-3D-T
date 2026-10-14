# Dungeon Keeper Alpha Autonomous Mission Design

## Goal

Provide a persistent, recoverable local mission runner for RPG Alpha that can execute bounded engineering and QA tasks from disk, preserve evidence, and never claim completion without independent validation.

## Scope and authority

The `codex/autonomous-mission` branch is the only branch modified by this mission. `alpha-online` remains the reference branch. The supervisor may edit only the current checkout, write mission artifacts, run named local commands, and invoke an explicitly configured Codex CLI executable. It must not push, merge, deploy, spend money, or use real user data.

The first operational slice is the supervisor and baseline audit. RPG rules, browser playtests, and campaign scoring are downstream backlog work and are only marked complete when their evidence exists.

## Architecture

`.mission/` is the source of truth. `BACKLOG.json` contains bounded tasks with dependencies and named verification commands. `STATE.json` records the current task, attempt, lifecycle state, heartbeat, and counters. The Python supervisor owns locking, atomic writes, checkpoints, watchdogs, retries, and completion decisions. Worker execution is isolated in a subprocess and receives a bounded task brief; worker prose cannot mark a task complete.

Each cycle has four steps: select one ready task, run the configured worker, run independent validators, and persist evidence plus the next action. A task may become `passed`, `failed`, `blocked`, or `retrying`. No-progress detection requires repeated cycles with no changed state, evidence, commit, or task status and then pauses the mission instead of looping forever.

## Persistence and recovery

All JSON writes use a temporary sibling followed by `os.replace`, and the state file includes a schema version. A lock file contains PID, host, and timestamp; stale locks are reclaimable only after the configured timeout. Every cycle writes a checkpoint before launching work and a result artifact after validation. On startup, incomplete tasks are recovered from the last checkpoint and never treated as passed.

The default service is a user-level systemd unit when systemd is available. Installing or enabling it is best-effort and recorded; the supervisor itself remains runnable with `python3 -m orchestration.supervisor`.

## Validation

Supervisor tests cover startup, task selection, atomic state, lock exclusivity, worker failure, timeout, retry limits, checkpoint recovery, corrupted state quarantine, no-progress pause, and validator approval/rejection. Project audit commands are captured as evidence and include the existing unit, typecheck, build, security, performance, LAN, and browser checks when their prerequisites are available.

## Operational limitations

The repository currently documents Node 18 in the environment while several locked dependencies require Node 20+. Those checks remain explicitly blocked until a compatible runtime is available; this is not converted into a pass. Supabase-backed and online tests require configured disposable credentials and are skipped with a recorded reason when absent. Physical-device accessibility and human playtesting remain outside automated evidence.

