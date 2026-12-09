import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	compileSwiftProbe,
	recorderSourcePath,
	type SwiftProbe,
	swiftcAvailable,
} from "./testing/swiftProbe";

describe.skipIf(!swiftcAvailable)("frame activity sidecar", () => {
	let probe: SwiftProbe;
	beforeAll(async () => {
		const sources = readdirSync(recorderSourcePath(".")).filter(
			(file) => file.endsWith(".swift") && file !== "main.swift",
		);
		probe = await compileSwiftProbe(
			"frame-activity",
			sources,
			`
import Foundation
let url = URL(fileURLWithPath: CommandLine.arguments[1])
var tracker = DirtyRectTracker()
func frame(_ time: Double, _ rects: [CGRect]) {
    tracker.recordFrame(timeMs: time, dirtyRects: rects, frameWidth: 100, frameHeight: 100)
}
func rect(_ x: Int, _ y: Int, _ width: Int, _ height: Int) -> CGRect {
    CGRect(x: x, y: y, width: width, height: height)
}
switch url.lastPathComponent {
case "decode-dirty":
    let first = CGRect(x: 10, y: 20, width: 30, height: 40)
    let second = CGRect(x: 50, y: 60, width: 70, height: 80)
    let mixed: [Any] = [NSValue(rect: first), second.dictionaryRepresentation as NSDictionary, "ignored"]
    let decoded = decodeDirtyRects(mixed)
    for r in decoded {
        writeStdoutLine("\\(Int(r.origin.x)),\\(Int(r.origin.y)),\\(Int(r.width)),\\(Int(r.height))")
    }
    exit(0)
case "noise": frame(0, [rect(0, 0, 1, 1), rect(150, 0, 100, 100)])
case "limits":
    let regions = (0..<9).map { rect(($0 % 3) * 32, ($0 / 3) * 32, 10, 10) }
    frame(0, regions)
    for i in 1...12010 { frame(Double(i * 100), [rect(0,0,10,10)]) }
default:
    frame(5, [rect(-10, 0, 30, 20), rect(10, 0, 20, 20)])
    frame(90, [rect(32, 0, 10, 20)])
    frame(100, [rect(0, 0, 70, 100)])
    frame(200, [rect(0, 0, 75, 100)])
    frame(250, [rect(20, 0, 10, 20)])
}
try tracker.writeActivitySidecar(forVideoURL: url)
print(formatWindowBoundsLine(CGRect(x: -50.125, y: 37.5, width: 640, height: 480)))
`,
		);
	}, 240_000);
	afterAll(() => probe?.dispose());

	function read(name: string) {
		const path = join(probe.directory, name);
		probe.output([path]);
		return JSON.parse(readFileSync(path + ".activity.json", "utf8"));
	}

	it("formats global window bounds and skips empty activity", () => {
		const path = join(probe.directory, "noise");
		expect(probe.output([path]).trim()).toBe("WINDOW_BOUNDS:-50.12:37.50:640.00:480.00");
		expect(existsSync(path + ".activity.json")).toBe(false);
	});
	it("clips, merges nearby regions, counts union area and coalesces by video time", () => {
		const result = read("screen.mp4");
		expect(result.version).toBe(1);
		expect(result.dirtyRects).toHaveLength(3);
		const [first, threshold, transition] = result.dirtyRects;
		expect(first.timeMs).toBe(0);
		expect(first.rects).toHaveLength(1);
		expect(first.rects[0].width).toBeCloseTo(0.42);
		expect(first.totalCoverage).toBeCloseTo(0.06);
		expect(threshold.isFullScreenTransition).toBe(false);
		expect(transition).toMatchObject({
			timeMs: 200,
			totalCoverage: 0.75,
			isFullScreenTransition: true,
		});
	});
	it("caps each bucket and the sidecar", () => {
		const { dirtyRects } = read("limits");
		expect(dirtyRects).toHaveLength(12000);
		expect(dirtyRects[0].rects).toHaveLength(8);
	});
	it("decodes SCStreamFrameInfo.dirtyRects from both NSValue and NSDictionary", () => {
		const path = join(probe.directory, "decode-dirty");
		expect(probe.output([path]).trim().split("\n")).toEqual(["10,20,30,40", "50,60,70,80"]);
	});
});
