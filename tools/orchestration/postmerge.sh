#!/bin/zsh
# Post-merge checks on the main checkout. Log: $1
cd "${0:A:h}/../.."
LOG=$1
{
npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.node.json && npx tsc --noEmit -p tests/e2e/tsconfig.json && echo "TSC OK" || echo "TSC FAIL"
npx vitest run 2>&1 | grep -E "Test Files|Tests " ; echo "VITEST_EXIT=${pipestatus[1]}"
npx biome check . 2>&1 | tail -2
node scripts/quality/check.mjs all --no-coverage-run 2>&1 | grep -E "PASS|FAIL|SKIP|ERR"
npx vite build --config vite.config.ts >/dev/null 2>&1 && npm run -s smoke:electron-main-cjs && echo "BUILD OK" || echo "BUILD FAIL"
PW_UI_PORT=5330 npx playwright test --workers=4 --reporter=dot 2>&1 | grep -E "passed|failed|flaky|✘|\[chromium\]|›" | tail -15
npm run -s test:e2e 2>&1 | grep -E "passed|failed|flaky|✘" | tail -10
echo DONE
} > $LOG 2>&1
