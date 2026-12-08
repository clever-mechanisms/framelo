/**
 * The benchmark launch (`FRAMELO_SMOKE_EXPORT=1`, what the `tools/perf` bench and
 * `scripts/benchmark*` run): the app opens the input, exports it with no one at the controls and
 * writes `<output>.report.json` for the harness.
 */
import path from "node:path";
import { expect, probeVideo, test } from "./fixtures";
import { runBenchExport } from "./support/bench";

test("a benchmark launch exports its input on its own and reports how it went", async ({
	launch,
	profile,
}) => {
	const input = await profile.addMedia("clip-4s-720p.mp4");
	const output = path.join(profile.exportsDir, "bench.mp4");
	const report = await runBenchExport(launch, {
		input,
		output,
		settings: { USE_NATIVE: "1" },
	});
	expect(report).toMatchObject({
		success: true,
		phase: "saved",
		format: "mp4",
		outputPath: output,
	});
	expect((report.progressSamples as unknown[]).length).toBeGreaterThan(0);
	expect(await probeVideo(output)).toMatchObject({ codec: "h264", width: 1280, height: 720 });
});
