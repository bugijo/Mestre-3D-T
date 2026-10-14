"""Role runner boundary; workers remain bounded and validator-controlled."""

from pathlib import Path


def write_role_brief(root: Path, role: str, objective: str) -> Path:
    target = root / "agents" / role / "BRIEF.md"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(f"# {role}\n\n{objective}\n")
    return target

