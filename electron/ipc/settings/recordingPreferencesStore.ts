import fs from "node:fs/promises";
import path from "node:path";
import type { RecordingPreferences } from "../../../shared/ipc/types";
import { parseJsonWithByteOrderMark } from "../../ipcCore/utils";

export interface RecordingPreferencesPatch extends RecordingPreferences {
	// Main-process only: set through the folder picker (`persistRecordingsDirectorySetting`).
	recordingsDir?: string;
}

const RENDERER_PREFERENCE_TYPES = {
	microphoneEnabled: "boolean",
	microphoneDeviceId: "string",
	systemAudioEnabled: "boolean",
	webcamEnabled: "boolean",
	webcamDeviceId: "string",
} as const satisfies Record<keyof RecordingPreferences, "boolean" | "string">;

/**
 * Keeps only the renderer-writable preferences from an IPC payload. Anything else, such as
 * `recordingsDir`, is dropped so the recordings folder only changes through the folder picker.
 * `undefined` is kept for a known key: it clears a stored device id.
 */
export function pickRendererRecordingPreferences(value: unknown): RecordingPreferences {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const source = value as Record<string, unknown>;
	const picked: Record<string, unknown> = {};
	for (const [key, type] of Object.entries(RENDERER_PREFERENCE_TYPES)) {
		if (!(key in source)) continue;
		const field = source[key];
		if (field === undefined || typeof field === type) picked[key] = field;
	}
	return picked as RecordingPreferences;
}

// All users of the settings file share a queue, including the library directory picker.
const operationQueues = new Map<string, Promise<void>>();

export function createRecordingPreferencesStore(filePath: string) {
	const queueKey = path.resolve(filePath);

	const readFile = async (): Promise<Record<string, unknown>> => {
		try {
			const content = await fs.readFile(filePath, "utf-8");
			const parsed = parseJsonWithByteOrderMark<unknown>(content);
			return parsed && typeof parsed === "object" && !Array.isArray(parsed)
				? (parsed as Record<string, unknown>)
				: {};
		} catch {
			return {};
		}
	};

	return {
		async read(): Promise<Record<string, unknown>> {
			await operationQueues.get(queueKey);
			return readFile();
		},
		async update(patch: RecordingPreferencesPatch): Promise<void> {
			const operation = (operationQueues.get(queueKey) ?? Promise.resolve()).then(
				async () => {
					const existing = await readFile();
					await fs.writeFile(
						filePath,
						JSON.stringify({ ...existing, ...patch }, null, 2),
						"utf-8",
					);
				},
			);
			const settled = operation.catch(() => undefined);
			operationQueues.set(queueKey, settled);
			void settled.then(() => {
				if (operationQueues.get(queueKey) === settled) operationQueues.delete(queueKey);
			});
			await operation;
		},
	};
}
