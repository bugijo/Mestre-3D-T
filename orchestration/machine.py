"""Explicit task transitions and one-time legacy migration."""
import time
from pathlib import Path

STATES = {'ready', 'running', 'waiting_dependency', 'retry_scheduled',
          'awaiting_human', 'completed', 'failed_terminal'}
GLOBAL_STATES = {'running', 'recovering', 'waiting_external', 'completed', 'failed'}
GLOBAL_EDGES = {
    'running': {'running', 'recovering', 'waiting_external', 'completed', 'failed'},
    'recovering': {'running', 'recovering', 'waiting_external', 'completed', 'failed'},
    'waiting_external': {'running', 'recovering', 'waiting_external', 'failed'},
    'completed': {'recovering'},
    'failed': {'running', 'recovering', 'waiting_external', 'failed'},
}
EDGES = {
    'ready': {'running', 'waiting_dependency', 'awaiting_human', 'failed_terminal'},
    'running': {'completed', 'retry_scheduled', 'awaiting_human', 'failed_terminal'},
    'waiting_dependency': {'ready', 'failed_terminal', 'awaiting_human'},
    'retry_scheduled': {'ready', 'waiting_dependency', 'awaiting_human', 'failed_terminal'},
    'awaiting_human': {'ready', 'waiting_dependency', 'failed_terminal'},
    'completed': set(), 'failed_terminal': set(),
}


def transition(task, target, reason):
    old = task['status']
    if old == target:
        return
    if target not in EDGES.get(old, set()):
        raise ValueError(f"Invalid transition {task['id']}: {old} -> {target}")
    task.setdefault('history', []).append({'at': time.time(), 'from': old, 'to': target, 'reason': reason})
    task['status'], task['next_action'] = target, reason


def approve_revalidation(task, result):
    if task['status'] != 'failed_terminal' or not result.get('approved'):
        raise ValueError('Only an independently approved revalidation may close a terminal task')
    task.setdefault('history', []).append({'at': time.time(), 'from': 'failed_terminal', 'to': 'completed',
                                          'reason': 'completed by independent revalidation evidence'})
    task['status'] = 'completed'
    task['next_action'] = result.get('reason', 'acceptance verified by revalidation')
    task['result'] = result
    task['finished_at'] = time.time()


def normalize(task):
    old = task.get('status', 'ready')
    mapped = {'passed': 'failed_terminal', 'retrying': 'retry_scheduled', 'failed': 'failed_terminal',
              'blocked': 'failed_terminal' if task.get('command') else 'awaiting_human'}
    task['status'] = mapped.get(old, old)
    if task['status'] not in STATES:
        raise ValueError(f'Unknown task status {old}')
    task.setdefault('history', [])
    if old != task['status']:
        task['history'].append({'at': time.time(), 'from': old, 'to': task['status'],
                                'reason': ('legacy pass has no validator receipt; requires fresh verification'
                                           if old == 'passed' else
                                           'legacy migration; historical result, not new proof')})
        task['legacy_status'] = old
    command = task.get('command', [])
    kind = task.get('kind') or ('codex' if command and Path(str(command[0])).name == 'codex' else 'qa')
    if kind == 'codex' and command and not task.get('prompt'):
        task['prompt'] = command[-1]
        task.pop('command', None)
    for key, value in {'objective': task.get('title', task['id']), 'depends_on': [], 'priority': 50,
                       'owner': 'engineering', 'attempts': 0, 'max_attempts': 2, 'required_evidence': [],
                       'resources': ['repository'], 'next_action': task.get('reason', 'execute acceptance checks'),
                       'kind': kind, 'retry_safe': False, 'required_for_mission': True,
                       'acceptance': {'exit_code': 0} if kind == 'qa' else {}}.items():
        task.setdefault(key, value)
    if task['max_attempts'] < 1 or task['attempts'] < 0:
        raise ValueError('Invalid attempt budget')
    return task
