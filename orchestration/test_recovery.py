import json
import tempfile
import unittest
from pathlib import Path

from orchestration.recovery import recover_state
from orchestration.state import MissionStore
from orchestration.supervisor import Supervisor


class RecoveryTests(unittest.TestCase):
    def test_timeout_is_rejected_and_retry_is_bounded(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "BACKLOG.json").write_text(json.dumps({"tasks": [{
                "id": "slow", "title": "Slow", "status": "ready",
                "command": ["python3", "-c", "import time; time.sleep(10)"],
                "max_attempts": 1,
                "idle_seconds": 0.05,
                "diagnostic_grace_seconds": 0.01,
                "acceptance": {"exit_code": 0},
            }]}))
            store = MissionStore(root)
            result = Supervisor(store, worker_timeout=0.05).run_once()
            self.assertFalse(result["approved"])
            self.assertEqual(store.load_task("slow")["status"], "failed_terminal")

    def test_corrupt_state_is_quarantined_and_checkpoint_restored(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            store = MissionStore(root)
            state = store.load_state()
            state["status"] = "running"
            store.save_checkpoint(state)
            (root / "STATE.json").write_text("{bad")
            recovered = store.recover()[0]
            self.assertEqual(recovered["status"], "running")
            self.assertTrue(list(root.glob("STATE.json.corrupt-*")))


if __name__ == "__main__":
    unittest.main()

