import { describe, expect, it, vi } from "vitest";

vi.mock("../../appPaths", () => ({
	USER_DATA_PATH: "/tmp/framelo-user-data",
}));

import {
	DEFAULT_WHISPER_MODEL_ID,
	WHISPER_LEGACY_SMALL_MODEL_PATH,
	WHISPER_MODEL_CATALOG,
	WHISPER_MODEL_HF_COMMIT,
} from "../../ipcCore/constants";

describe("Whisper 3-tier model catalog constants", () => {
	it("defines Fast, Recommended (default), and Best tiers with pinned HF commit and SHA-256 hashes", () => {
		expect(DEFAULT_WHISPER_MODEL_ID).toBe("large-v3-turbo-q5_0");
		expect(WHISPER_MODEL_HF_COMMIT).toMatch(/^[0-9a-f]{40}$/);
		expect(WHISPER_LEGACY_SMALL_MODEL_PATH).toBe(
			"/tmp/framelo-user-data/whisper/ggml-small.bin",
		);
		expect(
			WHISPER_MODEL_CATALOG.map((entry) => [entry.id, entry.tier, entry.fileName]),
		).toEqual([
			["small-q5_1", "fast", "ggml-small-q5_1.bin"],
			["large-v3-turbo-q5_0", "recommended", "ggml-large-v3-turbo-q5_0.bin"],
			["large-v3-turbo-q8_0", "best", "ggml-large-v3-turbo-q8_0.bin"],
		]);

		for (const entry of WHISPER_MODEL_CATALOG) {
			expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
			expect(entry.sizeBytes).toBeGreaterThan(100_000_000);
			expect(entry.url).toBe(
				`https://huggingface.co/ggerganov/whisper.cpp/resolve/${WHISPER_MODEL_HF_COMMIT}/${entry.fileName}`,
			);
		}
	});
});
