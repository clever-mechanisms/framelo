import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const MIX_TEMP_INFIX = ".mix-";
const MIX_TEMP_SUFFIX = ".tmp";

/**
 * Where a system + microphone mix of `videoPath` is written before it replaces the
 * video. A non-media extension keeps the partial file out of the Videos library.
 */
export function createAudioMixTempPath(videoPath: string) {
	return `${videoPath}${MIX_TEMP_INFIX}${randomUUID()}${MIX_TEMP_SUFFIX}`;
}

/**
 * Mix staging files left next to `videoPath` (a crash or quit during the mix, or a
 * finished mix that was never published). Their names are random, so they cannot be
 * listed up front like the other capture sidecars.
 */
export async function findAudioMixTempPaths(videoPath: string): Promise<string[]> {
	const directory = path.dirname(videoPath);
	const prefix = `${path.basename(videoPath)}${MIX_TEMP_INFIX}`;
	let names: string[];
	try {
		names = await fs.readdir(directory);
	} catch {
		return [];
	}
	return names
		.filter((name) => name.startsWith(prefix) && name.endsWith(MIX_TEMP_SUFFIX))
		.map((name) => path.join(directory, name));
}
