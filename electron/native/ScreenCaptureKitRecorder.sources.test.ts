import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { recorderSourcePath } from "./testing/swiftProbe";

// What these guard runs only inside a live ScreenCaptureKit capture, which tests must never
// start (it needs screen recording access), so they read the helper's source. Everything
// that can run without capture is tested by compiling and running it (the other
// ScreenCaptureKitRecorder.*.test.ts files).
const sources = Object.fromEntries(
	readdirSync(recorderSourcePath("."))
		.filter((name) => name.endsWith(".swift"))
		.map((name) => [name, readFileSync(recorderSourcePath(name), "utf8")]),
);

describe("ScreenCaptureKit helper source", () => {
	it("makes every capture file through makeCrashSafeWriter, so each has movie fragments", () => {
		// The fragments themselves are tested in ScreenCaptureKitRecorder.codec.test.ts.
		const writersMade = Object.entries(sources).flatMap(([name, text]) =>
			[...text.matchAll(/\bAVAssetWriter\(/g)].map(() => name),
		);
		expect(writersMade).toEqual(["WriterSettings.swift"]);
		expect(sources["WriterSettings.swift"]).toMatch(
			/func makeCrashSafeWriter[^}]*AVAssetWriter\(url: url, fileType: fileType\)\s*writer\.movieFragmentInterval = crashSafeMovieFragmentInterval/,
		);
	});

	it("asks ScreenCaptureKit for the BT.709 video-range frames the writer tags", () => {
		const recorder = sources["ScreenCaptureRecorder.swift"];
		expect(recorder).toContain(
			"streamConfig.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange",
		);
		expect(recorder).toContain("streamConfig.colorSpaceName = CGColorSpace.sRGB");
		expect(recorder).toContain(
			"streamConfig.colorMatrix = CGDisplayStream.yCbCrMatrix_ITU_R_709_2",
		);
	});

	it("routes every ScreenCaptureKit helper stdout write through synchronized writeStdoutLine", () => {
		const printCallers = Object.entries(sources).filter(([, text]) => /\bprint\(/.test(text));
		expect(printCallers).toEqual([]);
		expect(sources["RecorderService.swift"]).toContain("func writeStdoutLine(");
	});
});
