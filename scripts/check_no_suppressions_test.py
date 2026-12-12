"""Unit tests for scripts/check_no_suppressions.py."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import check_no_suppressions as checker


class CheckNoSuppressionsTest(unittest.TestCase):
    def test_clean_files_pass(self) -> None:
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        ts_file = tmp / "clean.ts"
        ts_file.write_text("export const answer: number = 42;\n", encoding="utf-8")
        self.assertEqual(checker.scan_files((tmp,)), [])
        self.assertEqual(checker.main([str(tmp)]), 0)

    def test_detects_eslint_stylelint_ts_and_as_any_suppressions(self) -> None:
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (tmp / "bad.ts").write_text(
            "// eslint-disable-next-line\n"
            "// @ts-expect-error bad\n"
            "// @ts-ignore bad\n"
            "// @ts-nocheck\n"
            "const x = value as any;\n",
            encoding="utf-8",
        )
        (tmp / "bad.css").write_text(
            "/* stylelint-disable */\nbody { color: red; }\n",
            encoding="utf-8",
        )
        violations = checker.scan_files((tmp,))
        self.assertEqual(len(violations), 6)
        self.assertEqual(checker.main([str(tmp)]), 1)


if __name__ == "__main__":
    unittest.main()
