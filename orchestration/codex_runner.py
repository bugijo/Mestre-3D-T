"""Bounded subprocess runner used by the local supervisor."""

from .supervisor import Supervisor


def run_task(supervisor: Supervisor, task: dict) -> dict:
    return supervisor._run_task(task)

