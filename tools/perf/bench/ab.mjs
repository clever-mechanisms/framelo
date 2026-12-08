// node ab.mjs <reps> <input> <labelA> "<ENV_A k=v,...>" <labelB> "<ENV_B>" [...more pairs]
// Interleaves variants rep by rep, prints median/min export ms per variant.
import { execFileSync } from "node:child_process";

const [reps, input, ...rest] = process.argv.slice(2);
const variants = [];
for (let i = 0; i < rest.length; i += 2)
	variants.push({
		label: rest[i],
		env: rest[i + 1] ? rest[i + 1].split(",").filter(Boolean) : [],
	});
const results = Object.fromEntries(variants.map((v) => [v.label, []]));
for (let r = 0; r < Number(reps); r++) {
	for (const v of variants) {
		const benchEnv = { ...process.env };
		const appEnv = [];
		for (const kv of v.env) {
			if (kv.startsWith("BENCH_")) {
				const [k, val] = kv.split(/=(.*)/s);
				benchEnv[k] = val;
			} else appEnv.push(kv);
		}
		const out = execFileSync(
			"node",
			[
				new URL("./bench.mjs", import.meta.url).pathname,
				`${v.label}_r${r}`,
				input,
				...appEnv,
			],
			{ encoding: "utf8", maxBuffer: 1 << 26, env: benchEnv },
		);
		const line = JSON.parse(out.trim().split("\n").pop());
		results[v.label].push(line);
		console.log(
			v.label,
			r,
			line.exportMs,
			line.rtf,
			line.sizeMB,
			line.success ? "" : line.error,
		);
	}
}
for (const v of variants) {
	const ms = results[v.label].map((x) => x.exportMs).sort((a, b) => a - b);
	const cpu = results[v.label].map((x) => x.cpuSec).sort((a, b) => a - b);
	const rss = results[v.label].map((x) => x.peakRssMB).sort((a, b) => a - b);
	const fp = results[v.label].map((x) => x.peakFootprintMB).sort((a, b) => a - b);
	const med = (a) => a[Math.floor(a.length / 2)];
	const last = results[v.label].at(-1);
	console.log(
		JSON.stringify({
			variant: v.label,
			medianMs: med(ms),
			minMs: ms[0],
			rtfMedian: +((last.dur ?? 0) / (med(ms) / 1000)).toFixed(2),
			cpuSecMedian: med(cpu),
			peakRssMedianMB: med(rss),
			peakFootprintMedianMB: med(fp),
			sizeMB: last.sizeMB,
			kbps: last.kbps,
			v: last.v,
			a: last.a,
		}),
	);
}
