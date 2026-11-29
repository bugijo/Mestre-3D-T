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
            generated = sum(bool(t.get('generated')) for t in tasks)
            # Explicit, evidence-backed strategy plans are a new path forward, not a
            # retry of the exhausted task. Their stable unique IDs preserve history.
            for plan in task.get('recovery_plans', []):
                strategy_id = plan.get('strategy_id')
                specification = plan.get('task')
                if not strategy_id or not isinstance(specification, dict):
                    task['next_action'] = 'Recovery plan ignored: strategy_id and concrete task are required'
                    continue
                recovery_id = specification.get('id')
                if not recovery_id or recovery_id == task['id']:
                    task['next_action'] = f' {strategy_id}: recovery task requires a fresh unique ID'
                    continue
                if recovery_id not in by_id:
                    if generated >= max_generated:
                        task['next_action'] = 'Recovery task budget exhausted; inspect evidence'
                        break
                    recovery = normalize({**deepcopy(specification), 'status': 'ready', 'attempts': 0,
                                          'generated': True, 'recovery_strategy_id': strategy_id,
                                          'parent_task': task['id']})
                    if recovery.get('kind') != 'codex' and not recovery.get('command'):
                        task['next_action'] = f'{strategy_id}: recovery requires an executable command'
                        continue
                    tasks.append(recovery)
                    by_id[recovery_id] = recovery
                    generated += 1
                follow_spec = plan.get('revalidation')
                if follow_spec and recovery_id in by_id and by_id[recovery_id]['status'] == 'completed':
                    follow_id = follow_spec.get('id')
                    if not follow_id or follow_id == task['id']:
                        task['next_action'] = f'{strategy_id}: revalidation requires a fresh unique ID'
                        continue
                    if follow_id not in by_id and generated < max_generated:
                        follow = normalize({**deepcopy(follow_spec), 'status': 'ready', 'attempts': 0,
                                            'generated': True, 'parent_task': task['id'],
                                            'recovery_strategy_id': strategy_id,
                                            'revalidates': task['id'], 'depends_on': [recovery_id]})
                        if follow.get('kind') != 'codex' and not follow.get('command'):
                            task['next_action'] = f'{strategy_id}: revalidation requires an executable command'
                            continue
                        tasks.append(follow)
                        by_id[follow_id] = follow
                        generated += 1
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
            if (not recipes and not task.get('generated') and task.get('kind') == 'codex'
                    and task.get('validation_commands')):
                recipes = [{'id': f"repair-{task['id']}", 'kind': 'codex',
                            'role': task.get('role', 'development'), 'max_attempts': 1, 'retry_safe': False,
                            'resources': deepcopy(task['resources']),
                            'change_paths': deepcopy(task.get('change_paths', [])),
                            'required_evidence': deepcopy(task.get('required_evidence', [])),
                            'acceptance': deepcopy(task['acceptance']),
                            'validation_commands': deepcopy(task['validation_commands']),
                            'prompt': (f"The Codex task {task['id']} failed; inspect its durable output log and "
                                       f"diagnose the concrete failure. Original objective: {task['prompt']} "
                                       "Implement the missing work in one bounded repair, produce required "
                                       "artifacts, and pass every independent validation command. Preserve all "
                                       "acceptance thresholds and safety constraints; report evidence or blockers.") }]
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
            if not validation and recipes and task.get('kind') == 'codex' and task.get('validation_commands'):
                validation = {'id': f"revalidate-{task['id']}", 'kind': 'qa',
                              'command': ['python3', '-c', "print('RECOVERY_REVALIDATION_OK')"],
                              'acceptance': {'exit_code': 0, 'log_contains': ['RECOVERY_REVALIDATION_OK'],
                                             'fresh_evidence': False},
                              'validation_commands': deepcopy(task['validation_commands']),
                              'required_evidence': deepcopy(task.get('required_evidence', [])),
                              'revalidates': task['id'], 'max_attempts': 1, 'retry_safe': False}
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
