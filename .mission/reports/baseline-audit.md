# Baseline audit — 2026-10-13

## Checkout and runtime

- Branch: `codex/autonomous-mission`, based on `alpha-online` at commit `6bad6cc`.
- Python: 3.12.3.
- Node: v18.19.1.
- Codex CLI: `codex-cli 0.144.3` is installed.
- Dependencies installed with `npm ci`; npm reported 33 audit findings (19 high, 2 critical) and multiple Node 20+ engine requirements.

## Supervisor evidence

- Core and recovery tests: 8 passed.
- Covered: atomic writes, exclusive lock, checkpoint recovery, corrupt state quarantine, timeout, bounded retry, validator rejection, no-progress pause, and blocked backlog not being reported complete.
- User service: `rpg-alpha-supervisor.service`, systemd user unit, currently active with an independent PID.
- Current mission state: `blocked`, because application checks and the three required rule-system playtests have unresolved prerequisites.
- Scheduled backlog: baseline tests, security audit, virtual-table audit, and the three playtest tasks remain recorded in `BACKLOG.json`.

## Application checks

| Check | Result | Evidence |
|---|---|---|
| TypeScript typecheck | PASS | `.mission/logs/baseline-typecheck-*.log` |
| Production build | PASS | `.mission/logs/baseline-build-*.log` |
| Existing Vitest suite | BLOCKED/FAIL | Node 18 + jsdom/webidl-conversions worker startup error |
| Security suite | BLOCKED/FAIL | Same Node 18 + jsdom worker startup error |
| Existing virtual-table simulation | FAIL | WebSocket target `192.168.3.113:4173` refused; no server was running |

## Codex invocation check

The CLI was invoked with `codex exec --ephemeral -s read-only`. The binary started, but the run timed out after the local Codex auth layer reported `AuthorizationRequired` and token refresh failure. Therefore the supervisor can locate and launch the CLI, but an authenticated engineering worker is currently blocked.

## Honest status

No RPG campaign is marked approved. No 9/10 score is claimed. No public deploy, paid service, real account, or JEV spend was used. Physical-device accessibility and human playtesting remain unvalidated.

