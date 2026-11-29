from __future__ import annotations
import json
from pathlib import Path
import subprocess
import time
import uuid
from copy import deepcopy

from .state import MissionStore, LockBusyError
from .machine import GLOBAL_EDGES, GLOBAL_STATES, approve_revalidation, normalize, transition
from .planner import reconcile, select
from .executor import Executor, alive, cpu_ticks, fingerprints
from .validator import Validator


class Supervisor:
    def __init__(self, store, worker_timeout=600, no_progress_limit=3, validator=None, executor=None):
        self.store = store
        self.worker_timeout = worker_timeout  # Compatibility: now INACTIVITY, never total duration.
        self.validator = validator or Validator()
        self.config = store._read_json(store.root / 'CONFIG.json', {})
        self.root = Path(self.config.get('workspace', Path.cwd()))
        self.executor = executor or Executor(store, self.root, self.config)

    def status(self):
        state = self.store.load_state()
        tasks = self.store._backlog()['tasks']
        worker = state.get('worker')
        try:
            service = subprocess.run(['systemctl', '--user', 'is-active', 'rpg-alpha-supervisor.service'],
                                     capture_output=True, text=True, timeout=3).stdout.strip()
            commits = subprocess.run(['git', 'log', '-3', '--format=%h %s'], cwd=self.root,
                                     capture_output=True, text=True, timeout=3).stdout.splitlines()
        except (OSError, subprocess.TimeoutExpired):
            service, commits = 'unavailable', []
        mission_tasks = [t for t in tasks if t.get('required_for_mission', True)]
        completed = [t for t in mission_tasks if t['status'] == 'completed']
        return {**state, 'service': service or 'unavailable', 'execution_active': alive(worker),
                'worker_elapsed_seconds': time.time() - worker['started_at'] if worker and worker.get('started_at') else None,
                'seconds_since_activity': time.time() - worker['last_activity_at'] if worker and worker.get('last_activity_at') else None,
                'seconds_since_useful': time.time() - state['last_useful_at'] if state.get('last_useful_at') else None,
                'next_task': (select(mission_tasks) or {}).get('id'),
                'failures': sum(t['status'] == 'failed_terminal' for t in mission_tasks),
                'technical_blocks': [t['id'] for t in mission_tasks if t['status'] == 'failed_terminal'],
                'waiting_on_dependencies': [t['id'] for t in mission_tasks if t['status'] == 'waiting_dependency'],
                'external_blocks': [t['id'] for t in mission_tasks if t['status'] == 'awaiting_human'],
                'tests_passed': sum(t.get('result', {}).get('tests_passed', 0) for t in completed),
                'systems': {s: [{'id': t['id'], 'status': t['status']} for t in mission_tasks if t.get('system') == s]
                            for s in ('dnd5e', '3det-victory', 'ordem-compatible')},
                'commits': commits, 'models': self.config.get('models', {})}

    def _commit(self, state, backlog, event=None):
        if state['status'] not in GLOBAL_STATES:
            raise ValueError(f"Invalid mission state: {state['status']}")
        current = self.store.load_state().get('status', 'recovering')
        current = {'idle': 'recovering', 'blocked': 'recovering', 'paused': 'waiting_external'}.get(current, current)
        if state['status'] not in GLOBAL_EDGES.get(current, set()):
            raise ValueError(f"Invalid mission transition: {current} -> {state['status']}")
        self.store.commit(state, backlog, event)

    def _persist_execution_plan(self, task, state, backlog, verdict):
        """Atomically complete the planner with its manifest, then prove reload selection."""
        contract = task.get('acceptance', {}).get('execution_plan')
        if not contract:
            return state, backlog, None
        plan_path = self.root / contract['path']
        plan = json.loads(plan_path.read_text())
        additions = deepcopy(plan['tasks'])
        existing_ids = {item['id'] for item in backlog['tasks']}
        if any(item['id'] in existing_ids for item in additions):
            raise ValueError('execution plan contains task IDs already present in the backlog')
        merged = deepcopy(backlog)
        merged['tasks'].extend(additions)
        committed_state = deepcopy(state)
        completed_planner = next(item for item in merged['tasks'] if item['id'] == task['id'])
        self._finish(completed_planner, verdict, committed_state)
        committed_state.update(status='recovering', current_task=None, worker=None,
                               last_event='execution plan persisted and selected')
        reconcile(merged['tasks'], time.time(), self.config.get('max_generated_tasks', 24))
        planned_ids = {item['id'] for item in additions}
        candidate = select(merged['tasks'])
        if not candidate or candidate['id'] not in planned_ids:
            raise ValueError('execution plan has no executable task after dependency reconciliation')

        # The worker's direct edits to BACKLOG.json are intentionally not trusted.
        # Planner completion and imported tasks share one write-ahead transaction.
        self._commit(committed_state, merged, {'type':'execution_plan_persisted',
                                     'task_id':task['id'], 'planned_task_ids':sorted(planned_ids)})
        state, persisted = self.store.recover()
        reconcile(persisted['tasks'], time.time(), self.config.get('max_generated_tasks', 24))
        selected = select(persisted['tasks'])
        persisted_planner = next(item for item in persisted['tasks'] if item['id'] == task['id'])
        if (persisted_planner['status'] != 'completed' or not selected or
                selected['id'] not in planned_ids):
            raise ValueError('reloaded backlog does not select a task from the accepted execution plan')
        return state, persisted, selected['id']

    def _recover_orphaned_execution_plans(self, state, backlog):
        """Salvage a validated plan left by a supervisor predating plan transactions."""
        for planner in backlog['tasks']:
            contract = planner.get('acceptance', {}).get('execution_plan')
            result = planner.get('result') or {}
            if planner.get('status') != 'completed' or not result.get('approved') or not contract:
                continue
            try:
                plan = json.loads((self.root / contract['path']).read_text())
                additions = plan['tasks']
                planned_ids = {item['id'] for item in additions}
                existing_ids = {item['id'] for item in backlog['tasks']}
                if planned_ids.issubset(existing_ids):
                    continue  # Idempotent after a completed import.
                if planned_ids.intersection(existing_ids):
                    raise ValueError('partially imported plan has conflicting task IDs')
                verified = self.validator.validate(result, planner, self.root,
                                                   backlog=backlog['tasks'])
                if not verified.get('approved'):
                    raise ValueError(f"legacy plan failed current acceptance: {verified['reason']}")
                merged = deepcopy(backlog)
                merged['tasks'].extend(deepcopy(additions))
                reconcile(merged['tasks'], time.time(), self.config.get('max_generated_tasks', 24))
                selected = select(merged['tasks'])
                if not selected or selected['id'] not in planned_ids:
                    raise ValueError('legacy plan has no selectable task after dependency resolution')
                self._commit(state, merged, {'type':'execution_plan_recovered',
                    'task_id':planner['id'], 'planned_task_ids':sorted(planned_ids)})
                return self.store.recover()
            except (OSError, ValueError, KeyError, TypeError) as error:
                receipt = self.store.evidence / f"{planner['id']}-orphan-plan-recovery.json"
                self.store._atomic_write(receipt, {'task_id':planner['id'], 'approved':False,
                    'reason':str(error), 'at':time.time()})
        return state, backlog

    def run_once(self):
        with self.store.lock():
            state, backlog = self.store.recover()
            state, backlog = self._recover_orphaned_execution_plans(state, backlog)
            before_state = deepcopy(state)
            before_backlog = json.dumps(backlog, sort_keys=True)
            state['status'] = 'recovering'
            tasks = backlog['tasks']
            for task in tasks:
                normalize(task)
            reconcile(tasks, time.time(), self.config.get('max_generated_tasks', 24))
            if state != before_state or json.dumps(backlog, sort_keys=True) != before_backlog:
                self._commit(state, backlog, {'type':'reconciled'})
            # A supervisor restart must never overlap a surviving writer.
            for task in tasks:
                if task['status'] != 'running':
                    continue
                if alive(task.get('worker')):
                    worker = task['worker']
                    log = Path(worker.get('log_path', ''))
                    size = log.stat().st_size if log.is_file() else 0
                    previous_size = worker.get('last_size', 0)
                    current_cpu = cpu_ticks(worker['pid'])
                    previous_cpu = worker.get('cpu_ticks', current_cpu)
                    current_files = fingerprints(self.executor.root, task.get('change_paths', []))
                    previous_files = worker.get('fingerprints', current_files)
                    now = time.time()
                    output_changed = size != previous_size
                    cpu_progress = current_cpu > previous_cpu
                    files_changed = current_files != previous_files
                    if output_changed or cpu_progress or files_changed:
                        worker['last_activity_at'] = now
                    if files_changed:
                        worker['last_useful_at'] = now
                    worker['last_size'] = size
                    worker['cpu_ticks'] = current_cpu
                    worker['fingerprints'] = current_files
                    quiet = now - worker.get('last_activity_at', worker.get('started_at', now))
                    if quiet >= task.get('idle_seconds', self.worker_timeout):
                        if not worker.get('diagnosing_since'):
                            worker['diagnosing_since'] = now
                            self.store._atomic_write(self.store.evidence / f"{worker['run_id']}.diagnostic.json",
                                {'at': now, 'reason': 'worker survived supervisor restart but has no output, CPU, or artifact progress',
                                 'pid': worker['pid'], 'log_bytes': size, 'cpu_ticks': current_cpu,
                                 'task_id': task['id']})
                        elif now - worker['diagnosing_since'] >= task.get('diagnostic_grace_seconds', 60):
                            if alive(worker):
                                import os, signal
                                os.killpg(worker['pid'], signal.SIGTERM)
                            worker['stalled'] = True
                    state.update(status='running', current_task=task['id'], worker=worker,
                                 last_event='monitoring surviving worker')
                    self._commit(state, backlog)
                    return {'approved': False, 'reason': state['last_event']}
                receipt = self.store.evidence / f"{task.get('run_id', 'missing')}.validated.json"
                if receipt.exists():
                    verdict = json.loads(receipt.read_text())
                    if verdict.get('approved') and task.get('acceptance', {}).get('execution_plan'):
                        state, backlog, _ = self._persist_execution_plan(task, state, backlog, verdict)
                        tasks = backlog['tasks']
                    else:
                        self._finish(task, verdict, state)
                    self._approve_revalidated_parent(tasks, task, verdict, state)
                else:
                    self._finish(task, {'approved': False, 'reason': 'worker disappeared or stalled; completion unknown',
                                        'interrupted': True}, state)
            reconcile(tasks, time.time(), self.config.get('max_generated_tasks', 24))
            task = select(tasks)
            if not task or state.get('operator_paused'):
                if state.get('operator_paused') or any(t.get('required_for_mission', True) and t['status'] == 'awaiting_human' for t in tasks):
                    status = 'waiting_external'
                elif all(t['status'] == 'completed' for t in tasks if t.get('required_for_mission', True)):
                    status = 'completed'
                elif any(t['status'] in {'retry_scheduled', 'waiting_dependency', 'ready'} for t in tasks if t.get('required_for_mission', True)):
                    # Dependencies failed with no recovery recipe are an honest technical impasse.
                    status = 'recovering' if any(t['status'] in {'retry_scheduled', 'ready'} for t in tasks if t.get('required_for_mission', True)) else 'failed'
                else:
                    status = 'failed' if any(t.get('required_for_mission', True) and t['status'] == 'failed_terminal' for t in tasks) else 'completed'
                state.update(status=status, current_task=None, worker=None, last_event='no eligible task')
                self._commit(state, backlog)
                return {'approved': status == 'completed', 'reason': status}
            if task['attempts'] >= task['max_attempts']:
                transition(task, 'failed_terminal', 'attempt budget exhausted')
                self._commit(state, backlog)
                return {'approved': False, 'reason': 'attempt budget exhausted'}
            state['cycles'] = state.get('cycles', 0) + 1
            task['attempts'] += 1
            task['run_id'] = f"{task['id']}-{task['attempts']}-{uuid.uuid4().hex[:10]}"
            transition(task, 'running', 'worker claimed under exclusive lease')
            task['started_at'] = time.time()
            state.update(status='running', current_task=task['id'], worker=None, last_event='started')
            self._commit(state, backlog, {'type': 'started', 'task_id': task['id'], 'run_id': task['run_id']})

            def notify(worker):
                task['worker'] = worker
                state['worker'] = worker
                state['last_activity_at'] = worker['last_activity_at']
                # First activity is a launch, not useful evidence.
                if worker['last_useful_at'] > worker['started_at']:
                    state['last_useful_at'] = worker['last_useful_at']
                self._commit(state, backlog)

            try:
                result = self.executor.run(task, notify, self.worker_timeout)
                result['checks'] = []
                if result.get('exit_code') == 0:
                    for index, check in enumerate(task.get('validation_commands', [])):
                        check_task = normalize({**check, 'id': task['id'] + f'-check-{index}', 'kind': 'qa',
                                                'run_id': task['run_id'] + f'-check-{index}'})
                        checked = self.executor.run(check_task, notify, self.worker_timeout)
                        result['checks'].append({**checked, **self.validator.validate(checked, check_task, self.root)})
                verdict = {**result, **self.validator.validate(result, task, self.root, backlog=backlog['tasks'])}
                verdict['tests_passed'] += sum(c.get('tests_passed', 0) for c in result['checks'])
            except Exception as error:
                verdict = {'approved': False, 'reason': f'{type(error).__name__}: {error}'}
            plan_committed = False
            if verdict.get('approved') and task.get('acceptance', {}).get('execution_plan'):
                try:
                    state, backlog, selected_id = self._persist_execution_plan(task, state, backlog, verdict)
                    tasks = backlog['tasks']
                    task = next(item for item in tasks if item['id'] == task['id'])
                    verdict['persisted_plan_task_ids'] = sorted(
                        item['id'] for item in json.loads((self.root / task['acceptance']['execution_plan']['path']).read_text())['tasks'])
                    verdict['next_task_after_reload'] = selected_id
                    plan_committed = True
                except (OSError, ValueError, KeyError, TypeError) as error:
                    verdict = {**verdict, 'approved':False,
                               'reason':f"execution plan persistence/selection failed: {error}"}
            self.store._atomic_write(self.store.evidence / f"{task['run_id']}.validated.json", verdict)
            if not plan_committed:
                self._finish(task, verdict, state)
            self._approve_revalidated_parent(backlog['tasks'], task, verdict, state)
            reconcile(tasks, time.time(), self.config.get('max_generated_tasks', 24))
            state.update(status='recovering', current_task=None, worker=None, last_event=verdict['reason'])
            self._commit(state, backlog, {'type': 'finished', 'task_id': task['id'], 'result': verdict})
            return {**verdict, 'task_id': task['id']}

    def _finish(self, task, verdict, state):
        task['result'] = verdict
        task['finished_at'] = time.time()
        if verdict['approved']:
            transition(task, 'completed', 'acceptance verified; see result evidence')
            state['last_completed'] = task['id']
            state['last_useful_at'] = time.time()
        else:
            reason = verdict['reason']
            previous = [h.get('reason') for h in task['history'] if h['to'] == 'retry_scheduled']
            external = any(s in reason.lower() for s in ('rate limit', 'quota', 'authentication', 'unauthorized'))
            if verdict.get('interrupted') and (task.get('recovery_steps') or task.get('on_failure')):
                target = 'failed_terminal'
            elif external or (verdict.get('interrupted') and not task['retry_safe']):
                target = 'awaiting_human'
            elif task['retry_safe'] and task['attempts'] < task['max_attempts'] and reason not in previous:
                target = 'retry_scheduled'
                task['retry_at'] = time.time() + task.get('retry_delay_seconds', 30) * task['attempts']
            else:
                target = 'failed_terminal'
            transition(task, target, reason)
        task.pop('worker', None)

    def _approve_revalidated_parent(self, tasks, validation_task, verdict, state):
        parent_id = validation_task.get('revalidates')
        if not parent_id or not verdict.get('approved'):
            return
        parent = next((item for item in tasks if item['id'] == parent_id), None)
        if parent is None:
            raise ValueError(f'Revalidation references missing task {parent_id}')
        approve_revalidation(parent, verdict)
        state['last_completed'] = parent_id
        state['last_useful_at'] = time.time()

    def pause(self):
        with self.store.lock():
            state, backlog = self.store.recover()
            state.update(operator_paused=True, status='waiting_external')
            self._commit(state, backlog)

    def resume(self):
        with self.store.lock():
            state, backlog = self.store.recover()
            state.update(operator_paused=False, status='recovering')
            self._commit(state, backlog)


def main(argv=None):
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['once', 'run', 'status', 'pause', 'resume', 'stop'])
    parser.add_argument('--mission-dir', default='.mission')
    parser.add_argument('--interval', type=float, default=30)
    parser.add_argument('--worker-timeout', type=float, default=600, help='Inactivity threshold, not wall-clock duration')
    args = parser.parse_args(argv)
    supervisor = Supervisor(MissionStore(Path(args.mission_dir)), args.worker_timeout)
    if args.command == 'status':
        print(json.dumps(supervisor.status(), indent=2))
    elif args.command == 'once':
        print(json.dumps(supervisor.run_once()))
    elif args.command in {'pause', 'stop'}:
        supervisor.pause()
    elif args.command == 'resume':
        supervisor.resume()
    else:
        # Lifecycle lease also prevents a second daemon between task executions.
        from .state import MissionLock
        with MissionLock(supervisor.store.root / 'daemon.lock'):
            last = None
            while True:
                try:
                    result = supervisor.run_once()
                    summary = {k: result.get(k) for k in ('task_id', 'approved', 'reason')}
                    if summary != last:
                        print(json.dumps(summary), flush=True)
                        last = summary
                except LockBusyError:
                    pass
                time.sleep(args.interval)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
