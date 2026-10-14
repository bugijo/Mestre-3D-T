"""Regression for an idle service with only exhausted legacy tasks."""
import tempfile
import unittest
from pathlib import Path
from orchestration.state import MissionStore
from orchestration.supervisor import Supervisor


class BlockedRegression(unittest.TestCase):
    def test_exhausted_legacy_task_plans_concrete_recovery_on_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            store = MissionStore(Path(directory))
            store.save_state({'status': 'blocked', 'current_task': None,
                              'last_event': 'blocked-tasks', 'no_progress': 0})
            store._atomic_write(store.root / 'BACKLOG.json', {'tasks': [{
                'id': 'simulator', 'status': 'blocked', 'attempts': 2, 'max_attempts': 2,
                'command': ['false'], 'on_failure': {
                    'id': 'diagnose-simulator', 'kind': 'qa',
                    'command': ['python3', '-c', 'print("diagnostic evidence")'],
                    'acceptance': {'exit_code': 0, 'log_contains': ['diagnostic evidence']},
                }}]})
            Supervisor(store).run_once()
            tasks = store._backlog()['tasks']
            self.assertTrue(any(t['id'] == 'diagnose-simulator' for t in tasks),
                            'Restart must reconcile concrete recovery, not poll blocked forever')

    def test_codex_text_is_not_proof_of_completion(self):
        from orchestration.validator import Validator
        self.assertFalse(Validator().validate({'exit_code': 0, 'changed': True,
                                               'kind': 'codex', 'checks': []})['approved'])
