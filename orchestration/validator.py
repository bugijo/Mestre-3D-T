"""Deterministic acceptance. Model prose is never a validation source."""
import hashlib
import json
import re
from pathlib import Path


class Validator:
    def validate(self, result, task=None, root=None, backlog=None):
        task = task or {}
        policy = task.get('acceptance', {})
        failures = []
        if result.get('exit_code') != 0 or result.get('timed_out'):
            failures.append(result.get('reason', 'nonzero exit or timeout'))
        if not policy and task.get('kind', result.get('kind')) != 'codex':
            failures.append('missing deterministic acceptance contract')
        path = Path(result.get('output_path', '/nonexistent'))
        text = path.read_text(errors='replace') if path.is_file() else ''
        text = re.sub(r'\x1b\[[0-9;]*m', '', text)
        for marker in policy.get('log_contains', []):
            if marker not in text:
                failures.append(f'missing output assertion: {marker}')
        for pattern in policy.get('log_regex', []):
            if not re.search(pattern, text, re.MULTILINE):
                failures.append(f'missing test summary: {pattern}')
        plan_contract = policy.get('execution_plan')
        if plan_contract:
            from copy import deepcopy
            from .machine import normalize
            from .planner import reconcile, select
            plan_path = Path(root or '.') / plan_contract.get('path', '')
            try:
                plan = json.loads(plan_path.read_text())
                planned = plan.get('tasks')
                if plan.get('schema_version') != 1 or plan.get('generated_by_task') != task.get('id'):
                    failures.append(f"execution plan {plan_contract.get('path')}: invalid schema or generator task")
                if not isinstance(planned, list) or len(planned) < plan_contract.get('minimum_tasks', 1):
                    failures.append(f"execution plan {plan_contract.get('path')}: missing concrete tasks")
                else:
                    existing = deepcopy(backlog if backlog is not None else [])
                    # The plan's own successful completion is part of this acceptance
                    # transaction, so dependencies on the planning task are reachable.
                    for item in existing:
                        if item.get('id') == task.get('id'):
                            item['status'] = 'completed'
                    combined = deepcopy(existing)
                    existing_ids = {item.get('id') for item in combined}
                    planned_ids = [item.get('id') for item in planned if isinstance(item, dict)]
                    if (len(planned_ids) != len(planned) or None in planned_ids or
                            len(set(planned_ids)) != len(planned_ids) or existing_ids.intersection(planned_ids)):
                        failures.append(f"execution plan {plan_contract.get('path')}: task IDs must be unique and new")
                    else:
                        combined.extend(deepcopy(planned))
                        by_id = {item.get('id'): item for item in combined}
                        invalid = []
                        for item in planned:
                            if item.get('kind') == 'codex' and not item.get('prompt'):
                                invalid.append(f"{item['id']} has no actionable prompt")
                            if item.get('kind') == 'qa' and not (item.get('command') or item.get('validation_commands')):
                                invalid.append(f"{item['id']} has no executable command")
                            for dependency in item.get('depends_on', []):
                                if dependency not in by_id:
                                    invalid.append(f"{item['id']} references missing dependency {dependency}")
                                elif by_id[dependency].get('status') == 'failed_terminal':
                                    invalid.append(f"{item['id']} depends on failed_terminal task {dependency}")
                        if invalid:
                            failures.extend(f'execution plan: {problem}' for problem in invalid)
                        else:
                            try:
                                for item in combined:
                                    normalize(item)
                                reconcile(combined, 0)
                                next_task = select(combined)
                                if not next_task or next_task.get('id') not in set(planned_ids):
                                    failures.append(f"execution plan {plan_contract.get('path')}: no planned task is selectable after reload")
                            except (ValueError, KeyError, TypeError) as exc:
                                failures.append(f"execution plan {plan_contract.get('path')}: invalid task graph ({exc})")
            except (OSError, ValueError, TypeError, AttributeError) as exc:
                failures.append(f"execution plan {plan_contract.get('path')}: missing or invalid execution plan ({exc})")
        for contract in policy.get('artifact_json', []):
            artifact = Path(root or '.') / contract['path']
            try:
                payload = json.loads(artifact.read_text())
                for key, expected in contract.get('required_fields', {}).items():
                    if payload.get(key) != expected:
                        failures.append(f"{contract['path']}: {key} must equal {expected!r}")
                def has_key(value, name):
                    if isinstance(value, dict):
                        return name in value or any(has_key(child, name) for child in value.values())
                    if isinstance(value, list):
                        return any(has_key(child, name) for child in value)
                    return False
                for name in contract.get('forbidden_fields', []):
                    if has_key(payload, name):
                        failures.append(f"{contract['path']}: forbidden field {name}")
            except (OSError, ValueError, TypeError) as exc:
                failures.append(f"{contract['path']}: invalid JSON artifact ({exc})")
        for contract in policy.get('playtest_evidence', []):
            artifact = Path(root or '.') / contract['path']
            try:
                payload = json.loads(artifact.read_text())
                expected = {'status': 'interaction_evidence_collected',
                            'evidence_type': 'synthetic_playtest_interaction',
                            'system': task.get('system'), 'round': task.get('round'),
                            'transport': 'local-lan-server', 'evaluation_status': 'not_evaluated'}
                for key, value in expected.items():
                    if value is not None and payload.get(key) != value:
                        failures.append(f"{contract['path']}: {key} must equal {value!r}")
                participants = payload.get('participants', [])
                ids = [agent.get('agent_id') for agent in participants]
                roles = [agent.get('role') for agent in participants]
                if len(participants) != 6 or len(set(ids)) != 6 or roles.count('master') != 1 or roles.count('player') != 5:
                    failures.append(f"{contract['path']}: expected one master and five distinct players")
                if any(not item.get('synthetic') or not item.get('isolated_context') for item in participants):
                    failures.append(f"{contract['path']}: participants must be synthetic and isolated")
                events = payload.get('events', [])
                if len(events) < contract.get('minimum_events', 1):
                    failures.append(f"{contract['path']}: insufficient observed interaction events")
                if any(not event.get('verified') or not event.get('at') or event.get('agent_id') not in ids for event in events):
                    failures.append(f"{contract['path']}: event is missing timestamp, participant, or verification")
                if payload.get('errors') or payload.get('blockers'):
                    failures.append(f"{contract['path']}: execution contains errors or blockers")
                actions = payload.get('observed', {}).get('player_actions', [])
                action_agents = [action.get('agent_id') for action in actions]
                if len(actions) != 5 or len(set(action_agents)) != 5 or set(action_agents) != set(ids) - {'master'}:
                    failures.append(f"{contract['path']}: expected one observed ruleset action from each of five players")
                elif any(not action.get('action_id') or not action.get('server_event_id')
                         or not action.get('payload', {}).get('attributeId')
                         or not isinstance(action.get('payload', {}).get('total'), (int, float)) for action in actions):
                    failures.append(f"{contract['path']}: player ruleset action is missing server-verifiable details")
                safety = payload.get('safety', {})
                if safety.get('synthetic_data_only') is not True or safety.get('local_only') is not True:
                    failures.append(f"{contract['path']}: safety constraints not verified")
            except (OSError, ValueError, TypeError) as exc:
                failures.append(f"{contract['path']}: invalid playtest evidence ({exc})")
        for contract in policy.get('campaign_ui_evidence', []):
            artifact = Path(root or '.') / contract['path']
            try:
                payload = json.loads(artifact.read_text())
                system = task.get('system') or 'dnd5e'
                is_3det = system == '3det-victory'
                is_ordem = system == 'ordem-compatible'
                expected = {'status': 'completed',
                            'evidence_type': ('synthetic_3det_victory_campaign_ui' if is_3det else
                                              'synthetic_ordem_compatible_campaign_ui' if is_ordem else
                                              'synthetic_dnd5e_campaign_ui'),
                            'system': system,
                            'round': task.get('round') or 1,
                            'transport': 'local-lan-server',
                            'evaluation_status': 'not_evaluated'}
                for key, value in expected.items():
                    if payload.get(key) != value:
                        failures.append(f"{contract['path']}: {key} must equal {value!r}")
                participants = payload.get('participants', [])
                ids = [item.get('agent_id') for item in participants if isinstance(item, dict)]
                players = {f'player-{number}' for number in range(1, 6)}
                if (len(participants) != 6 or len(set(ids)) != 6 or
                        set(ids) != players | {'master'} or
                        sum(item.get('role') == 'master' for item in participants) != 1 or
                        sum(item.get('role') == 'player' for item in participants) != 5):
                    failures.append(f"{contract['path']}: expected one master and five distinct players")
                if any(item.get('synthetic') is not True or
                       item.get('isolated_context') is not True for item in participants):
                    failures.append(f"{contract['path']}: participants must be synthetic and isolated")
                events = payload.get('events', [])
                if len(events) < contract.get('minimum_events', 1):
                    failures.append(f"{contract['path']}: insufficient observed UI events")
                valid_events = [event for event in events if isinstance(event, dict)]
                for event in valid_events:
                    agent_id = event.get('agent_id')
                    if (agent_id not in ids or event.get('browser_context') != f'isolated-{agent_id}' or
                            event.get('system') != expected['system'] or not event.get('action') or
                            not isinstance(event.get('result'), str) or not event['result'].strip() or
                            not event.get('at') or event.get('verified') is not True):
                        failures.append(f"{contract['path']}: event missing participant/context/system/action/result/timestamp verification")
                        break
                observed_agents = {event.get('agent_id') for event in valid_events}
                if set(ids) != observed_agents:
                    failures.append(f"{contract['path']}: every isolated participant must have observed events")
                actions_by_agent = {
                    agent: {event.get('action') for event in valid_events if event.get('agent_id') == agent}
                    for agent in ids
                }
                for action in contract.get('required_master_actions', []):
                    if action not in actions_by_agent.get('master', set()):
                        failures.append(f"{contract['path']}: master missing observed UI action {action}")
                for agent in sorted(players):
                    for action in contract.get('required_player_actions', []):
                        if action not in actions_by_agent.get(agent, set()):
                            failures.append(f"{contract['path']}: {agent} missing observed UI action {action}")
                    roll_action = ('3det_attribute_check_rolled_in_ui' if is_3det else
                                   'ordem_attribute_check_rolled_in_ui' if is_ordem else
                                   'dnd5e_ability_check_rolled_in_ui')
                    rolls = [event for event in valid_events if event.get('agent_id') == agent and event.get('action') == roll_action]
                    if rolls and not any(re.search(r'1d20(?:kh\d+)?\s*[·:]\s*\d+', event.get('result', ''))
                                         for event in rolls):
                        failures.append(f"{contract['path']}: {agent} d20 result is not evidenced in UI output")
                if payload.get('errors') or payload.get('blockers'):
                    failures.append(f"{contract['path']}: execution contains errors or blockers")
                if 'scores' in payload or 'evaluations' in payload:
                    failures.append(f"{contract['path']}: interaction evidence cannot claim player evaluations")
                safety = payload.get('safety', {})
                if (safety.get('synthetic_data_only') is not True or
                        safety.get('local_only') is not True or
                        safety.get('paid_services') is not False or
                        safety.get('public_deploy') is not False or safety.get('jev') is not False):
                    failures.append(f"{contract['path']}: safety constraints not verified")
                if not payload.get('started_at') or not payload.get('finished_at'):
                    failures.append(f"{contract['path']}: campaign start/end timestamps are required")
            except (OSError, ValueError, TypeError) as exc:
                failures.append(f"{contract['path']}: invalid campaign UI evidence ({exc})")
        for evidence in policy.get('scorecards', []):
            artifact = Path(root or '.') / evidence['path']
            try:
                payload = json.loads(artifact.read_text())
                agents = payload[evidence.get('array_key', 'evaluations')]
                minimum_agents = evidence.get('minimum_agents', 6)
                if len(agents) != minimum_agents or len({a.get('agent_id') for a in agents}) != minimum_agents:
                    failures.append(f"{evidence['path']}: expected {minimum_agents} distinct agent evaluations")
                categories = evidence.get('categories', [])
                threshold = evidence.get('minimum_score', 9)
                for agent in agents:
                    scores = agent.get('scores', {})
                    for category in categories:
                        if category not in scores or scores[category] < threshold:
                            failures.append(f"{evidence['path']}: {agent.get('agent_id')} {category} below {threshold}")
                if payload.get('open_critical_high', 0) != 0:
                    failures.append(f"{evidence['path']}: unresolved critical/high defects")
                if payload.get('status') != 'completed':
                    failures.append(f"{evidence['path']}: campaign evidence is not completed")
                if payload.get('evaluation_type') not in {'human', 'simulated'}:
                    failures.append(f"{evidence['path']}: evaluation type must be explicitly human or simulated")
                if payload.get('evaluation_type') == 'simulated' and not payload.get('evaluation_method'):
                    failures.append(f"{evidence['path']}: simulated evaluation method is missing")
                if task.get('system') and task['system'] != 'all' and payload.get('system') != task['system']:
                    failures.append(f"{evidence['path']}: wrong system for campaign task")
                if task.get('round') is not None and payload.get('round') != task['round']:
                    failures.append(f"{evidence['path']}: wrong round for campaign task")
                if evidence.get('require_category_rationales'):
                    for agent in agents:
                        category_evidence = agent.get('category_evidence', {})
                        for category in categories:
                            item = category_evidence.get(category, {})
                            rationale = item.get('rationale', '') if isinstance(item, dict) else ''
                            refs = item.get('evidence_paths', []) if isinstance(item, dict) else []
                            if not isinstance(rationale, str) or len(rationale.strip()) < 40 or not refs:
                                failures.append(f"{evidence['path']}: missing category rationale/evidence for {agent.get('agent_id')} {category}")
                                continue
                            valid_refs = False
                            for reference in refs:
                                source = Path(root or '.') / reference
                                if source.is_file() and source.stat().st_size > 0:
                                    valid_refs = True
                                    break
                            if not valid_refs:
                                failures.append(f"{evidence['path']}: no verifiable evidence file for {agent.get('agent_id')} {category}")
            except (OSError, ValueError, KeyError, TypeError) as exc:
                failures.append(f"{evidence['path']}: invalid scorecard ({exc})")
        checks = result.get('checks', [])
        if any(not check.get('approved') for check in checks):
            failures.append('one or more independent validation commands failed')
        if task.get('kind', result.get('kind')) == 'codex':
            if not checks or not all(c.get('approved') for c in checks):
                failures.append('independent validation commands missing or failed')
        if policy.get('require_changes') and not result.get('changed_files'):
            failures.append('no content changes')
        artifacts = []
        for name in task.get('required_evidence', []):
            artifact = Path(root or '.') / name
            if not artifact.is_file() or artifact.stat().st_size == 0:
                failures.append(f'missing artifact: {name}')
            elif policy.get('fresh_evidence', True) and artifact.stat().st_mtime < result.get('started_at', 0):
                failures.append(f'stale artifact: {name}')
            else:
                artifacts.append({'path': name, 'sha256': hashlib.sha256(artifact.read_bytes()).hexdigest()})
        test_count = 0
        for regex in (r'Tests\s+(\d+) passed', r'# pass (\d+)', r'Ran (\d+) tests?'):
            test_count += sum(map(int, re.findall(regex, text)))
        return {'approved': not failures, 'reason': '; '.join(failures) or 'acceptance verified',
                'artifacts': artifacts, 'tests_passed': test_count if not failures else 0}
