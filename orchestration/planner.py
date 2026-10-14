"""Bounded recipe-based repair planning. Never invent work or acceptance rules."""
from copy import deepcopy
from .machine import normalize, transition


def reconcile(tasks, now, max_generated=24):
    ids = [t['id'] for t in tasks]
    if len(ids) != len(set(ids)):
        raise ValueError('Duplicate task IDs')
    for task in tasks:
        normalize(task)
    by_id = {t['id']: t for t in tasks}
    visiting, visited, cyclic = [], set(), set()

    def visit(key):
        if key in visiting:
            cyclic.update(visiting[visiting.index(key):])
            return
        if key in visited or key not in by_id:
            return
        visiting.append(key)
        for dep in by_id[key]['depends_on']:
            visit(dep)
        visiting.pop()
        visited.add(key)

    for key in by_id:
        visit(key)
    for task in list(tasks):
        if not task.get('required_for_mission', True):
            continue
        if task['status'] in {'completed', 'running'}:
            continue
        missing = set(task['depends_on']) - by_id.keys()
        if task['id'] in cyclic or missing:
            if task['status'] != 'failed_terminal':
                transition(task, 'failed_terminal', f'dependency cycle or missing IDs: {sorted(missing)}')
            task['dependency_error'] = True
            continue
        if task['status'] == 'failed_terminal' and not task.get('dependency_error'):
            recipes = task.get('recovery_steps', []) or ([task['on_failure']] if task.get('on_failure') else [])
            if not recipes and not task.get('generated') and task.get('kind') == 'qa' and task.get('command'):
                check = {'kind': 'qa', 'command': deepcopy(task['command']),
                         'acceptance': deepcopy(task['acceptance'])}
                recipes = [{'id': f"repair-{task['id']}", 'kind': 'codex', 'role': 'development',
                            'max_attempts': 1, 'retry_safe': False,
                            'resources': deepcopy(task['resources']),
                            'change_paths': deepcopy(task.get('change_paths', [])),
                            'validation_commands': deepcopy(task.get('validation_commands', [check])),
                            'prompt': (f"Inspect .mission/logs/{task.get('run_id', task['id'])}*.log and "
                                       f"the failed acceptance for {task['id']}. Diagnose the concrete defect, "
                                       f"implement one minimal repair only within {task['resources']}, add regression "
                                       "coverage, follow the bounded recovery procedure, and run the exact independent validation commands. Do not lower "
                                       "acceptance, use paid services, real data, or deploy. Report evidence and blockers.") }]
            generated = sum(bool(t.get('generated')) for t in tasks)
            for recipe in recipes:
                if recipe['id'] in by_id:
                    continue
                if generated >= max_generated:
                    task['next_action'] = 'Recovery task budget exhausted; inspect evidence'
                    break
                repair = normalize({**deepcopy(recipe), 'status': 'ready', 'attempts': 0,
                                    'generated': True, 'parent_task': task['id']})
                if not repair.get('command') and repair['kind'] != 'codex':
                    continue
                tasks.append(repair)
                by_id[repair['id']] = repair
                generated += 1
            recovery_ids = [r['id'] for r in recipes]
            validation = task.get('revalidation')
            if not validation and recipes and task.get('kind') == 'qa' and task.get('command'):
                validation = {'id': f"revalidate-{task['id']}", 'kind': 'qa',
                              'command': deepcopy(task['command']),
                              'acceptance': deepcopy(task['acceptance']),
                              'required_evidence': deepcopy(task.get('required_evidence', [])),
                              'change_paths': deepcopy(task.get('change_paths', [])),
                              'system': task.get('system'), 'round': task.get('round'),
                              'revalidates': task['id'], 'max_attempts': 1, 'retry_safe': False,
                              'validation_commands': deepcopy(task.get('validation_commands', []))}
            if validation and recovery_ids and all(by_id.get(k, {}).get('status') == 'completed' for k in recovery_ids):
                if validation['id'] not in by_id and generated < max_generated:
                    follow = normalize({**deepcopy(validation), 'status': 'ready', 'attempts': 0,
                                        'generated': True, 'parent_task': task['id'], 'depends_on': recovery_ids})
                    tasks.append(follow)
                    by_id[follow['id']] = follow
            continue
        if task['status'] == 'awaiting_human':
            continue
        if task['status'] == 'retry_scheduled' and now < task.get('retry_at', 0):
            continue
        dependencies = [by_id[k] for k in task['depends_on']]
        done = all(t['status'] == 'completed' for t in dependencies)
        transition(task, 'ready' if done else 'waiting_dependency',
                   'dependencies satisfied' if done else 'waiting for dependencies')
        if not done:
            task['blocked_by'] = [t['id'] for t in dependencies if t['status'] != 'completed']
        else:
            task.pop('blocked_by', None)
    return tasks


def select(tasks):
    def priority(t):
        p = t.get('priority', 50)
        return {'high': 10, 'medium': 50, 'low': 90}.get(p, 50) if isinstance(p, str) else p
    done = {t['id'] for t in tasks if t.get('status') == 'completed'}
    ready = [t for t in tasks if t.get('required_for_mission', True) and t.get('status') == 'ready'
             and set(t.get('depends_on', [])) <= done]
    return min(ready, key=priority) if ready else None
