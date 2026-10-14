"""Entry point for future Playwright playtests; records unavailable prerequisites."""

from pathlib import Path


def record_blocked(root: Path, system: str, reason: str) -> Path:
    target = root / "evidence" / f"playtest-{system}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text('{\n  "status": "blocked",\n  "system": ' + repr(system) + ',\n  "reason": ' + repr(reason) + '\n}\n')
    return target

