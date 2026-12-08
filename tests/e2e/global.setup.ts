import fs from "node:fs";
import path from "node:path";
import { resetSuiteCoverage, writeSuiteCoverage } from "../support/coverage";
import { E2E_APP_ROOT } from "./support/profile";

/** Checks the app is built for e2e and prepares coverage; returns the matching teardown. */
export default function setupElectronSuite() {
	const mainBundle = path.join(E2E_APP_ROOT, "dist-electron", "main.cjs");
	if (
		!fs.existsSync(mainBundle) ||
		!fs.existsSync(path.join(E2E_APP_ROOT, "dist", "index.html")) ||
		!fs.existsSync(path.join(E2E_APP_ROOT, "package.json"))
	) {
		throw new Error("The app isn't built. Run `npm run build:e2e` (npm run test:e2e does it).");
	}
	if (
		process.env.E2E_COVERAGE === "1" &&
		!fs.readFileSync(mainBundle, "utf8").includes("sourceMappingURL=data:")
	) {
		throw new Error(
			"Coverage needs the e2e build's source maps. Run `npm run build:e2e` first.",
		);
	}
	resetSuiteCoverage("electron");
	return () => writeSuiteCoverage("electron");
}
