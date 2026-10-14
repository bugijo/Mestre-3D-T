import json
import os
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from orchestration.executor import alive, codex_command, identity
from orchestration.machine import normalize, transition
from orchestration.planner import reconcile, select
from orchestration.state import LockBusyError, MissionStore
from orchestration.supervisor import Supervisor
from orchestration.validator import Validator


class SchedulerV2Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def make_store(self, tasks, state=None):
        store = MissionStore(self.root)
        store._atomic_write(self.root / 'BACKLOG.json', {'tasks': tasks})
        if state:
            store._atomic_write(store.state_path, state)
        return store

    def test_active_process_is_not_confused_with_dead_process(self):
        worker = {'pid': os.getpid(), 'identity': identity(os.getpid())}
        self.assertTrue(alive(worker))
        self.assertFalse(alive({'pid': 2147483646, 'identity': {'pid': 2147483646}}))

    def test_single_lease_blocks_duplicate_scheduler(self):
        store = self.make_store([])
        lock = store.lock()
        with self.assertRaises(LockBusyError):
            store.lock()
        lock.release()
        store.lock().release()

    def test_dependencies_and_eligible_independent_work(self):
        tasks = [normalize({'id': 'first', 'status': 'completed'}),
                 normalize({'id': 'waiting', 'depends_on': ['later']}),
                 normalize({'id': 'later', 'status': 'completed'}),
                 normalize({'id': 'independent'})]
        reconcile(tasks, 0)
        self.assertEqual(select(tasks)['id'], 'waiting')
        self.assertEqual(next(t for t in tasks if t['id'] == 'waiting')['status'], 'ready')

    def test_dependency_cycle_and_missing_dependency_fail_closed(self):
        tasks = [{'id': 'a', 'depends_on': ['b']}, {'id': 'b', 'depends_on': ['a']},
                 {'id': 'c', 'depends_on': ['missing']}]
        reconcile(tasks, 0)
        self.assertTrue(all(t['status'] == 'failed_terminal' for t in tasks))
        self.assertIsNone(select(tasks))

    def test_duplicate_ids_rejected(self):
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            reconcile([{'id': 'x'}, {'id': 'x'}], 0)

    def test_invalid_transition_rejected(self):
        with self.assertRaisesRegex(ValueError, 'Invalid transition'):
            transition(normalize({'id': 'x', 'status': 'completed'}), 'ready', 'retry')

    def test_ready_task_runs_and_persists_terminal_state(self):
        store = self.make_store([{'id': 'qa', 'command': ['python3', '-c', 'print("done")'],
                                  'acceptance': {'exit_code': 0}}])
        result = Supervisor(store).run_once()
        self.assertTrue(result['approved'])
        self.assertEqual(store.load_task('qa')['status'], 'completed')
        self.assertEqual(store.load_state()['last_completed'], 'qa')

    def test_legacy_blocked_state_generates_only_concrete_recovery(self):
        store = self.make_store([{'id': 'lost', 'status': 'blocked', 'attempts': 2, 'max_attempts': 2,
                                  'command': ['false'], 'on_failure': {
                                      'id': 'inspect', 'command': ['python3', '-c', 'print("inspection")'],
                                      'acceptance': {'exit_code': 0, 'log_contains': ['inspection']}}}],
                                {'schema_version': 1, 'status': 'blocked', 'current_task': None,
                                 'last_event': 'blocked-tasks', 'no_progress': 0})
        result = Supervisor(store).run_once()
        self.assertEqual(result['task_id'], 'inspect')
        self.assertEqual(store.load_task('lost')['status'], 'failed_terminal')
        self.assertEqual(store.load_task('inspect')['status'], 'completed')

    def test_two_independent_tasks_run_in_separate_cycles(self):
        store = self.make_store([{'id': x, 'command': ['python3', '-c', f'print("{x}")'],
                                  'acceptance': {'exit_code': 0}} for x in ('one', 'two')])
        self.assertEqual(Supervisor(store).run_once()['task_id'], 'one')
        self.assertEqual(Supervisor(store).run_once()['task_id'], 'two')

    def test_dependents_unblock_after_prerequisite_completion(self):
        store = self.make_store([{'id': 'a', 'command': ['python3', '-c', 'print(1)'],
                                  'acceptance': {'exit_code': 0}},
                                 {'id': 'b', 'depends_on': ['a'], 'command': ['python3', '-c', 'print(2)'],
                                  'acceptance': {'exit_code': 0}}])
        sup = Supervisor(store)
        self.assertEqual(sup.run_once()['task_id'], 'a')
        self.assertEqual(store.load_task('b')['status'], 'ready')
        self.assertEqual(sup.run_once()['task_id'], 'b')

    def test_failed_task_schedules_bounded_retry_with_delay(self):
        store = self.make_store([{'id': 'flaky', 'retry_safe': True, 'retry_delay_seconds': 100,
                                  'command': ['false'], 'max_attempts': 2, 'acceptance': {'exit_code': 0}}])
        Supervisor(store).run_once()
        task = store.load_task('flaky')
        self.assertEqual(task['status'], 'retry_scheduled')
        self.assertIsNotNone(select(reconcile([task], 0))) if task.get('retry_at', 0) == 0 else self.assertEqual(task['attempts'], 1)

    def test_retry_repeated_without_progress_becomes_terminal(self):
        store = self.make_store([{'id': 'flaky', 'retry_safe': True, 'retry_delay_seconds': 0,
                                  'command': ['false'], 'max_attempts': 3, 'acceptance': {'exit_code': 0}}])
        sup = Supervisor(store)
        sup.run_once()
        sup.run_once()
        task = store.load_task('flaky')
        self.assertEqual(task['status'], 'failed_terminal')
        self.assertEqual(task['attempts'], 2)  # Identical failure reason is not repeated indefinitely.

    def test_worker_disappearance_is_not_silently_replayed(self):
        store = self.make_store([{'id': 'unsafe', 'status': 'running', 'run_id': 'r1', 'attempts': 1,
                                  'max_attempts': 3, 'retry_safe': False, 'command': ['python3', '-c', 'pass'],
                                  'acceptance': {'exit_code': 0}, 'worker': {'pid': 2147483646,
                                  'identity': {'pid': 2147483646}}}],
                                {'status': 'running', 'current_task': 'unsafe', 'worker': {'pid': 2147483646,
                                  'identity': {'pid': 2147483646}}})
        Supervisor(store).run_once()
        self.assertEqual(store.load_task('unsafe')['status'], 'awaiting_human')

    def test_supervisor_restart_recognizes_cpu_progress_without_log_output(self):
        store = self.make_store([])
        proc = subprocess.Popen(['python3', '-c', 'while True: pass'], start_new_session=True,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            time.sleep(.05)
            worker = {'pid': proc.pid, 'identity': identity(proc.pid), 'started_at': time.time() - 20,
                      'last_activity_at': time.time() - 20, 'last_size': 0, 'cpu_ticks': 0,
                      'run_id': 'cpu-worker', 'log_path': str(self.root / 'worker.log')}
            task = normalize({'id': 'running', 'status': 'running', 'run_id': 'cpu-worker',
                              'attempts': 1, 'worker': worker, 'idle_seconds': 1,
                              'diagnostic_grace_seconds': 1, 'command': ['true']})
            store._atomic_write(self.root / 'BACKLOG.json', {'tasks': [task]})
            store._atomic_write(store.state_path, {'status': 'running', 'cycles': 1,
                                                    'current_task': 'running', 'worker': worker})
            result = Supervisor(store).run_once()
            persisted = store.load_task('running')['worker']
            self.assertFalse(result['approved'])
            self.assertEqual(result['reason'], 'monitoring surviving worker')
            self.assertGreater(persisted['cpu_ticks'], 0)
            self.assertGreater(persisted['last_activity_at'], time.time() - 2)
        finally:
            proc.terminate()
            proc.wait(timeout=2)

    def test_long_but_active_worker_is_not_killed_by_wall_clock_limit(self):
        from orchestration.executor import Executor
        store = MissionStore(self.root)
        store._atomic_write(self.root / 'BACKLOG.json', {'tasks': []})
        task = normalize({'id':'active', 'kind':'qa', 'run_id':'active-run',
                          'command':['python3','-c','import time; print("started", flush=True); time.sleep(.15)'],
                          'idle_seconds':.5, 'acceptance':{'exit_code':0}})
        result = Executor(store, self.root, {'poll_seconds':.01}).run(task, lambda _: None, idle_seconds=.01)
        self.assertEqual(result['exit_code'], 0)
        self.assertFalse(result['timed_out'])

    def test_cpu_progress_resets_inactivity_watchdog_without_output(self):
        from orchestration.executor import Executor
        store = MissionStore(self.root)
        store._atomic_write(self.root / 'BACKLOG.json', {'tasks': []})
        task = normalize({'id':'cpu-active', 'kind':'qa', 'run_id':'cpu-active-run',
                          'command':['python3','-c','import time; end=time.time()+.3; x=0\nwhile time.time()<end: x+=1'],
                          'idle_seconds':.05, 'diagnostic_grace_seconds':.05,
                          'acceptance':{'exit_code':0}})
        result = Executor(store, self.root, {'poll_seconds':.01}).run(task, lambda _: None)
        self.assertEqual(result['exit_code'], 0)
        self.assertFalse(result['timed_out'])

    def test_playtest_scores_require_six_distinct_agents_and_every_category(self):
        scorecard = {'status':'completed', 'open_critical_high':0,
                     'evaluations':[{'agent_id':f'p{i}', 'scores':{'fun':9,'clarity':9}} for i in range(6)]}
        path = self.root / 'scores.json'
        path.write_text(json.dumps(scorecard))
        result = Validator().validate({'exit_code':0, 'output_path':str(path)},
             {'kind':'qa', 'acceptance':{'exit_code':0, 'scorecards':[{'path':'scores.json',
                'minimum_agents':6, 'categories':['fun','clarity'], 'minimum_score':9}]}}, self.root)
        self.assertTrue(result['approved'], result['reason'])
        scorecard['evaluations'][2]['scores']['fun'] = 8
        path.write_text(json.dumps(scorecard))
        result = Validator().validate({'exit_code':0, 'output_path':str(path)},
             {'kind':'qa', 'acceptance':{'exit_code':0, 'scorecards':[{'path':'scores.json',
                'minimum_agents':6, 'categories':['fun','clarity'], 'minimum_score':9}]}}, self.root)
        self.assertFalse(result['approved'])

    def test_result_claim_without_checks_never_passes(self):
        task = {'kind': 'codex', 'acceptance': {}}
        self.assertFalse(Validator().validate({'exit_code': 0, 'kind': 'codex', 'checks': []}, task)['approved'])

    def test_models_are_explicit_and_codex_receives_them_as_flags(self):
        config = {'models': {'development': {'model': 'gpt-6-luna', 'reasoning': 'medium'}}}
        command, profile = codex_command({'role': 'development', 'prompt': 'small task'}, config, self.root)
        self.assertIn('gpt-6-luna', command)
        self.assertIn('-c', command)
        self.assertEqual(profile['reasoning'], 'medium')
        with self.assertRaisesRegex(ValueError, 'Architect requires'):
            codex_command({'role': 'architect', 'prompt': 'task'}, config, self.root)

    def test_interrupted_transaction_replays_state_and_backlog_together(self):
        store = self.make_store([])
        transaction = {'state': {'status': 'running', 'cycles': 4}, 'backlog': {'schema_version': 2, 'tasks': [
            {'id': 'x', 'status': 'ready'}]}, 'event': {'type': 'test'}}
        store._atomic_write(self.root / 'transaction.json', transaction)
        (self.root / 'STATE.json').write_text('{broken')
        state, backlog = store.recover()
        self.assertEqual(state['cycles'], 4)
        self.assertEqual(backlog['tasks'][0]['id'], 'x')
        self.assertFalse((self.root / 'transaction.json').exists())

    def test_global_state_transition_rejects_invalid_completion(self):
        store = self.make_store([])
        supervisor = Supervisor(store)
        store.save_state({'status':'completed', 'cycles':0})
        state = {'status':'failed', 'cycles':0}
        with self.assertRaisesRegex(ValueError, 'Invalid mission transition'):
            supervisor._commit(state, {'tasks':[]})

    def test_empty_backlog_reports_completed_without_invented_tasks(self):
        store = self.make_store([])
        result = Supervisor(store).run_once()
        self.assertEqual(result['reason'], 'completed')
        self.assertEqual(store._backlog()['tasks'], [])

    def test_superseded_legacy_blocks_do_not_mask_required_mission_state(self):
        tasks = [normalize({'id':'old', 'status':'failed_terminal', 'required_for_mission':False}),
                 normalize({'id':'new', 'status':'ready', 'required_for_mission':True})]
        self.assertEqual(select(tasks)['id'], 'new')

    def test_failed_qa_gets_bounded_repair_and_revalidation_then_parent_is_approved(self):
        tasks = [normalize({'id':'playtest-dnd-round-1', 'kind':'qa', 'system':'dnd5e', 'round':1,
                            'status':'failed_terminal', 'command':['true'],
                            'acceptance':{'exit_code':0, 'scorecards':[{'path':'score.json'}]},
                            'resources':['src'], 'change_paths':['src/*.ts']})]
        reconcile(tasks, 0)
        repair = next(t for t in tasks if t['id'] == 'repair-playtest-dnd-round-1')
        self.assertEqual(repair['kind'], 'codex')
        self.assertEqual(repair['max_attempts'], 1)
        self.assertIn('recovery', repair['prompt'].lower())
        repair['status'] = 'completed'
        reconcile(tasks, 0)
        validation = next(t for t in tasks if t['id'] == 'revalidate-playtest-dnd-round-1')
        self.assertEqual(validation['status'], 'ready')
        self.assertEqual(validation['revalidates'], 'playtest-dnd-round-1')
        store = self.make_store(tasks)
        supervisor = Supervisor(store)
        state = {'status':'running', 'cycles':3}
        supervisor._approve_revalidated_parent(tasks, validation,
                                                {'approved':True,'reason':'scores independently verified'}, state)
        parent = next(t for t in tasks if t['id'] == 'playtest-dnd-round-1')
        self.assertEqual(parent['status'], 'completed')
        self.assertEqual(parent['result']['reason'], 'scores independently verified')

    def test_legacy_pass_without_receipt_is_not_migrated_to_approved(self):
        task = normalize({'id':'old', 'status':'passed'})
        self.assertEqual(task['status'], 'failed_terminal')
        self.assertIn('no validator receipt', task['history'][0]['reason'])

    def test_human_block_is_waiting_external(self):
        store = self.make_store([{'id': 'human', 'status': 'awaiting_human', 'reason': 'missing consent'}])
        self.assertEqual(Supervisor(store).run_once()['reason'], 'waiting_external')

    def test_status_distinguishes_service_execution_and_useful_progress(self):
        store = self.make_store([])
        store._atomic_write(store.state_path, {'status': 'running', 'last_useful_at': 1,
                                               'worker': {'pid': 2147483646, 'identity': {'pid': 2147483646}}})
        with patch('orchestration.supervisor.subprocess.run') as run:
            run.return_value.stdout = 'active'
            status = Supervisor(store).status()
        self.assertEqual(status['service'], 'active')
        self.assertFalse(status['execution_active'])
        self.assertGreater(status['seconds_since_useful'], 1)


if __name__ == '__main__':
    unittest.main()
