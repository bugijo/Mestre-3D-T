import os
from pathlib import Path
import subprocess
import unittest


class SimulationRunnerContractTests(unittest.TestCase):
    def test_runner_has_nonzero_failure_propagation_contract(self):
        source = Path("server/run-full-simulation.mjs").read_text()
        self.assertIn("process.exitCode = 1", source)

    def test_connection_failure_propagates_nonzero_exit(self):
        environment = {**os.environ, "SERVER_URL": "ws://127.0.0.1:49999/ws", "HTTP_BASE": "http://127.0.0.1:49999"}
        completed = subprocess.run(
            ["node", "server/run-full-simulation.mjs"],
            env=environment,
            capture_output=True,
            text=True,
            timeout=20,
        )
        self.assertNotEqual(completed.returncode, 0)


if __name__ == "__main__":
    unittest.main()
