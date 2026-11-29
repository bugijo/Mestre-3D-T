"""Streaming execution with process identity, durable receipts and inactivity diagnosis."""
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import time


def identity(pid):
    try:
        fields = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()
        if fields[0] == 'Z':
            return None
        return {'pid': pid, 'start_ticks': fields[19],
                'boot_id': Path('/proc/sys/kernel/random/boot_id').read_text().strip()}
    except (OSError, IndexError):
        return None


def alive(worker):
    return bool(worker and identity(worker.get('pid', -1)) == worker.get('identity'))


def cpu_ticks(pid):
    try:
        fields = Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()
        return int(fields[11]) + int(fields[12])
    except (OSError, IndexError, ValueError):
        return 0


def fingerprints(root, paths):
    result = {}
    for pattern in paths:
        for path in sorted(root.glob(pattern)):
            if path.is_file():
                result[str(path.relative_to(root))] = hashlib.sha256(path.read_bytes()).hexdigest()
    return result


def codex_command(task, config, root):
    role = task.get('role', 'development')
    profile = config.get('models', {}).get(role)
    if role == 'architect' and not task.get('exceptional_diagnosis'):
        raise ValueError('Architect requires explicit exceptional_diagnosis')
    if not profile or not profile.get('model') or not profile.get('reasoning'):
        raise ValueError('Model and reasoning must be explicit')
    command = ['/usr/local/bin/codex', '--ask-for-approval', 'never', 'exec',
               '--ignore-user-config', '--ephemeral', '--json',
               '-m', profile['model'], '-c', f'model_reasoning_effort="{profile["reasoning"]}"',
               '-C', str(root), '-s', task.get('sandbox', 'workspace-write')]
    command.append(task['prompt'])
    return command, {'role': role, **profile}


class Executor:
    def __init__(self, store, root, config=None):
        self.store, self.root, self.config = store, Path(root), config or {}

    def run(self, task, notify, idle_seconds=600):
        run_id = task['run_id']
        log_path = self.store.logs / f'{run_id}.log'
        result_path = self.store.evidence / f'{run_id}.result.json'
        paths = task.get('change_paths', [])
        before = fingerprints(self.root, paths)
        command = task.get('command')
        model = None
        if task['kind'] == 'codex':
            command, model = codex_command(task, self.config, self.root)
        if not isinstance(command, list) or not command:
            raise ValueError('Task has no executable command')
        started = time.time()
        last_activity = last_useful = started
        observed = before
        idle_seconds = task.get('idle_seconds', idle_seconds)
        poll = self.config.get('poll_seconds', 2)
        grace = task.get('diagnostic_grace_seconds', min(60, idle_seconds))
        diagnosis_at = None
        size = 0
        cpu = 0
        last_notify = started
        reason = 'exited'
        secret_fragments = ('TOKEN', 'API_KEY', 'SECRET', 'PASSWORD', 'CREDENTIAL', 'JEv'.upper())
        env = {k: v for k, v in os.environ.items()
               if not any(fragment in k.upper() for fragment in secret_fragments)}
        env['PYTHONUNBUFFERED'] = '1'
        if task.get('round') in (1, 2):
            env['PLAYTEST_ROUND'] = str(task['round'])
        with log_path.open('wb', buffering=0) as log:
            proc = subprocess.Popen(command, cwd=self.root, env=env, stdin=subprocess.DEVNULL,
                                    stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
            worker = {'pid': proc.pid, 'identity': identity(proc.pid), 'started_at': started,
                      'run_id': run_id, 'log_path': str(log_path), 'model': model}
            cpu = cpu_ticks(proc.pid)
            try:
                notify({**worker, 'last_activity_at': started, 'last_useful_at': started})
                while proc.poll() is None:
                    time.sleep(poll)
                    now = time.time()
                    current_size = log_path.stat().st_size
                    current = fingerprints(self.root, paths)
                    current_cpu = cpu_ticks(proc.pid)
                    log_changed = current_size != size
                    files_changed = current != observed
                    if current != observed:
                        last_useful = now
                        observed = current
                    if log_changed or files_changed or current_cpu != cpu:
                        last_activity = now
                        if log_changed:
                            last_useful = now
                    size = current_size
                    cpu = current_cpu
                    idle = now - last_activity
                    if idle >= idle_seconds and diagnosis_at is None:
                        diagnosis_at = now
                        self.store._atomic_write(self.store.evidence / f'{run_id}.diagnostic.json', {
                            'at': now, 'worker': worker, 'idle_seconds': idle, 'log_bytes': size,
                            'changed_files': [p for p in set(before) | set(current) if before.get(p) != current.get(p)],
                            'reason': 'no output or artifact changes; grace interval before group termination'})
                    elif idle < idle_seconds:
                        diagnosis_at = None
                    if log_changed or files_changed or now - last_notify >= 30:
                        notify({**worker, 'last_activity_at': last_activity, 'last_useful_at': last_useful,
                                'log_bytes': size, 'diagnosing_since': diagnosis_at})
                        last_notify = now
                    if diagnosis_at is not None and now - diagnosis_at >= grace:
                        reason = 'inactive_after_diagnosis'
                        break
                if reason != 'exited':
                    self._terminate(proc)
                code = proc.wait()
            finally:
                # Includes children which survive their launcher. No orphan worker is left behind.
                if proc.poll() is None:
                    self._terminate(proc)
        after = fingerprints(self.root, paths)
        result = {'run_id': run_id, 'kind': task['kind'], 'started_at': started, 'finished_at': time.time(),
                  'exit_code': code, 'timed_out': reason != 'exited', 'reason': reason,
                  'output_path': str(log_path), 'model': model,
                  'changed_files': [p for p in set(before) | set(after) if before.get(p) != after.get(p)],
                  'before': before, 'after': after}
        self.store._atomic_write(result_path, result)
        return result

    @staticmethod
    def _terminate(proc):
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            pass
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
