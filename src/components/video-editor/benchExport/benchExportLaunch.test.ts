import { describe, expect, it } from "vitest";

import { readBenchExportLaunch } from "./benchExportLaunch";

describe("readBenchExportLaunch", () => {
	it("is null unless the URL marks a bench launch", () => {
		expect(readBenchExportLaunch("?benchInput=/tmp/input.mp4")).toBeNull();
		expect(readBenchExportLaunch("")).toBeNull();
	});

	it("parses the bench launch query contract", () => {
		const launch = readBenchExportLaunch(
			"?benchExport=1" +
				"&benchInput=/tmp/input.mp4" +
				"&benchOutput=/tmp/output.mp4" +
				"&benchUseNativeExport=1" +
				"&benchEncodingMode=quality" +
				"&benchShadowIntensity=0" +
				"&benchWebcamInput=/tmp/webcam.mp4" +
				"&benchWebcamShadow=1.5" +
				"&benchWebcamSize=0.75" +
				"&benchBackendPreference=webcodecs" +
				"&benchRenderBackend=webgpu" +
				"&benchMaxEncodeQueue=8" +
				"&benchMaxDecodeQueue=9" +
				"&benchMaxPendingFrames=10" +
				"&benchQuality=source" +
				"&benchFps=60" +
				"&benchVideoCodec=hevc",
		);

		expect(launch).toEqual({
			source: {
				inputPath: "/tmp/input.mp4",
				webcamInputPath: "/tmp/webcam.mp4",
				webcamShadow: 1.5,
				webcamSize: 0.75,
			},
			exportOverrides: {
				quality: "source",
				encodingMode: "quality",
				frameRate: 60,
				videoCodec: "hevc",
				backendPreference: "webcodecs",
				shadowIntensity: 0,
				renderBackend: "webgpu",
				maxEncodeQueue: 8,
				maxDecodeQueue: 9,
				maxPendingFrames: 10,
				outputPath: "/tmp/output.mp4",
			},
			gifFrameRate: undefined,
		});
	});

	it("opens a named project instead of the input recording", () => {
		expect(
			readBenchExportLaunch(
				"?benchExport=1&benchProject=/tmp/project.framelo&benchInput=/tmp/input.mp4",
			)?.source,
		).toEqual({ projectPath: "/tmp/project.framelo" });
	});

	it("picks the native or WebCodecs encoder when no backend is named", () => {
		const backendOf = (query: string) =>
			readBenchExportLaunch(`?benchExport=1${query}`)?.exportOverrides.backendPreference;
		expect(backendOf("&benchUseNativeExport=1")).toBe("native");
		expect(backendOf("&benchUseNativeExport=1&benchBackendPreference=auto")).toBe("auto");
		// "breeze" is the native encoder's old name, still passed by older bench scripts.
		expect(backendOf("&benchBackendPreference=breeze")).toBe("native");
		expect(backendOf("&benchBackendPreference=native")).toBe("native");
		expect(backendOf("")).toBe("webcodecs");
	});

	it("parses a GIF frame rate and drops rates Cap does not offer", () => {
		expect(readBenchExportLaunch("?benchExport=1&benchGifFps=20")?.gifFrameRate).toBe(20);
		expect(
			readBenchExportLaunch("?benchExport=1&benchGifFps=60")?.gifFrameRate,
		).toBeUndefined();
	});

	it("drops invalid optional values", () => {
		const launch = readBenchExportLaunch(
			"?benchExport=1" +
				"&benchEncodingMode=slow" +
				"&benchShadowIntensity=-1" +
				"&benchWebcamShadow=nan" +
				"&benchWebcamSize=-0.1" +
				"&benchBackendPreference=ffmpeg" +
				"&benchRenderBackend=canvas" +
				"&benchMaxEncodeQueue=0" +
				"&benchMaxDecodeQueue=-4" +
				"&benchMaxPendingFrames=abc" +
				"&benchQuality=ultra" +
				"&benchFps=25" +
				"&benchVideoCodec=vp9",
		);

		expect(launch?.source).toMatchObject({ webcamShadow: undefined, webcamSize: undefined });
		expect(launch?.exportOverrides).toEqual({
			quality: undefined,
			encodingMode: undefined,
			frameRate: undefined,
			videoCodec: undefined,
			backendPreference: "webcodecs",
			shadowIntensity: undefined,
			renderBackend: undefined,
			maxEncodeQueue: undefined,
			maxDecodeQueue: undefined,
			maxPendingFrames: undefined,
			outputPath: null,
		});
	});
});
