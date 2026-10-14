from typing import Any


class Validator:
    def validate(self, result: dict[str, Any]) -> dict[str, Any]:
        approved = result.get("exit_code") == 0 and result.get("changed") is True and not result.get("timed_out", False)
        return {"approved": approved, "reason": "validated" if approved else "worker output did not prove progress"}

