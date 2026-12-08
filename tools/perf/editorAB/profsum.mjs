import fs from "node:fs";
import { INCLUSIVE_PATTERNS, printSummary, summarize } from "./lib.mjs";

for (const f of process.argv.slice(2)) {
	const prof = JSON.parse(fs.readFileSync(f, "utf8"));
	printSummary(f.split("/").pop(), summarize(prof, { top: 28, inclusive: INCLUSIVE_PATTERNS }));
}
