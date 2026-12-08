import { describe, expect, it } from "vitest";
import {
	benchExportEditorQuery,
	benchExportWritablePath,
	isBenchExportLaunch,
} from "./benchExportLaunch";

describe("bench export launch", () => {
	it("is off unless FRAMELO_SMOKE_EXPORT is exactly 1", () => {
		expect(isBenchExportLaunch({})).toBe(false);
		expect(isBenchExportLaunch({ FRAMELO_SMOKE_EXPORT: "true" })).toBe(false);
		expect(benchExportEditorQuery({ FRAMELO_SMOKE_EXPORT_INPUT: "/tmp/in.mp4" })).toEqual({});
		expect(isBenchExportLaunch({ FRAMELO_SMOKE_EXPORT: "1" })).toBe(true);
	});

	it("forwards the bench harness variables as editor URL parameters", () => {
		expect(
			benchExportEditorQuery({
				FRAMELO_SMOKE_EXPORT: "1",
				FRAMELO_SMOKE_EXPORT_OUTPUT: "/tmp/out.mp4",
				FRAMELO_SMOKE_EXPORT_USE_NATIVE: "1",
				FRAMELO_SMOKE_EXPORT_BACKEND: "auto",
				FRAMELO_SMOKE_EXPORT_QUALITY: "source",
				FRAMELO_SMOKE_EXPORT_ENCODING_MODE: "balanced",
				FRAMELO_SMOKE_EXPORT_PROJECT: "/tmp/plain.framelo",
				FRAMELO_SMOKE_EXPORT_MAX_ENCODE_QUEUE: "8",
				FRAMELO_SMOKE_EXPORT_GIF_FPS: "",
			}),
		).toEqual({
			benchExport: "1",
			benchOutput: "/tmp/out.mp4",
			benchUseNativeExport: "1",
			benchBackendPreference: "auto",
			benchQuality: "source",
			benchEncodingMode: "balanced",
			benchProject: "/tmp/plain.framelo",
			benchMaxEncodeQueue: "8",
		});
	});

	it("lets a renderer name only the bench output and its report", () => {
		const bench = {
			FRAMELO_SMOKE_EXPORT: "1",
			FRAMELO_SMOKE_EXPORT_OUTPUT: "/tmp/bench/out.mp4",
		};
		expect(benchExportWritablePath("/tmp/bench/out.mp4", bench)).toBe("/tmp/bench/out.mp4");
		expect(benchExportWritablePath("/tmp/bench/./out.mp4.report.json", bench)).toBe(
			"/tmp/bench/out.mp4.report.json",
		);
		expect(benchExportWritablePath("/tmp/bench/other.mp4", bench)).toBeNull();
		expect(benchExportWritablePath("/tmp/bench/out.mp4.json", bench)).toBeNull();
		expect(benchExportWritablePath(42, bench)).toBeNull();
		expect(benchExportWritablePath("", bench)).toBeNull();
		expect(
			benchExportWritablePath("/tmp/bench/out.mp4", {
				FRAMELO_SMOKE_EXPORT_OUTPUT: "/tmp/bench/out.mp4",
			}),
		).toBeNull();
		expect(benchExportWritablePath("/tmp/out.mp4", { FRAMELO_SMOKE_EXPORT: "1" })).toBeNull();
	});

	it("forwards the native flag only when it is exactly 1", () => {
		expect(
			benchExportEditorQuery({
				FRAMELO_SMOKE_EXPORT: "1",
				FRAMELO_SMOKE_EXPORT_USE_NATIVE: "0",
			}),
		).toEqual({ benchExport: "1" });
	});
});
