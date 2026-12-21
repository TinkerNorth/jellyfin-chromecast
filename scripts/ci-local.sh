#!/usr/bin/env sh
set -eu

cd "$(git rev-parse --show-toplevel)"

quick=0
allow_missing=0

for arg in "$@"; do
  case "$arg" in
    --quick)
      quick=1
      ;;
    --allow-missing)
      allow_missing=1
      ;;
    *)
      echo "Usage: sh scripts/ci-local.sh [--quick] [--allow-missing]" >&2
      exit 2
      ;;
  esac
done

step() {
  echo ""
  echo "==> $1"
}

step "GitHub Actions SHA-pin check"
sh scripts/check-action-pins.sh

step "Shell script lint (shellcheck)"
if command -v shellcheck >/dev/null 2>&1; then
  shellcheck scripts/*.sh .githooks/pre-commit
elif [ "$allow_missing" -eq 1 ]; then
  echo "WARNING: shellcheck is not installed; skipping shell lint (--allow-missing)."
else
  echo "ERROR: shellcheck is not installed. Install it or pass --allow-missing." >&2
  exit 1
fi

step "Security allowlist expiry check"
python3 scripts/security-allowlist.py check

step "Zero lint and type suppressions check"
python3 scripts/check_no_suppressions.py

step "Version and CHANGELOG consistency check"
python3 scripts/check_version_consistency.py

step "Python helper script lint and typecheck"
if command -v ruff >/dev/null 2>&1 && command -v mypy >/dev/null 2>&1; then
  ruff check scripts/check_no_suppressions.py scripts/check_no_suppressions_test.py scripts/check_version_consistency.py scripts/check_version_consistency_test.py
  ruff format --check scripts/check_no_suppressions.py scripts/check_no_suppressions_test.py scripts/check_version_consistency.py scripts/check_version_consistency_test.py
  MYPYPATH=scripts mypy --strict --explicit-package-bases scripts/check_no_suppressions.py scripts/check_no_suppressions_test.py scripts/check_version_consistency.py scripts/check_version_consistency_test.py
elif [ "$allow_missing" -eq 1 ]; then
  echo "WARNING: ruff or mypy is not installed; skipping Python lint/typecheck (--allow-missing)."
else
  echo "ERROR: ruff and mypy are required. Install them or pass --allow-missing." >&2
  exit 1
fi

step "Python helper script unit tests"
python3 -m unittest discover -s scripts -p '*_test.py'

step "Prettier formatting check"
npm run format:check

step "ESLint (zero warnings)"
npm run lint:code

step "TypeScript strict typecheck"
npm run lint:ts

step "Stylelint CSS check"
npm run lint:css

step "Vitest unit tests with V8 coverage thresholds"
npm run test:coverage

step "Production Vite build"
npm run build

if [ "$quick" -eq 1 ]; then
  echo ""
  echo "Quick local CI checks passed (skipped E2E and external security scanners)."
  exit 0
fi

step "Playwright real-Chromium E2E tests"
npm run test:e2e

step "OSV dependency vulnerability scan"
if command -v osv-scanner >/dev/null 2>&1; then
  bash scripts/osv-scan.sh -- .
elif [ "$allow_missing" -eq 1 ]; then
  echo "WARNING: osv-scanner is not installed; skipping OSV scan (--allow-missing)."
else
  echo "ERROR: osv-scanner is not installed. Install it or pass --allow-missing." >&2
  exit 1
fi

step "Gitleaks secret scan"
if command -v gitleaks >/dev/null 2>&1; then
  gitleaks git --config=.gitleaks.toml --redact --exit-code=1 .
  gitleaks git --pre-commit --staged --config=.gitleaks.toml --redact --exit-code=1
elif [ "$allow_missing" -eq 1 ]; then
  echo "WARNING: gitleaks is not installed; skipping secret scan (--allow-missing)."
else
  echo "ERROR: gitleaks is not installed. Install it or pass --allow-missing." >&2
  exit 1
fi

echo ""
echo "All local CI checks passed."
