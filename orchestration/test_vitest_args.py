import json
import subprocess
import unittest


class VitestArgumentTests(unittest.TestCase):
    def test_test_name_pattern_is_not_treated_as_a_file_filter(self):
        result = subprocess.run(
            ['node', '--input-type=module', '-e',
             "import {parseVitestArgs} from './.tools/vitest-args.mjs'; "
             "console.log(JSON.stringify(parseVitestArgs(process.argv.slice(1))))",
             '--', '--run', 'tests/six-agent-playtest.test.ts', '-t', '3det-victory'],
            capture_output=True, text=True, check=True)
        parsed = json.loads(result.stdout)
        self.assertEqual(parsed['filters'], ['tests/six-agent-playtest.test.ts'])
        self.assertEqual(parsed['options']['testNamePattern'], '3det-victory')

    def test_unknown_options_fail_closed(self):
        result = subprocess.run(
            ['node', '--input-type=module', '-e',
             "import {parseVitestArgs} from './.tools/vitest-args.mjs'; "
             "try { parseVitestArgs(['--unknown']) } catch (error) { console.log(error.message) }"],
            capture_output=True, text=True, check=True)
        self.assertIn('Unsupported Vitest option', result.stdout)


if __name__ == '__main__':
    unittest.main()
