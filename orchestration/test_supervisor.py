import json
import os
import tempfile
import unittest
from pathlib import Path

from orchestration.state import MissionStore, LockBusyError
from orchestration.supervisor import Supervisor
from orchestration.validator import Validator


class SupervisorCoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "BACKLOG.json").write_text(json.dumps({
            "tasks": [
                {"id": "ready", "title": "Ready", "status": "ready", "command": ["python3", "-c", "print('ok')"]},
                {"id": "blocked", "title": "Blocked", "status": "blocked", "command": ["false"]},
            ]
        }))
        self.store = MissionStore(self.root)

    def tearDown(self):
        self.tmp.cleanup()

    def test_atomic_state_and_task_selection(self):
        state = self.store.load_state()
        self.assertEqual(state["schema_version"], 1)
        self.assertEqual(self.store.select_task()["id"], "ready")
        state["counter"] = 3
        self.store.save_state(state)
        self.assertEqual(self.store.load_state()["counter"], 3)

    def test_lock_is_exclusive(self):
        first = self.store.lock()
        with self.assertRaises(LockBusyError):
            self.store.lock()
        first.release()
        self.store.lock().release()

    def test_validator_approval_and_rejection(self):
        validator = Validator()
        self.assertTrue(validator.validate({"exit_code": 0, "changed": True})["approved"])
        self.assertFalse(validator.validate({"exit_code": 0, "changed": False})["approved"])
        self.assertFalse(validator.validate({"exit_code": 1, "changed": True})["approved"])

    def test_run_once_marks_approved_task(self):
        result = Supervisor(self.store, worker_timeout=2).run_once()
        self.assertTrue(result["approved"])
        self.assertEqual(self.store.load_task("ready")["status"], "passed")

    def test_no_progress_pauses_after_limit(self):
        task = self.store.load_task("ready")
        task["command"] = ["python3", "-c", "pass"]
        self.store.update_task(task)
        supervisor = Supervisor(self.store, worker_timeout=2, no_progress_limit=1)
        first = supervisor.run_once()
        self.assertFalse(first["approved"])
        self.assertEqual(self.store.load_state()["status"], "paused")

    def test_blocked_backlog_cannot_be_reported_complete(self):
        task = self.store.load_task("ready")
        task["status"] = "blocked"
        self.store.update_task(task)
        result = Supervisor(self.store).run_once()
        self.assertFalse(result["approved"])
        self.assertEqual(self.store.load_state()["status"], "blocked")

    def test_recoverable_block_is_requeued_within_attempt_budget(self):
        task = self.store.load_task("ready")
        task.update({"status": "blocked", "auto_recover": True, "attempts": 1, "max_attempts": 2})
        self.store.update_task(task)
        result = Supervisor(self.store).run_once()
        self.assertTrue(result["approved"])
        self.assertEqual(self.store.load_task("ready")["status"], "passed")


if __name__ == "__main__":
    unittest.main()

