import { resetSuiteCoverage, writeSuiteCoverage } from "../support/coverage";

/** Global setup for E2E_COVERAGE=1 runs; returns the matching teardown. */
export default function setupUiCoverage() {
	resetSuiteCoverage("ui");
	return () => writeSuiteCoverage("ui");
}
