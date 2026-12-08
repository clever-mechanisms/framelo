// Usage: node bench.mjs <label> <inputOrProject> [KEY=VALUE ...]
// Runs one headless smoke export, samples CPU/RSS for the whole process tree,
// and probes the output. Appends a JSON line to results.jsonl.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const WORKTREE = process.env.BENCH_WORKTREE;
if (!WORKTREE) throw new Error("BENCH_WORKTREE required");
// Outputs (out/, userdata/, results.jsonl) stay next to this script; they are gitignored.
const SCRATCH = path.dirname(new URL(import.meta.url).pathname);
// ffprobe-static's arm64 binary is built for the wrong CPU; use Homebrew's (FFPROBE_PATH overrides).
const FFPROBE = process.env.FFPROBE_PATH ?? "/opt/homebrew/bin/ffprobe";
const ELECTRON = path.join(WORKTREE, "node_modules/.bin/electron");

const [label, input, ...rest] = process.argv.slice(2);
const extraEnv = Object.fromEntries(rest.map((kv) => kv.split(/=(.*)/s).slice(0, 2)));
const outDir = path.join(SCRATCH, "out");
fs.mkdirSync(outDir, { recursive: true });
const outputPath = path.join(outDir, `${label}.mp4`);
for (const p of [outputPath, `${outputPath}.report.json`]) fs.rmSync(p, { force: true });

// Invisible by default (FRAMELO_E2E=1: accessory app, no Dock icon, no focus, opacity-0 windows).
const env = {
	...process.env,
	FRAMELO_E2E: process.env.FRAMELO_E2E ?? "1",
	FRAMELO_SMOKE_EXPORT: "1",
	FRAMELO_SMOKE_EXPORT_OUTPUT: outputPath,
	FRAMELO_SMOKE_EXPORT_USE_NATIVE: "1",
	FRAMELO_SMOKE_EXPORT_BACKEND: "auto",
	FRAMELO_SMOKE_EXPORT_QUALITY: "source",
	FRAMELO_SMOKE_EXPORT_ENCODING_MODE: "balanced",
	...(input.endsWith(".framelo")
		? { FRAMELO_SMOKE_EXPORT_PROJECT: input }
		: { FRAMELO_SMOKE_EXPORT_INPUT: input }),
	...extraEnv,
};

function snapshot() {
	const out = execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss=,time=,comm="], {
		encoding: "utf8",
	});
	const rows = out
		.trim()
		.split("\n")
		.map((line) => {
			const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
			if (!m) return null;
			const t = m[4].split(/[:.]/).map(Number);
			// formats: M:SS.cc or H:MM:SS.cc
			let secs = 0;
			if (t.length === 3) secs = t[0] * 60 + t[1] + t[2] / 100;
			else if (t.length === 4) secs = t[0] * 3600 + t[1] * 60 + t[2] + t[3] / 100;
			return { pid: +m[1], ppid: +m[2], rssKb: +m[3], cpuSec: secs, comm: m[5] };
		})
		.filter(Boolean);
	return rows;
}

const startedAt = Date.now();
const userDataDir = path.join(SCRATCH, "userdata", path.basename(WORKTREE));
fs.mkdirSync(userDataDir, { recursive: true });
const child = spawn(
	ELECTRON,
	[
		`--mute-audio`,
		`--user-data-dir=${userDataDir}`,
		...(process.env.BENCH_CDP_PORT
			? [`--remote-debugging-port=${process.env.BENCH_CDP_PORT}`]
			: []),
		WORKTREE,
	],
	{ env, stdio: ["ignore", "pipe", "pipe"] },
);
const logPath = path.join(outDir, `${label}.log`);
const log = fs.createWriteStream(logPath);
child.stdout.pipe(log);
child.stderr.pipe(log);

const cpuByPid = new Map();
const commByPid = new Map();
let peakRssKb = 0;
let peakRendererRssKb = 0;
let lastTree = new Set();
let peakFootprintKb = 0;
let peakSummaryKb = 0;
let footprintBusy = false;
const footprintTimer = setInterval(() => {
	if (footprintBusy || lastTree.size === 0) return;
	footprintBusy = true;
	const args = [];
	for (const pid of lastTree) args.push("-p", String(pid));
	import("node:child_process").then(({ execFile }) =>
		execFile("footprint", args, { maxBuffer: 1 << 24 }, (_err, stdout) => {
			footprintBusy = false;
			let total = 0;
			for (const m of String(stdout ?? "").matchAll(/Footprint: ([\d.]+) (KB|MB|GB)/g)) {
				const v = Number(m[1]);
				total += m[2] === "GB" ? v * 1024 * 1024 : m[2] === "MB" ? v * 1024 : v;
			}
			if (total > peakFootprintKb && process.env.BENCH_FOOTPRINT_DUMP)
				fs.writeFileSync(path.join(outDir, `${label}.footprint.txt`), String(stdout));
			peakFootprintKb = Math.max(peakFootprintKb, total);
			const sm = String(stdout ?? "").match(/Summary Footprint: ([\d.]+) (KB|MB|GB)/);
			if (sm) {
				const v = Number(sm[1]);
				peakSummaryKb = Math.max(
					peakSummaryKb,
					sm[2] === "GB" ? v * 1024 * 1024 : sm[2] === "MB" ? v * 1024 : v,
				);
			}
		}),
	);
}, 750);
const timer = setInterval(() => {
	try {
		const rows = snapshot();
		const tree = new Set([child.pid]);
		let grew = true;
		while (grew) {
			grew = false;
			for (const r of rows)
				if (!tree.has(r.pid) && tree.has(r.ppid)) {
					tree.add(r.pid);
					grew = true;
				}
		}
		let rss = 0;
		for (const r of rows) {
			if (!tree.has(r.pid)) continue;
			rss += r.rssKb;
			cpuByPid.set(r.pid, Math.max(cpuByPid.get(r.pid) ?? 0, r.cpuSec));
			commByPid.set(r.pid, r.comm);
			if (/Renderer/.test(r.comm)) peakRendererRssKb = Math.max(peakRendererRssKb, r.rssKb);
		}
		peakRssKb = Math.max(peakRssKb, rss);
		lastTree = tree;
	} catch {
		// A process can exit between `ps` and its footprint read; keep the last sample.
	}
}, 200);

const timeoutMs = Number(process.env.BENCH_TIMEOUT_MS ?? 900000);
const killer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
await new Promise((resolve) => child.on("exit", resolve));
clearInterval(timer);
clearInterval(footprintTimer);
clearTimeout(killer);
const wallMs = Date.now() - startedAt;

let report = null;
try {
	report = JSON.parse(fs.readFileSync(`${outputPath}.report.json`, "utf8"));
} catch {
	// No report: the run failed before writing one; the result says so.
}
let probe = null;
try {
	probe = JSON.parse(
		execFileSync(
			FFPROBE,
			[
				"-v",
				"error",
				"-count_packets",
				"-show_entries",
				"format=duration,size,bit_rate:stream=codec_name,profile,width,height,nb_read_packets,avg_frame_rate,duration,bit_rate,start_time",
				"-of",
				"json",
				outputPath,
			],
			{ encoding: "utf8" },
		),
	);
} catch {
	// No playable output to probe; the result keeps probe = null.
}

const cpuTotal = [...cpuByPid.values()].reduce((a, b) => a + b, 0);
const cpuByComm = {};
for (const [pid, s] of cpuByPid) {
	const c = path.basename(commByPid.get(pid) ?? "?");
	cpuByComm[c] = +((cpuByComm[c] ?? 0) + s).toFixed(2);
}
const v = probe?.streams?.find((s) => s.width);
const a = probe?.streams?.find((s) => !s.width);
const exportMs = report?.elapsedMs ?? null;
const outDur = probe ? Number(probe.format.duration) : null;
const result = {
	label,
	tree: path.basename(WORKTREE),
	extraEnv,
	loadavg: (await import("node:os")).loadavg().map((x) => +x.toFixed(2)),
	input: path.basename(input),
	success: report?.success ?? false,
	wallMs,
	exportMs,
	rtf: exportMs && outDur ? +(outDur / (exportMs / 1000)).toFixed(2) : null,
	cpuSec: +cpuTotal.toFixed(1),
	avgCpuPct: exportMs ? +((cpuTotal / (wallMs / 1000)) * 100).toFixed(0) : null,
	peakRssMB: Math.round(peakRssKb / 1024),
	peakRendererRssMB: Math.round(peakRendererRssKb / 1024),
	peakFootprintMB: Math.round(peakFootprintKb / 1024), // legacy: sum incl. Summary line (= 2x real)
	peakSummaryFootprintMB: Math.round(peakSummaryKb / 1024),
	sizeMB: probe ? +(Number(probe.format.size) / 1e6).toFixed(2) : null,
	kbps: probe ? Math.round(Number(probe.format.bit_rate) / 1000) : null,
	dur: outDur,
	v: v
		? `${v.codec_name}/${v.profile} ${v.width}x${v.height} ${v.avg_frame_rate} n=${v.nb_read_packets} d=${v.duration}`
		: null,
	a: a ? `${a.codec_name} d=${a.duration} st=${a.start_time}` : null,
	encoder: report?.metrics?.encoderName ?? null,
	backend: report?.metrics?.encodeBackend ?? null,
	error: report?.error ?? null,
	cpuByComm,
	metrics: report?.metrics ?? null,
};
fs.appendFileSync(path.join(SCRATCH, "results.jsonl"), `${JSON.stringify(result)}\n`);
const { metrics, cpuByComm: _c, ...brief } = result;
console.log(JSON.stringify(brief));
