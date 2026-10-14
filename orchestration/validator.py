"""Deterministic acceptance. Model prose is never a validation source."""
import hashlib
import json
import re
from pathlib import Path


class Validator:
    def validate(self, result, task=None, root=None):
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
            except (OSError, ValueError, KeyError, TypeError) as exc:
                failures.append(f"{evidence['path']}: invalid scorecard ({exc})")
        checks = result.get('checks', [])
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
