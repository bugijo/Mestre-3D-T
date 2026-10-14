from __future__ import annotations

import json
import os
import socket
import time
from pathlib import Path
from typing import Any


class LockBusyError(RuntimeError):
    pass


class MissionLock:
    def __init__(self, path: Path, stale_after: float = 3600):
        self.path = path
        self.stale_after = stale_after
        self.held = False

    def acquire(self) -> "MissionLock":
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"pid": os.getpid(), "host": socket.gethostname(), "created_at": time.time()}
        try:
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            try:
                current = json.loads(self.path.read_text())
                stale = time.time() - float(current.get("created_at", 0)) > self.stale_after
            except (OSError, ValueError, TypeError):
                stale = True
            if stale:
                self.path.unlink(missing_ok=True)
                return self.acquire()
            raise LockBusyError(f"mission lock held: {self.path}")
        with os.fdopen(fd, "w") as stream:
            json.dump(payload, stream)
        self.held = True
        return self

    def release(self) -> None:
        if self.held:
            self.path.unlink(missing_ok=True)
            self.held = False

    def __enter__(self) -> "MissionLock":
        return self if self.held else self.acquire()

    def __exit__(self, *_: Any) -> None:
        self.release()


class MissionStore:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.checkpoints = self.root / "checkpoints"
        self.logs = self.root / "logs"
        self.evidence = self.root / "evidence"
        for directory in (self.checkpoints, self.logs, self.evidence):
            directory.mkdir(exist_ok=True)

    @property
    def state_path(self) -> Path:
        return self.root / "STATE.json"

    def _read_json(self, path: Path, default: Any) -> Any:
        if not path.exists():
            return default
        return json.loads(path.read_text())

    def _atomic_write(self, path: Path, value: Any) -> None:
        temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
        temporary.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n")
        os.replace(temporary, path)

    def load_state(self) -> dict[str, Any]:
        return self._read_json(self.state_path, {
            "schema_version": 1, "status": "idle", "current_task": None,
            "attempt": 0, "no_progress": 0, "last_event": None,
        })

    def save_state(self, state: dict[str, Any]) -> None:
        state = dict(state)
        state.setdefault("schema_version", 1)
        state["updated_at"] = time.time()
        self._atomic_write(self.state_path, state)

    def _backlog(self) -> dict[str, Any]:
        return self._read_json(self.root / "BACKLOG.json", {"tasks": []})

    def select_task(self) -> dict[str, Any] | None:
        tasks = self._backlog().get("tasks", [])
        done = {task["id"] for task in tasks if task.get("status") == "passed"}
        for task in tasks:
            if task.get("status") not in {"ready", "retrying"}:
                continue
            if all(dep in done for dep in task.get("depends_on", [])):
                return dict(task)
        return None

    def load_task(self, task_id: str) -> dict[str, Any]:
        return next(task for task in self._backlog()["tasks"] if task["id"] == task_id)

    def update_task(self, updated: dict[str, Any]) -> None:
        backlog = self._backlog()
        backlog["tasks"] = [updated if task["id"] == updated["id"] else task for task in backlog["tasks"]]
        self._atomic_write(self.root / "BACKLOG.json", backlog)

    def lock(self, stale_after: float = 3600) -> MissionLock:
        return MissionLock(self.root / "supervisor.lock", stale_after).acquire()

    def save_checkpoint(self, state: dict[str, Any]) -> Path:
        target = self.checkpoints / f"checkpoint-{int(time.time() * 1000)}.json"
        self._atomic_write(target, state)
        self._atomic_write(self.checkpoints / "latest.json", state)
        return target

