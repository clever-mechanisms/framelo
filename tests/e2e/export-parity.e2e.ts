/**
 * Export parity: a project exported with the sheet's defaults (MP4, original size, 30 fps,
 * Balanced, H.264, native path first) must decode to exactly the same frames as before.
 * The digest is the md5 of `ffmpeg -i out.mp4 -f framemd5 -` (frameDigest), so it covers every
 * decoded pixel and frame time but no container metadata. Its header names the Lavf version of
 * the bundled ffmpeg-static, so updating that package also means re-baselining.
 *
 * The plain case renders the editor's defaults (wallpaper, padding, shadow, cursor), so changing a
 * default changes its digest on purpose. The zoom case is modelled on `tools/perf/inputs/`
 * zoom_legacy.framelo: legacy camera, full zoom motion blur, connected zooms and an auto zoom
 * that follows the cursor.
 *
 * Re-baselining after an intentional render change: run
 *   npm run build:e2e && npx playwright test -c playwright.electron.config.ts export-parity --repeat-each=3
 * check that every attempt of every run received the same new digest, look at the new export (a
 * failing test keeps its profile; the path is in the report), then paste it into PARITY_CASES.
 *
 * E2E_PARITY_INPUTS=tools/perf/inputs also exports that folder's 60 s plain_default and
 * zoom_legacy projects (3440×1440 → 2560×1440 at 30 fps; ~1 min each on a busy machine).
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
	dismissPermissionsOnboarding,
	exists,
	expect,
	exportTo,
	frameDigest,
	openExportSheet,
	type Page,
	test,
	timelineClips,
} from "./fixtures";
import type { FrameloApp, LaunchOptions } from "./support/app";
import type { FrameloProfile } from "./support/profile";
import { writeCursorTelemetry, writeProject } from "./support/projects";

test.setTimeout(240_000);

/** A cursor drifting across the 4 s clip on a wave, clicking twice (sampled at 30 Hz). */
function cursorPath(): [number, number, number][] {
	return Array.from({ length: 122 }, (_, index) => {
		const t = index / 121;
		const cx = 0.2 + 0.6 * t;
		const cy = 0.5 + 0.2 * Math.sin(t * Math.PI * 3);
		return [index * 33, Math.round(cx * 1e4) / 1e4, Math.round(cy * 1e4) / 1e4];
	});
}

/** The 4 s 720p fixture clip with moving cursor telemetry, opened by a project with `editor`. */
async function writeParityProject(
	profile: FrameloProfile,
	name: string,
	editor: Record<string, unknown>,
): Promise<string> {
	const video = await profile.addMedia("clip-4s-720p.mp4", `${name}.mp4`);
	await writeCursorTelemetry(video, cursorPath(), [990, 2970]);
	return writeProject(path.join(profile.mediaDir, `${name}.frame`), video, editor);
}

type ParityCase = {
	name: string;
	writeProject: (profile: FrameloProfile) => Promise<string>;
	digest: string;
};

const PARITY_CASES: ParityCase[] = [
	{
		name: "plain",
		writeProject: (profile) => writeParityProject(profile, "Parity plain", {}),
		digest: "009d77d995dc7a5d21900b9363563023",
	},
	{
		name: "zoom",
		writeProject: (profile) =>
			writeParityProject(profile, "Parity zoom", {
				zoomEngine: "legacy",
				zoomMotionBlur: 1,
				connectZooms: true,
				zoomRegions: [
					{ id: "z1", startMs: 300, endMs: 1300, depth: 3, focus: { cx: 0.3, cy: 0.4 } },
					{ id: "z2", startMs: 1500, endMs: 2400, depth: 2, focus: { cx: 0.7, cy: 0.6 } },
					{
						id: "z3",
						startMs: 2600,
						endMs: 3700,
						depth: 4,
						focus: { cx: 0.5, cy: 0.5 },
						mode: "auto",
					},
				],
			}),
		digest: "58f10cf48e531aad2b9a1bd6e23d4281",
	},
];

/**
 * The 60 s projects as this harness exports them. The QUALITY-PLAN values from the bench
 * (plain_default 8e804719…, zoom_legacy 96146adc…) come from a normal, visible app launch and
 * don't reproduce here: the FRAMELO_E2E app gives these instead, both through the sheet and
 * through the bench's smoke export, and the same on main before the Biome pass (18473c0a).
 */
const TOOLS_CASES = [
	{ name: "plain_default", digest: "299d5eacbd563bc50d2a10c72b9bd582" },
	{ name: "zoom_legacy", digest: "3dd47c7dfb5b8bb6099fe2e6d07bceb5" },
];

/** The encode path the exporter logs ("native" or "WebCodecs"), once it has started. */
function watchEncodePath(editor: Page): () => string | null {
	let encodePath: string | null = null;
	editor.on("console", (message) => {
		const match = message.text().match(/^\[VideoExporter\] Using (.+) encode path$/);
		if (match) encodePath = match[1];
	});
	return () => encodePath;
}

/** Opens `project` from Finder, exports it with the sheet's defaults and returns the digest. */
async function exportDigest(
	launch: (options: LaunchOptions) => Promise<FrameloApp>,
	profile: FrameloProfile,
	project: string,
	attempt: number,
): Promise<string> {
	const app = await launch({ args: [project] });
	const editor = await app.window("editor");
	const encodePath = watchEncodePath(editor);
	// Only the profile's first launch asks for permissions.
	if (attempt === 1) await dismissPermissionsOnboarding(editor);
	await expect(timelineClips(editor).first()).toBeVisible();

	const output = path.join(profile.exportsDir, `${path.parse(project).name} ${attempt}.mp4`);
	await exportTo(app, await openExportSheet(editor), output);
	await expect.poll(() => exists(output)).toBe(true);
	expect(encodePath()).toBe("native");
	// Quit before the next attempt: a second instance would only hand its project to this one.
	await app.close();
	return frameDigest(output);
}

/**
 * VideoToolbox doesn't always encode identical frames identically when the machine is busy
 * (a few bytes per frame, ~56 dB PSNR apart), so a mismatch is exported again, up to
 * EXPORT_ATTEMPTS times. A real render change misses the baseline on every attempt.
 */
const EXPORT_ATTEMPTS = 3;

async function expectBaselineExport(
	launch: (options: LaunchOptions) => Promise<FrameloApp>,
	profile: FrameloProfile,
	project: string,
	baseline: string,
) {
	const digests: string[] = [];
	while (digests.length < EXPORT_ATTEMPTS && !digests.includes(baseline)) {
		digests.push(await exportDigest(launch, profile, project, digests.length + 1));
	}
	if (digests.length > 1) {
		test.info().annotations.push({ type: "parity attempts", description: digests.join(", ") });
	}
	expect(digests, `framemd5 digests of ${path.basename(project)}`).toContain(baseline);
}

for (const parity of PARITY_CASES) {
	test(`the ${parity.name} parity project exports the same frames as its baseline`, async ({
		launch,
		profile,
	}) => {
		const project = await parity.writeProject(profile);
		await expectBaselineExport(launch, profile, project, parity.digest);
	});
}

const toolsInputs = process.env.E2E_PARITY_INPUTS;

for (const tools of TOOLS_CASES) {
	test(`the tools/perf ${tools.name} project exports the same frames as its baseline`, async ({
		launch,
		profile,
	}) => {
		test.skip(!toolsInputs, "set E2E_PARITY_INPUTS to tools/perf/inputs");
		test.setTimeout(900_000);
		// A copy, so nothing the editor saves lands in tools/perf/inputs; it still points at its clip.
		const project = path.join(profile.mediaDir, `${tools.name}.framelo`);
		await fs.copyFile(path.join(toolsInputs ?? "", `${tools.name}.framelo`), project);
		await expectBaselineExport(launch, profile, project, tools.digest);
	});
}
