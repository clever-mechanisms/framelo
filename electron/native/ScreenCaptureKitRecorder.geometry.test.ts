import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileSwiftProbe, type SwiftProbe, swiftcAvailable } from "./testing/swiftProbe";

type Rect = [number, number, number, number];
type Crop = { request: Rect; display: Rect; scale: number };

const crops: Crop[] = [
	{ request: [100.3, 50.6, 640.2, 480.1], display: [0, 0, 1512, 982], scale: 2 },
	{ request: [-1000, 100, 333.3, 200], display: [-1440, 0, 1440, 900], scale: 1 },
	{ request: [10, 10, 0.4, 0.4], display: [0, 0, 1512, 982], scale: 2 },
	{ request: [1512.25, 0.75, 1279.6, 719.9], display: [1512, 0, 2560, 1440], scale: 2 },
	{ request: [3.1, 7.7, 1001.9, 333.3], display: [0, 0, 1920, 1080], scale: 3 },
];

const swiftRect = ([x, y, width, height]: Rect) =>
	`CGRect(x: ${x}, y: ${y}, width: ${width}, height: ${height})`;

// The crop and display maths of window and area captures, with displays as plain frames.
describe.skipIf(!swiftcAvailable)("recorder capture geometry", () => {
	let probe: SwiftProbe | undefined;
	let report: {
		crops: { rect: Rect; size: [number, number] }[];
		displaySizes: [number, number][];
		close: boolean[];
		displays: (number | null)[];
		followed: Rect[];
	};
	beforeAll(async () => {
		probe = await compileSwiftProbe(
			"capture-geometry",
			["CaptureGeometry.swift"],
			`
import CoreGraphics
import Foundation

struct Display: FramedDisplay { let frame: CGRect }
func r(_ rect: CGRect) -> [Double] { [rect.minX, rect.minY, rect.width, rect.height].map(Double.init) }

let crops: [[String: Any]] = [${crops
				.map(
					({ request, display, scale }) =>
						`(${swiftRect(request)}, ${swiftRect(display)}, ${scale})`,
				)
				.join(", ")}].map { request, display, scale in
    let source = CaptureGeometry.sourceRect(for: request, displayFrame: display, scale: scale)
    let size = CaptureGeometry.outputSize(of: source, scale: scale)
    return ["rect": r(source), "size": [size.width, size.height]]
}
let displaySizes = [
    CaptureGeometry.outputSize(ofDisplayBounds: CGRect(x: 0, y: 0, width: 1512, height: 982), scale: 2),
    CaptureGeometry.outputSize(ofDisplayBounds: CGRect(x: -1440, y: 0, width: 1440, height: 900), scale: 1),
    CaptureGeometry.outputSize(ofDisplayBounds: .zero, scale: 2),
].map { [$0.width, $0.height] }
let base = CGRect(x: 0, y: 0, width: 100, height: 100)
let close = [
    CaptureGeometry.rect(base, isCloseTo: CGRect(x: 0.4, y: -0.4, width: 100.4, height: 99.6)),
    CaptureGeometry.rect(base, isCloseTo: CGRect(x: 0.5, y: 0, width: 100, height: 100)),
    CaptureGeometry.rect(base, isCloseTo: CGRect(x: 0, y: 0, width: 100, height: 100.5)),
]
let screens = [
    Display(frame: CGRect(x: 0, y: 0, width: 1000, height: 1000)),
    Display(frame: CGRect(x: 1000, y: 0, width: 1000, height: 500)),
]
func displayIndex(_ frame: CGRect) -> Any {
    guard let display = CaptureGeometry.captureDisplay(for: frame, from: screens) else { return NSNull() }
    return screens.firstIndex { $0.frame == display.frame }!
}
let displays = [
    displayIndex(CGRect(x: 1200, y: 100, width: 200, height: 200)),
    displayIndex(CGRect(x: 900, y: 400, width: 300, height: 300)),
    displayIndex(CGRect(x: 900, y: 420, width: 400, height: 160)),
    displayIndex(CGRect(x: 5000, y: 5000, width: 10, height: 10)),
]
let initialCapture = CGRect(x: 105, y: 205, width: 790, height: 590)
let initialWindow = CGRect(x: 100, y: 200, width: 800, height: 600)
let followed = [
    CGRect(x: 300, y: 250, width: 900, height: 600),
    CGRect(x: 100, y: 200, width: 5, height: 5),
].map { r(CaptureGeometry.followedCaptureFrame(initialCaptureFrame: initialCapture, initialWindowFrame: initialWindow, windowFrame: $0)) }
let report: [String: Any] = ["crops": crops, "displaySizes": displaySizes, "close": close, "displays": displays, "followed": followed]
print(String(data: try! JSONSerialization.data(withJSONObject: report), encoding: .utf8)!)
`,
		);
		report = JSON.parse(probe.output());
	}, 240_000);
	afterAll(() => probe?.dispose());

	it("crops on whole display pixels to an even pixel size, close to the requested area", () => {
		crops.forEach(({ request, display, scale }, index) => {
			const { rect, size } = report.crops[index];
			const [x, y, width, height] = rect;
			const label = `crop ${index}`;
			for (const edge of [x, y])
				expect(edge * scale, label).toBeCloseTo(Math.round(edge * scale), 9);
			expect(size, label).toEqual([Math.round(width * scale), Math.round(height * scale)]);
			for (const pixels of size) {
				expect(pixels % 2, label).toBe(0);
				expect(pixels, label).toBeGreaterThanOrEqual(2);
			}
			// Relative to the display's top-left corner, within a pixel or two of the request.
			expect(Math.abs(x - (request[0] - display[0])), label).toBeLessThanOrEqual(0.5 / scale);
			expect(Math.abs(y - (request[1] - display[1])), label).toBeLessThanOrEqual(0.5 / scale);
			expect(Math.abs(width - Math.max(request[2], 2 / scale)), label).toBeLessThan(
				2 / scale,
			);
			expect(Math.abs(height - Math.max(request[3], 2 / scale)), label).toBeLessThan(
				2 / scale,
			);
		});
		expect(report.crops[0]).toEqual({ rect: [100.5, 50.5, 640, 480], size: [1280, 960] });
		expect(report.crops[1]).toEqual({ rect: [440, 100, 332, 200], size: [332, 200] });
	});

	it("records a whole display at every pixel, never below 2 x 2", () => {
		expect(report.displaySizes).toEqual([
			[3024, 1964],
			[1440, 900],
			[2, 2],
		]);
	});

	it("treats crops less than half a point apart as unchanged", () => {
		expect(report.close).toEqual([true, false, false]);
	});

	it("picks the display under the frame's centre, else the one it overlaps most", () => {
		expect(report.displays).toEqual([1, 0, 1, null]);
	});

	it("moves and resizes the crop with the window, keeping its inset", () => {
		expect(report.followed).toEqual([
			[305, 255, 890, 590],
			[105, 205, 2, 2],
		]);
	});
});
