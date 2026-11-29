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
        scorecard = {'status':'completed', 'evaluation_type':'simulated',
                     'evaluation_method':'rubric based on linked browser interaction events', 'open_critical_high':0,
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

    def test_unattributed_scorecard_is_rejected_even_when_scores_are_nines(self):
        scorecard = {'status':'completed', 'open_critical_high':0,
                     'evaluations':[{'agent_id':f'p{i}', 'scores':{'fun':9}} for i in range(6)]}
        path = self.root / 'unattributed-scores.json'
        path.write_text(json.dumps(scorecard))
        result = Validator().validate({'exit_code':0, 'output_path':str(path)},
            {'kind':'qa', 'acceptance':{'exit_code':0, 'scorecards':[{'path':'unattributed-scores.json',
             'minimum_agents':6, 'categories':['fun'], 'minimum_score':9}]}}, self.root)
        self.assertFalse(result['approved'])
        self.assertIn('evaluation type', result['reason'])

    def test_24_cycle_terminal_playtest_gets_new_strategy_without_rewriting_history(self):
        tasks = [
            {'id':'playtest-round-1', 'status':'failed_terminal', 'attempts':2, 'max_attempts':2,
             'kind':'qa', 'command':['python3','-c','print("old failed run")'],
             'acceptance':{'exit_code':0}, 'round':1, 'system':'dnd5e'},
            {'id':'repair-playtest-round-1', 'status':'failed_terminal', 'attempts':1, 'max_attempts':1,
             'kind':'codex', 'generated':True, 'parent_task':'playtest-round-1',
             'prompt':'historic repair failed', 'validation_commands':[
                 {'kind':'qa','command':['false'],'acceptance':{'exit_code':0}}]},
            {'id':'playtest-round-2', 'status':'waiting_dependency', 'depends_on':['playtest-round-1'],
             'kind':'qa', 'command':['python3','-c','print("round2")'], 'acceptance':{'exit_code':0},
             'round':2, 'system':'dnd5e'},
        ]
        state = {'status':'failed', 'cycles':24, 'current_task':None, 'last_event':'no eligible task'}
        store = self.make_store(tasks, state)
        self.assertIsNone(select(reconcile(tasks, 1_000)))
        store._atomic_write(self.root / 'STATE.json', state)
        backlog = store._backlog()
        backlog['tasks'][0].setdefault('history', [{'at':1, 'from':'running', 'to':'failed_terminal', 'reason':'24-cycle fixture failure'}])
        original_history = json.loads(json.dumps(backlog['tasks'][0]['history']))
        backlog['tasks'][0]['recovery_plans'] = [{
            'strategy_id':'playtest-evidence-v2',
            'task':{'id':'implement-playtest-evidence-v2', 'kind':'qa', 'priority':1,
                    'command':['python3','-c','print("evidence contract implemented")'],
                    'acceptance':{'exit_code':0, 'log_contains':['evidence contract implemented']}},
            'revalidation':{'id':'revalidate-playtest-evidence-v2', 'kind':'qa',
                    'command':['python3','-c','print("PLAYTEST_EVIDENCE dnd5e round=1 agents=6")'],
                    'acceptance':{'exit_code':0, 'log_contains':['PLAYTEST_EVIDENCE dnd5e round=1 agents=6']},
                    'round':1, 'system':'dnd5e'},
        }]
        store._atomic_write(self.root / 'BACKLOG.json', backlog)
        supervisor = Supervisor(store)
        self.assertEqual(supervisor.run_once()['task_id'], 'implement-playtest-evidence-v2')
        self.assertEqual(store.load_task('playtest-round-1')['status'], 'failed_terminal')
        self.assertEqual(store.load_task('playtest-round-1')['history'], original_history)
        self.assertEqual(supervisor.run_once()['task_id'], 'revalidate-playtest-evidence-v2')
        self.assertEqual(store.load_task('playtest-round-1')['status'], 'completed')
        self.assertEqual(store.load_task('playtest-round-2')['status'], 'ready')
        self.assertEqual(store.load_state()['cycles'], 26)

    def test_playtest_interaction_evidence_requires_exact_six_agent_contract(self):
        payload = {'status':'interaction_evidence_collected', 'evidence_type':'synthetic_playtest_interaction',
                   'system':'dnd5e', 'round':1, 'transport':'local-lan-server',
                   'evaluation_status':'not_evaluated',
                   'participants':[{'agent_id':'master' if i == 0 else f'player-{i}', 'role':'master' if i == 0 else 'player',
                     'synthetic':True, 'isolated_context':True} for i in range(6)],
                   'events':[{'agent_id':'master' if i % 6 == 0 else f'player-{i % 6}', 'at':'2026-10-14T00:00:00Z', 'verified':True} for i in range(10)],
                   'observed':{'player_actions':[{'agent_id':f'player-{i+1}', 'action_id':f'action-{i}',
                     'server_event_id':f'event-{i}', 'payload':{'attributeId':'skill', 'total':15}} for i in range(5)]},
                   'errors':[], 'blockers':[],
                   'safety':{'synthetic_data_only':True, 'local_only':True}}
        path = self.root / 'playtest.json'
        path.write_text(json.dumps(payload))
        task = {'kind':'qa', 'system':'dnd5e', 'round':1,
                'acceptance':{'exit_code':0, 'playtest_evidence':[{'path':'playtest.json', 'minimum_events':10}]}}
        result = Validator().validate({'exit_code':0, 'output_path':str(path)}, task, self.root)
        self.assertTrue(result['approved'], result['reason'])
        payload['round'] = 2
        path.write_text(json.dumps(payload))
        self.assertFalse(Validator().validate({'exit_code':0}, task, self.root)['approved'])
        payload['round'] = 1
        payload['observed']['player_actions'].pop()
        path.write_text(json.dumps(payload))
        rejected = Validator().validate({'exit_code':0}, task, self.root)
        self.assertFalse(rejected['approved'])
        self.assertIn('one observed ruleset action', rejected['reason'])

    def test_executor_passes_explicit_playtest_round_to_browser_worker(self):
        from orchestration.executor import Executor
        store = MissionStore(self.root)
        store._atomic_write(self.root / 'BACKLOG.json', {'tasks': []})
        task = normalize({'id':'round-env', 'kind':'qa', 'run_id':'round-env-run', 'round':2,
                          'command':['python3','-c','import os; print(os.environ["PLAYTEST_ROUND"])'],
                          'acceptance':{'exit_code':0}})
        result = Executor(store, self.root, {'poll_seconds':.01}).run(task, lambda _: None)
        self.assertEqual(result['exit_code'], 0)
        self.assertIn('2', Path(result['output_path']).read_text())

    def test_harness_artifact_rejects_fallback_and_synthetic_score_fields(self):
        artifact = {'status':'completed', 'transport':'playwright-browser-fallback', 'agent_count':6,
                    'evaluations':[{'agent_id':f'p{i}', 'scores':{'rules':9}} for i in range(6)]}
        (self.root / 'harness.json').write_text(json.dumps(artifact))
        task = {'kind':'qa', 'acceptance':{'exit_code':0, 'artifact_json':[{
            'path':'harness.json', 'required_fields':{'status':'harness_verified',
            'transport':'local-lan-server', 'agent_count':6},
            'forbidden_fields':['evaluations', 'scores']}]}}
        result = Validator().validate({'exit_code':0}, task, self.root)
        self.assertFalse(result['approved'])
        self.assertIn('transport', result['reason'])
        self.assertIn('forbidden field', result['reason'])

    def test_campaign_scores_require_per_category_reasoned_evidence(self):
        scorecard = {'status':'completed', 'open_critical_high':0,
                     'evaluations':[{'agent_id':f'p{i}', 'scores':{'rules':9,'clarity':9}} for i in range(6)]}
        path = self.root / 'scores-without-reasons.json'
        path.write_text(json.dumps(scorecard))
        result = Validator().validate({'exit_code':0, 'output_path':str(path)},
             {'kind':'qa', 'acceptance':{'exit_code':0, 'scorecards':[{'path':'scores-without-reasons.json',
                'minimum_agents':6, 'categories':['rules','clarity'], 'minimum_score':9,
                'require_category_rationales':True}]}}, self.root)
        self.assertFalse(result['approved'])
        self.assertIn('missing category rationale', result['reason'])

    def test_result_claim_without_checks_never_passes(self):
        task = {'kind': 'codex', 'acceptance': {}}
        self.assertFalse(Validator().validate({'exit_code': 0, 'kind': 'codex', 'checks': []}, task)['approved'])

    def test_execution_plan_cannot_be_approved_without_persisted_plan(self):
        task = {'id':'cycle47-plan', 'kind':'codex', 'acceptance':{
            'require_changes':True,
            'execution_plan':{'path':'.mission/plans/round2.json', 'minimum_tasks':1}},
            'validation_commands':[{'kind':'qa','command':['true'],'acceptance':{'exit_code':0}}]}
        result = Validator().validate({'exit_code':0, 'changed_files':['.mission/PLAN.json'],
            'checks':[{'approved':True}]}, task, self.root)
        self.assertFalse(result['approved'])
        self.assertIn('execution plan', result['reason'].lower())

    def test_approved_plan_is_persisted_and_selectable_after_supervisor_restart(self):
        from orchestration.machine import normalize

        class PlanningExecutor:
            root = None

            def __init__(self, root):
                self.root = root
                self.calls = []

            def run(self, task, notify, timeout):
                self.calls.append(task['id'])
                output = self.root / f"{task['id']}-{len(self.calls)}.log"
                output.write_text('PLAN_TEST_OK\n')
                if task['id'] == 'cycle47-plan':
                    plan_path = self.root / '.mission/plans/round2.json'
                    plan_path.parent.mkdir(parents=True, exist_ok=True)
                    plan_path.write_text(json.dumps({'schema_version':1,
                        'generated_by_task':'cycle47-plan', 'tasks':[{
                            'id':'round2-real-task', 'kind':'qa', 'command':['true'],
                            'acceptance':{'exit_code':0, 'log_contains':['PLAN_TEST_OK']},
                            'max_attempts':1, 'depends_on':['cycle47-plan']}]}))
                    return {'exit_code':0, 'output_path':str(output),
                            'changed_files':['.mission/plans/round2.json'], 'started_at':time.time()-1}
                return {'exit_code':0, 'output_path':str(output), 'started_at':time.time()-1}

        mission = self.root / '.mission'
        store = MissionStore(mission)
        backlog_seed = [
            {'id':'cycle45-implement-explicit-agent-evaluation-and-round2-plan-v1',
             'kind':'codex', 'status':'completed', 'approved':True, 'attempts':1, 'max_attempts':1},
            *[{'id':f'playtest-{system}-round-1', 'kind':'qa', 'status':'failed_terminal',
               'system':system, 'round':1, 'attempts':2, 'max_attempts':2}
              for system in ('dnd', '3det', 'ordem')],
            *[{'id':f'playtest-{system}-round-2', 'kind':'qa', 'status':'waiting_dependency',
               'system':system, 'round':2, 'depends_on':[f'playtest-{system}-round-1'],
               'command':['true'], 'acceptance':{'exit_code':0}}
              for system in ('dnd', '3det', 'ordem')],
        ]
        planning = normalize({'id':'cycle47-plan', 'kind':'codex', 'role':'development',
            'prompt':'Create bounded executable plan', 'acceptance':{'require_changes':True,
                'execution_plan':{'path':'.mission/plans/round2.json', 'minimum_tasks':1}},
            'validation_commands':[{'kind':'qa','command':['true'],'acceptance':{'exit_code':0}}],
            'max_attempts':1})
        store._atomic_write(mission / 'BACKLOG.json', {'tasks':backlog_seed + [planning]})
        store._atomic_write(store.state_path, {'schema_version':2, 'cycles':47,
            'status':'recovering', 'current_task':None,
            'last_completed':'cycle45-implement-explicit-agent-evaluation-and-round2-plan-v1'})
        store._atomic_write(mission / 'CONFIG.json', {'workspace':str(self.root), 'models':{}})
        executor = PlanningExecutor(self.root)
        first = Supervisor(store, executor=executor).run_once()
        self.assertTrue(first['approved'], first['reason'])
        self.assertEqual(store.load_task('round2-real-task')['status'], 'ready')
        self.assertEqual(store.load_state()['cycles'], 48)
        self.assertEqual(store.load_task('cycle47-plan')['status'], 'completed')

        restarted = Supervisor(MissionStore(mission), executor=executor)
        self.assertEqual(restarted.status()['next_task'], 'round2-real-task')
        second = restarted.run_once()
        self.assertEqual(second['task_id'], 'round2-real-task')
        self.assertTrue(second['approved'], second['reason'])
        self.assertEqual(MissionStore(mission).load_task('round2-real-task')['status'], 'completed')

    def test_restart_imports_manifest_from_legacy_approved_cycle47_planner(self):
        class SuccessfulExecutor:
            def __init__(self, root):
                self.root = root
                self.calls = []

            def run(self, task, notify, timeout):
                self.calls.append(task['id'])
                output = self.root / f"{task['id']}.log"
                output.write_text('RECOVERED_PLAN_TASK_OK\n')
                return {'exit_code':0, 'output_path':str(output), 'started_at':time.time()-1}

        mission = self.root / '.mission'
        store = MissionStore(mission)
        planner = normalize({'id':'cycle45-implement-explicit-agent-evaluation-and-round2-plan-v1',
            'kind':'codex', 'status':'completed', 'attempts':1, 'max_attempts':1,
            'acceptance':{'require_changes':True,
                'execution_plan':{'path':'.mission/plans/round2.json', 'minimum_tasks':1}},
            'validation_commands':[{'kind':'qa','command':['true'],'acceptance':{'exit_code':0}}]})
        planner['result'] = {'approved':True, 'exit_code':0, 'changed_files':['.mission/PLAN.json'],
            'checks':[{'approved':True, 'exit_code':0}], 'started_at':time.time()-60}
        store._atomic_write(mission / 'BACKLOG.json', {'tasks':[planner]})
        store._atomic_write(store.state_path, {'schema_version':2, 'cycles':47, 'status':'failed',
            'current_task':None, 'last_completed':planner['id']})
        store._atomic_write(mission / 'CONFIG.json', {'workspace':str(self.root), 'models':{}})
        plan_path = self.root / '.mission/plans/round2.json'
        plan_path.parent.mkdir(parents=True, exist_ok=True)
        plan_path.write_text(json.dumps({'schema_version':1, 'generated_by_task':planner['id'],
            'tasks':[{'id':'cycle47-recovered-next-work', 'kind':'qa',
                      'command':['true'], 'acceptance':{'exit_code':0,
                          'log_contains':['RECOVERED_PLAN_TASK_OK']}, 'max_attempts':1}]}))

        executor = SuccessfulExecutor(self.root)
        result = Supervisor(store, executor=executor).run_once()
        self.assertEqual(result['task_id'], 'cycle47-recovered-next-work')
        self.assertTrue(result['approved'], result['reason'])
        self.assertEqual(executor.calls, ['cycle47-recovered-next-work'])
        self.assertEqual(store.load_task('cycle47-recovered-next-work')['status'], 'completed')

    def test_failed_independent_check_rejects_otherwise_green_qa_result(self):
        result = Validator().validate({'exit_code':0, 'checks':[{'approved':False, 'reason':'typecheck failed'}]},
                                      {'kind':'qa', 'acceptance':{'exit_code':0}})
        self.assertFalse(result['approved'])
        self.assertIn('independent validation commands failed', result['reason'])

    def test_models_are_explicit_and_codex_receives_them_as_flags(self):
        config = {'models': {'development': {'model': 'gpt-6-luna', 'reasoning': 'medium'}}}
        command, profile = codex_command({'role': 'development', 'prompt': 'small task'}, config, self.root)
        self.assertIn('gpt-6-luna', command)
        self.assertIn('-c', command)
        self.assertIn('--ask-for-approval', command)
        self.assertEqual(command[command.index('--ask-for-approval') + 1], 'never')
        self.assertLess(command.index('--ask-for-approval'), command.index('exec'))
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

    def test_commit_normalizes_new_tasks_before_progress_projection(self):
        store = MissionStore(self.root)
        state = {'status':'recovering', 'cycles':0, 'current_task':None}
        backlog = {'tasks':[{'id':'new-task', 'kind':'qa',
                             'command':['python3','-c','pass'], 'acceptance':{'exit_code':0}}]}
        with store.lock():
            store.commit(state, backlog, {'type':'queued'})
        self.assertEqual(store.load_task('new-task')['status'], 'ready')
        self.assertTrue((self.root / 'PROGRESS.md').is_file())

    def test_progress_never_equates_interaction_evidence_with_campaign_approval(self):
        store = self.make_store([{'id':'interaction', 'status':'completed', 'system':'dnd5e', 'round':1,
                                  'interaction_evidence_only':True,
                                  'required_evidence':['evidence.json']}])
        state = {'status':'recovering', 'cycles':1, 'current_task':None}
        with store.lock():
            store.commit(state, store._backlog())
        report = (self.root / 'PROGRESS.md').read_text()
        self.assertIn('Nenhuma rodada aprovada ainda', report)
        self.assertIn('não são avaliações de qualidade', report)
        self.assertIn('interaction', report)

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

    def test_failed_codex_task_with_checks_gets_bounded_repair_and_qa_revalidation(self):
        tasks = [normalize({'id':'harness', 'kind':'codex', 'role':'development',
                            'status':'failed_terminal', 'prompt':'Build a six-agent harness',
                            'acceptance':{'require_changes':True},
                            'validation_commands':[{'kind':'qa','command':['true'],
                                                   'acceptance':{'exit_code':0}},],
                            'required_evidence':['harness.json'], 'change_paths':['tests/*playtest*']})]
        reconcile(tasks, 0)
        repair = next(t for t in tasks if t['id']=='repair-harness')
        self.assertEqual(repair['kind'], 'codex')
        self.assertEqual(repair['max_attempts'], 1)
        self.assertEqual(repair['required_evidence'], ['harness.json'])
        self.assertIn('Build a six-agent harness', repair['prompt'])
        repair['status'] = 'completed'
        reconcile(tasks, 0)
        validation = next(t for t in tasks if t['id']=='revalidate-harness')
        self.assertEqual(validation['kind'], 'qa')
        self.assertEqual(validation['status'], 'ready')
        self.assertEqual(validation['revalidates'], 'harness')
        self.assertFalse(validation['acceptance']['fresh_evidence'])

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
