from __future__ import annotations

import subprocess
import time
from typing import Any

from .recovery import recover_state
from .state import MissionStore
from .validator import Validator


class Supervisor:
    def __init__(self, store: MissionStore, worker_timeout: float = 300, no_progress_limit: int = 3, validator: Validator | None = None):
        self.store = store
        self.worker_timeout = worker_timeout
        self.no_progress_limit = no_progress_limit
        self.validator = validator or Validator()

    def status(self) -> dict[str, Any]:
        return recover_state(self.store)

    def run_once(self) -> dict[str, Any]:
        with self.store.lock():
            state = recover_state(self.store)
            if state.get("status") == "paused":
                return {"approved": False, "reason": "paused"}
            self._refresh_recoverable_tasks()
            task = self.store.select_task()
            if task is None:
                backlog = self.store._backlog().get("tasks", [])
                blocked = [item for item in backlog if item.get("status") in {"blocked", "failed", "retrying"}]
                state.update({"status": "blocked" if blocked else "complete", "current_task": None, "last_event": "blocked-tasks" if blocked else "no-ready-tasks"})
                self.store.save_state(state)
                return {"approved": not blocked, "reason": "blocked-tasks" if blocked else "no-ready-tasks"}
            state.update({"status": "running", "current_task": task["id"], "attempt": task.get("attempts", 0) + 1})
            self.store.save_state(state)
            self.store.save_checkpoint(state)
            result = self._run_task(task)
            verdict = self.validator.validate(result)
            task["attempts"] = task.get("attempts", 0) + 1
            if verdict["approved"]:
                task["status"] = "passed"
                state["no_progress"] = 0
            else:
                state["no_progress"] = state.get("no_progress", 0) + 1
                task["status"] = "blocked" if task["attempts"] >= task.get("max_attempts", 3) else "retrying"
            self.store.update_task(task)
            if state["no_progress"] >= self.no_progress_limit:
                state["status"] = "paused"
            else:
                state["status"] = "idle"
            state["last_event"] = verdict["reason"]
            self.store.save_state(state)
            return {**result, **verdict, "task_id": task["id"]}

    def _refresh_recoverable_tasks(self) -> None:
        backlog = self.store._backlog()
        changed = False
        for task in backlog.get("tasks", []):
            if task.get("status") != "blocked" or not task.get("auto_recover"):
                continue
            if task.get("attempts", 0) < task.get("max_attempts", 3):
                task["status"] = "ready"
                task["last_recovery"] = time.time()
                changed = True
        if changed:
            self.store._atomic_write(self.store.root / "BACKLOG.json", backlog)

    def _run_task(self, task: dict[str, Any]) -> dict[str, Any]:
        started = time.time()
        try:
            completed = subprocess.run(task["command"], capture_output=True, text=True, timeout=self.worker_timeout)
            output = completed.stdout + completed.stderr
            output_path = self.store.logs / f"{task['id']}-{int(started)}.log"
            output_path.write_text(output)
            return {"exit_code": completed.returncode, "timed_out": False, "output_path": str(output_path), "changed": completed.returncode == 0 and bool(output.strip())}
        except subprocess.TimeoutExpired as error:
            output_path = self.store.logs / f"{task['id']}-{int(started)}.log"
            output_path.write_text((error.stdout or "") if isinstance(error.stdout, str) else "")
            return {"exit_code": None, "timed_out": True, "output_path": str(output_path), "changed": False}

    def pause(self) -> None:
        state = self.status()
        state["status"] = "paused"
        self.store.save_state(state)

    def resume(self) -> None:
        state = self.status()
        state["status"] = "idle"
        state["no_progress"] = 0
        self.store.save_state(state)


def main(argv: list[str] | None = None) -> int:
    import argparse
    import json
    from pathlib import Path

    parser = argparse.ArgumentParser(description="RPG Alpha persistent mission supervisor")
    parser.add_argument("command", choices=["once", "run", "status", "pause", "resume", "stop"])
    parser.add_argument("--mission-dir", default=".mission")
    parser.add_argument("--interval", type=float, default=30)
    parser.add_argument("--worker-timeout", type=float, default=300)
    args = parser.parse_args(argv)
    supervisor = Supervisor(MissionStore(Path(args.mission_dir)), worker_timeout=args.worker_timeout)
    if args.command == "once":
        print(json.dumps(supervisor.run_once(), indent=2))
    elif args.command == "status":
        print(json.dumps(supervisor.status(), indent=2))
    elif args.command == "pause":
        supervisor.pause()
    elif args.command == "resume":
        supervisor.resume()
    elif args.command == "stop":
        supervisor.pause()
    elif args.command == "run":
        while supervisor.status().get("status") not in {"complete", "paused"}:
            print(json.dumps(supervisor.run_once()))
            time.sleep(args.interval)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

