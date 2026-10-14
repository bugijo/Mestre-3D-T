import json
from pathlib import Path

from .state import MissionStore


def recover_state(store: MissionStore) -> dict:
    try:
        state = store.load_state()
        if not isinstance(state, dict):
            raise ValueError("state must be an object")
        return state
    except (OSError, ValueError, json.JSONDecodeError):
        corrupt = store.state_path.with_name("STATE.json.corrupt")
        store.state_path.replace(corrupt)
        latest = store.checkpoints / "latest.json"
        if not latest.exists():
            state = store.load_state()
        else:
            state = json.loads(latest.read_text())
            store.save_state(state)
        return state

