"""Unit tests for scripts/check_no_suppressions.py."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import check_no_suppressions as checker


class CheckNoSuppressionsTest(unittest.TestCase):
    def test_clean_files_pass(self) -> None:
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (tmp / "clean.ts").write_text(
            "export const answer: number = 42;\n", encoding="utf-8"
        )
        (tmp / "clean.py").write_text(
            "def answer() -> int:\n    return 42\n", encoding="utf-8"
        )
        (tmp / "clean.sh").write_text(
            "#!/usr/bin/env bash\nset -euo pipefail\necho ok\n", encoding="utf-8"
        )
        (tmp / "ci.yml").write_text(
            "name: CI\non: [push]\njobs: {}\n", encoding="utf-8"
        )
        self.assertEqual(checker.scan_files((tmp,)), [])
        self.assertEqual(checker.main([str(tmp)]), 0)

    def test_detects_ts_eslint_coverage_and_cast_suppressions(self) -> None:
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (tmp / "bad.ts").write_text(
            "// eslint-disable-next-line\n"
            "/* eslint no-console: off */\n"
            "// prettier-ignore\n"
            "// v8 ignore next\n"
            "// c8 ignore next\n"
            "// istanbul ignore next\n"
            "// @ts-expect-error bad\n"
            "// @ts-ignore bad\n"
            "// @ts-nocheck\n"
            "const a = value as any;\n"
            "const b = value as unknown as string;\n"
            "const c = <any>value;\n",
            encoding="utf-8",
        )
        (tmp / "bad.css").write_text(
            "/* stylelint-disable */\nbody { color: red; }\n",
            encoding="utf-8",
        )
        violations = checker.scan_files((tmp,))
        self.assertEqual(len(violations), 13)
        self.assertEqual(checker.main([str(tmp)]), 1)

    def test_detects_python_shell_gitleaks_and_workflow_suppressions(self) -> None:
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (tmp / "bad.py").write_text(
            "import os  # NOQA: F401\n"
            "value: int = 'oops'  # type: ignore[assignment]\n"
            "other = 1  # pyright: ignore\n"
            "# mypy: ignore-errors\n"
            "# mypy: disable-error-code=attr-defined\n",
            encoding="utf-8",
        )
        (tmp / "bad.sh").write_text(
            "#!/usr/bin/env bash\n"
            "# shellcheck disable=SC2086\n"
            "TOKEN=abc # gitleaks:allow\n",
            encoding="utf-8",
        )
        (tmp / "workflow.yml").write_text(
            "steps:\n"
            "  - run: |\n"
            "      # shellcheck disable=SC2034\n"
            "      unused=1\n",
            encoding="utf-8",
        )
        violations = checker.scan_files((tmp,))
        self.assertEqual(len(violations), 8)
        self.assertEqual(checker.main([str(tmp)]), 1)

    def test_reports_missing_explicit_target(self) -> None:
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.assertEqual(checker.main([str(tmp / "missing.ts")]), 2)

    def test_skips_checker_and_checker_test_files(self) -> None:
        scripts_dir = Path(__file__).resolve().parent
        collected = {path.resolve() for path in checker.iter_files((scripts_dir,))}
        self.assertNotIn(Path(checker.__file__).resolve(), collected)
        self.assertNotIn(Path(__file__).resolve(), collected)
        self.assertEqual(
            checker.iter_files((Path(checker.__file__).resolve(),)),
            [],
        )


if __name__ == "__main__":
    unittest.main()
