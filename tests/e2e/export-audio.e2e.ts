import path from "node:path";
import {
	audioPeakDb,
	dismissPermissionsOnboarding,
	exists,
	expect,
	exportTo,
	importVideo,
	openExportSheet,
	probeVideo,
	test,
	writeClip,
	writeTone,
} from "./fixtures";
import type { FrameloProfile } from "./support/profile";

test.setTimeout(180_000);

type Recording = {
	name: string;
	/** Writes the recording (and its sidecars) and returns the video's path. */
	write: (profile: FrameloProfile) => Promise<string>;
};

const AAC_MP4: Recording = {
	name: "an MP4 with AAC sound",
	write: async (profile) => {
		const video = path.join(profile.mediaDir, "Demo.mp4");
		await writeClip(video, { seconds: 2, toneHz: 440 });
		return video;
	},
};

const OPUS_WEBM: Recording = {
	name: "a WebM with Opus sound",
	write: async (profile) => {
		const video = path.join(profile.mediaDir, "Browser capture.webm");
		await writeClip(video, { seconds: 2, toneHz: 440 });
		return video;
	},
};

const SYSTEM_SIDECAR: Recording = {
	name: "a silent MP4 with a system-audio sidecar",
	write: async (profile) => {
		const video = path.join(profile.mediaDir, "Screen.mp4");
		await writeClip(video, { seconds: 2 });
		await writeTone(path.join(profile.mediaDir, "Screen.system.m4a"), {
			seconds: 2,
			toneHz: 330,
		});
		return video;
	},
};

const MIC_WAV_SIDECAR: Recording = {
	name: "an MP4 with sound and a browser microphone WAV",
	write: async (profile) => {
		const video = path.join(profile.mediaDir, "Talk.mp4");
		await writeClip(video, { seconds: 2, toneHz: 440 });
		await writeTone(path.join(profile.mediaDir, "Talk.mic.wav"), { seconds: 2, toneHz: 660 });
		return video;
	},
};

async function expectAudibleVideo(output: string) {
	await expect.poll(() => exists(output)).toBe(true);
	const result = await probeVideo(output);
	expect(result).toMatchObject({ codec: "h264", hasAudio: true });
	expect(result.durationSec).toBeCloseTo(2, 0);
	expect(await audioPeakDb(output)).toBeGreaterThan(-30);
}

for (const recording of [AAC_MP4, OPUS_WEBM, SYSTEM_SIDECAR, MIC_WAV_SIDECAR]) {
	test(`exporting ${recording.name} keeps its sound`, async ({ launch, profile }) => {
		const video = await recording.write(profile);
		const app = await launch();
		const editor = await app.window("editor");
		await dismissPermissionsOnboarding(editor);
		await importVideo(app, editor, video);

		const output = path.join(profile.exportsDir, "Export.mp4");
		await exportTo(app, await openExportSheet(editor), output);
		await expectAudibleVideo(output);
	});
}
