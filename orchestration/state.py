from __future__ import annotations
import fcntl
import json
import os
import time
from pathlib import Path


class LockBusyError(RuntimeError):
    pass


class MissionLock:
    """Kernel lease: released on death, never stolen by age or unlinked."""
    def __init__(self, path, stale_after=3600):
        self.path, self.fd = Path(path), None

    def acquire(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.fd = os.open(self.path, os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            os.close(self.fd)
            self.fd = None
            raise LockBusyError(f'Lease held: {self.path}')
        os.ftruncate(self.fd, 0)
        os.write(self.fd, json.dumps({'pid': os.getpid(), 'at': time.time()}).encode())
        return self

    def release(self):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None

    def __enter__(self):
        return self if self.fd is not None else self.acquire()

    def __exit__(self, *_):
        self.release()


class MissionStore:
    def __init__(self, root):
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.checkpoints, self.logs, self.evidence = (self.root / p for p in ('checkpoints', 'logs', 'evidence'))
        for path in (self.checkpoints, self.logs, self.evidence):
            path.mkdir(exist_ok=True)

    @property
    def state_path(self):
        return self.root / 'STATE.json'

    def _read_json(self, path, default):
        return json.loads(path.read_text()) if path.exists() else default

    def _atomic_write(self, path, value):
        self.atomic_text(path, json.dumps(value, indent=2, sort_keys=True) + '\n')

    def atomic_text(self, path, value):
        temporary = path.with_name(f'.{path.name}.{os.getpid()}.tmp')
        with temporary.open('w') as stream:
            stream.write(value)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        fd = os.open(path.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def load_state(self):
        return self._read_json(self.state_path, {'schema_version': 2, 'status': 'recovering',
                                               'current_task': None, 'cycles': 0})

    def save_state(self, state):
        self._atomic_write(self.state_path, {**state, 'updated_at': time.time()})

    def _backlog(self):
        return self._read_json(self.root / 'BACKLOG.json', {'tasks': []})

    def load_task(self, task_id):
        return next(t for t in self._backlog()['tasks'] if t['id'] == task_id)

    def update_task(self, task):
        backlog = self._backlog()
        backlog['tasks'] = [task if t['id'] == task['id'] else t for t in backlog['tasks']]
        self._atomic_write(self.root / 'BACKLOG.json', backlog)

    def select_task(self):
        from .planner import reconcile, select
        return select(reconcile(self._backlog()['tasks'], time.time()))

    def lock(self, stale_after=3600):
        return MissionLock(self.root / 'supervisor.lock').acquire()

    def save_checkpoint(self, state):
        path = self.checkpoints / f'checkpoint-{time.time_ns()}.json'
        backlog = self._backlog()
        snapshot = {'state': state, 'backlog': backlog}
        self._atomic_write(path, snapshot)
        self._atomic_write(self.checkpoints / 'latest.json', snapshot)
        return path

    def commit(self, state, backlog, event=None):
        """Write-ahead transaction repairs both projections after a crash."""
        from .machine import normalize
        for task in backlog.get('tasks', []):
            normalize(task)
        state['schema_version'] = backlog['schema_version'] = 2
        state['updated_at'] = time.time()
        transaction = {'state': state, 'backlog': backlog, 'event': event}
        self._atomic_write(self.root / 'transaction.json', transaction)
        self._publish(transaction)

    def _publish(self, transaction):
        state, backlog = transaction['state'], transaction['backlog']
        state.setdefault('updated_at', time.time())
        self._atomic_write(self.root / 'BACKLOG.json', backlog)
        self._atomic_write(self.state_path, state)
        self._atomic_write(self.checkpoints / 'latest.json', transaction)
        if transaction.get('event'):
            event = {**transaction['event'], 'at': state['updated_at'], 'cycle': state.get('cycles', 0)}
            self._atomic_write(self.evidence / f"transition-{state.get('cycles', 0)}-{event['type']}.json", event)
        try:
            self.write_progress(state, backlog)
        except OSError as exc:
            # The transaction stays available and is replayed on the next scheduler pass.
            raise RuntimeError(f'Could not publish progress projection: {exc}') from exc
        (self.root / 'transaction.json').unlink(missing_ok=True)

    def recover(self):
        pending = self.root / 'transaction.json'
        if pending.exists():
            transaction = json.loads(pending.read_text())
            from .machine import normalize
            for task in transaction.get('backlog', {}).get('tasks', []):
                normalize(task)
            self._publish(transaction)
        try:
            state, backlog = self.load_state(), self._backlog()
            if not isinstance(state, dict) or not isinstance(backlog.get('tasks'), list):
                raise ValueError('Invalid state/backlog structure')
        except (ValueError, OSError, AttributeError):
            snapshot = self._read_json(self.checkpoints / 'latest.json', {})
            if 'state' not in snapshot or 'backlog' not in snapshot:
                raise ValueError('No valid transaction checkpoint; operator recovery required')
            for name in ('STATE.json', 'BACKLOG.json'):
                p = self.root / name
                if p.exists():
                    p.replace(p.with_name(f'{name}.corrupt-{time.time_ns()}'))
            self._publish(snapshot)
            state, backlog = snapshot['state'], snapshot['backlog']
        state['status'] = {'idle': 'recovering', 'blocked': 'recovering',
                           'paused': 'waiting_external'}.get(state.get('status'), state.get('status', 'recovering'))
        state.setdefault('cycles', state.get('attempt', 0))
        return state, backlog

    def write_progress(self, state, backlog):
        tasks = backlog['tasks']
        from .planner import select
        next_task = select(tasks)
        completed = [t for t in tasks if t['status'] == 'completed' and t.get('required_for_mission', True)]
        current = next((t for t in tasks if t['status'] == 'running'), None)
        worker = state.get('worker') or {}
        blockers = [t for t in tasks if t.get('required_for_mission', True) and
                    t['status'] in {'failed_terminal', 'awaiting_human'}]
        text = ['# Ralph — progresso verificável', '',
                f"Atualizado: {time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(state['updated_at']))}",
                f"Estado: {state['status']}; ciclo: {state.get('cycles', 0)}",
                f"Tarefa: {state.get('current_task')}; última conclusão: {state.get('last_completed')}",
                f"Última evidência útil (epoch UTC): {state.get('last_useful_at')}", '',
                f"Próxima tarefa elegível: {next_task['id'] if next_task else 'nenhuma'}",
                f"Trabalho obrigatório concluído: {len(completed)} / {sum(t.get('required_for_mission', True) for t in tasks)}",
                f"Em andamento: {current['id'] if current else 'nenhuma'}",
                f"Bloqueios obrigatórios: {', '.join(t['id'] + ' (' + t['status'] + ')' for t in blockers) or 'nenhum'}",
                f"Worker PID: {worker.get('pid', 'nenhum')}; run: {worker.get('run_id', 'nenhum')}",
                'Processo ativo não comprova aprovação. Critérios originais dos playtests preservados.', '',
                '## Rodadas de campanha aprovadas', '',
                '| Sistema | Rodada | Avaliação aprovada | Evidência |', '|---|---:|---|---|']
        campaign_rows = []
        for task in completed:
            if task.get('system') and task.get('round') and task.get('evaluation_approved') is True:
                evidence = ', '.join(task.get('required_evidence', [])) or 'sem caminho declarado'
                campaign_rows.append(f"| {task['system']} | {task['round']} | {task['id']} | {evidence} |")
        text.extend(campaign_rows or ['| — | — | Nenhuma rodada aprovada ainda | — |'])
        text.extend(['', '## Interações de playtest verificadas (não são avaliações de qualidade)', '',
                     '| Sistema | Rodada | Tarefa | Evidência |', '|---|---:|---|---|'])
        interaction_rows = []
        for task in completed:
            if task.get('interaction_evidence_only') and task.get('system') and task.get('round'):
                evidence = ', '.join(task.get('required_evidence', [])) or 'sem caminho declarado'
                interaction_rows.append(f"| {task['system']} | {task['round']} | {task['id']} | {evidence} |")
        text.extend(interaction_rows or ['| — | — | Nenhuma interação validada ainda | — |'])
        text.extend(['', '## Backlog detalhado', '',
                '| Tarefa | Estado | Tentativas | Próxima ação |', '|---|---|---|---|']
        )
        for t in tasks:
            text.append(f"| {t['id']} | {t['status']} | {t.get('attempts',0)}/{t.get('max_attempts',2)} | {str(t.get('next_action','')).replace('|','/')} |")
        self.atomic_text(self.root / 'PROGRESS.md', '\n'.join(text) + '\n')
