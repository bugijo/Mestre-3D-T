from .state import MissionStore


def recover_state(store: MissionStore) -> dict:
    return store.recover()[0]

