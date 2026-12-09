import path from "node:path";
import { getKeystrokesPathForVideo } from "../../../src/lib/keystrokes";
import { getActivityPathForVideo } from "../cursor/dirtyRects";

// Only capture sidecars belonging to this exact recording, never adjacent recordings or projects.
export function belongsToRecording(name: string, video: string) {
	const stem = video.slice(0, -path.extname(video).length);
	return (
		name === video ||
		name === `${video}.cursor.json` ||
		name === getActivityPathForVideo(video) ||
		name === getKeystrokesPathForVideo(video) ||
		(name.startsWith(`${stem}.`) &&
			/\.(?:system|mic|microphone|audio|webcam)\.(?:wav|webm|mp4|m4a)(?:\.json)?$/i.test(
				name,
			)) ||
		name === `${stem}.framelo-session.json` ||
		name === `${stem}.framelo-capture.json` ||
		name === `${stem}.recording-session.json` ||
		(name.startsWith(`${stem}-webcam.`) && /\.(?:mp4|webm|mov|mkv|avi)$/i.test(name))
	);
}

/**
 * Every file in the recordings folder that a fresh recording owns: the video, its sidecars
 * (audio, cursor, keystrokes, session and capture manifests, webcam visibility ranges,
 * recording diagnostics) and the webcam file the session links to, which a browser webcam
 * recorder may have named with its own timestamp. `names` are the folder's entries; the
 * result keeps their order.
 */
export function selectRecordingBundleFiles(
	names: readonly string[],
	video: string,
	linkedWebcam?: string | null,
): string[] {
	const webcam = linkedWebcam && linkedWebcam !== video ? linkedWebcam : null;
	const stem = video.slice(0, -path.extname(video).length);
	return names.filter(
		(name) =>
			belongsToRecording(name, video) ||
			name === `${video}.webcam-ranges.json` ||
			name === `${stem}.recording-diagnostics.json` ||
			(webcam !== null && name === webcam),
	);
}
