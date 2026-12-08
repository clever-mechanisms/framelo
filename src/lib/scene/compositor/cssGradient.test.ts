import { describe, expect, it, vi } from "vitest";
import { GRADIENTS } from "@/lib/scene/frame/lookConstants";
import {
	type CssColorStop,
	type CssGradient,
	getLinearGradientAngle,
	getLinearGradientLine,
	getRadialGradientRadii,
	paintCssGradient,
	parseCssGradient,
	resolveColorStopOffsets,
} from "./cssGradient";

const pct = (value: number) => ({ value, unit: "%" as const });
const px = (value: number) => ({ value, unit: "px" as const });
const stop = (color: string, position: CssColorStop["position"] = null) => ({ color, position });

function closeTo(actual: Record<string, number>, expected: Record<string, number>) {
	for (const [key, value] of Object.entries(expected)) {
		expect(actual[key], key).toBeCloseTo(value, 4);
	}
}

function expectCalledCloseTo(mock: { mock: { calls: unknown[][] } }, expected: number[]) {
	expect(mock.mock.calls).toHaveLength(1);
	const args = mock.mock.calls[0] as number[];
	expect(args).toHaveLength(expected.length);
	expected.forEach((value, index) => expect(args[index], `arg ${index}`).toBeCloseTo(value, 6));
}

describe("parseCssGradient", () => {
	it("reads an angle and stops with positions", () => {
		expect(parseCssGradient("linear-gradient(120deg, #d4fc79 0%, #96e6a1 100%)")).toEqual({
			kind: "linear",
			direction: { kind: "angle", degrees: 120 },
			stops: [stop("#d4fc79", pct(0)), stop("#96e6a1", pct(100))],
		});
	});

	it("keeps functional colours whole (commas inside parentheses)", () => {
		const gradient = parseCssGradient(
			"linear-gradient( 111.6deg,  rgba(0,56,68,1) 0%, rgba(231, 148, 6, 1) 88.6% )",
		);
		expect(gradient?.stops).toEqual([
			stop("rgba(0,56,68,1)", pct(0)),
			stop("rgba(231, 148, 6, 1)", pct(88.6)),
		]);
		expect(
			parseCssGradient("linear-gradient(hsl(10 50% 50% / 0.5), hsla(0, 0%, 0%, 1))")?.stops,
		).toEqual([stop("hsl(10 50% 50% / 0.5)"), stop("hsla(0, 0%, 0%, 1)")]);
	});

	it("defaults the direction to bottom and reads `to` sides and corners", () => {
		expect(parseCssGradient("linear-gradient(red, blue)")).toMatchObject({
			direction: { kind: "angle", degrees: 180 },
			stops: [stop("red"), stop("blue")],
		});
		expect(parseCssGradient("linear-gradient(to top, red, blue)")?.kind).toBe("linear");
		expect(parseCssGradient("linear-gradient(to top, red, blue)")).toMatchObject({
			direction: { kind: "to", x: 0, y: -1 },
		});
		expect(parseCssGradient("linear-gradient(to bottom left, red, blue)")).toMatchObject({
			direction: { kind: "to", x: -1, y: 1 },
		});
		expect(parseCssGradient("linear-gradient(to left left, red, blue)")).toBeNull();
	});

	it("converts angle units", () => {
		const degrees = (value: string) => {
			const gradient = parseCssGradient(`linear-gradient(${value}, red, blue)`);
			return gradient?.kind === "linear" && gradient.direction.kind === "angle"
				? gradient.direction.degrees
				: null;
		};
		expect(degrees("0.25turn")).toBeCloseTo(90);
		expect(degrees("100grad")).toBeCloseTo(90);
		expect(degrees(`${Math.PI}rad`)).toBeCloseTo(180);
		expect(degrees("0")).toBe(0);
	});

	it("splits a stop with two positions into two stops", () => {
		expect(parseCssGradient("linear-gradient(red 10% 20%, blue)")?.stops).toEqual([
			stop("red", pct(10)),
			stop("red", pct(20)),
			stop("blue"),
		]);
	});

	it("reads radial shape, size and position", () => {
		expect(
			parseCssGradient(
				"radial-gradient( circle farthest-corner at 3.2% 49.6%,  rgba(80,12,139,0.87) 0%, rgba(161,10,144,0.72) 83.6% )",
			),
		).toEqual({
			kind: "radial",
			shape: "circle",
			size: { kind: "farthest-corner" },
			position: { x: pct(3.2), y: pct(49.6) },
			stops: [stop("rgba(80,12,139,0.87)", pct(0)), stop("rgba(161,10,144,0.72)", pct(83.6))],
		});
		expect(parseCssGradient("radial-gradient(#000, #fff)")).toMatchObject({
			shape: "ellipse",
			size: { kind: "farthest-corner" },
			position: { x: pct(50), y: pct(50) },
		});
		expect(parseCssGradient("radial-gradient(at top left, #000, #fff)")).toMatchObject({
			position: { x: pct(0), y: pct(0) },
		});
		expect(parseCssGradient("radial-gradient(40px at bottom, #000, #fff)")).toMatchObject({
			shape: "circle",
			size: { kind: "explicit", x: px(40), y: px(40) },
			position: { x: pct(50), y: pct(100) },
		});
		expect(parseCssGradient("radial-gradient(ellipse 20% 30px, #000, #fff)")).toMatchObject({
			size: { kind: "explicit", x: pct(20), y: px(30) },
		});
	});

	it("rejects what it cannot draw", () => {
		expect(parseCssGradient("linear-gradient(red)")).toBeNull();
		expect(parseCssGradient("linear-gradient(red, 50%, blue)")).toBeNull();
		expect(parseCssGradient("linear-gradient(10px, red, blue)")).toBeNull();
		expect(parseCssGradient("linear-gradient(red calc(10% + 2px), blue)")).toBeNull();
		expect(parseCssGradient("repeating-linear-gradient(red, blue)")).toBeNull();
		expect(parseCssGradient("radial-gradient(circle 10%, red, blue)")).toBeNull();
		expect(parseCssGradient("#fff")).toBeNull();
	});

	it("reads decimal lengths and angles", () => {
		expect(parseCssGradient("linear-gradient(.5turn, red 12.5%, blue 3.px)")).toEqual({
			kind: "linear",
			direction: { kind: "angle", degrees: 180 },
			stops: [
				{ color: "red", position: pct(12.5) },
				{ color: "blue", position: px(3) },
			],
		});
	});

	it("rejects long digit runs without backtracking", () => {
		const digits = "1".repeat(50_000);
		const started = performance.now();
		expect(parseCssGradient(`radial-gradient(circle ${digits}x, red, blue)`)).toBeNull();
		expect(
			parseCssGradient(`linear-gradient(${digits}.${digits}q, red, blue)`)?.stops,
		).toHaveLength(3);
		expect(performance.now() - started).toBeLessThan(500);
	});

	it("parses every Look tab preset", () => {
		for (const preset of GRADIENTS) {
			const gradient = parseCssGradient(preset);
			expect(gradient, preset).not.toBeNull();
			const colors = preset.match(/#[0-9a-f]{3,8}|rgba?\([^)]*\)/gi) ?? [];
			expect(
				gradient?.stops.map((entry) => entry.color),
				preset,
			).toEqual(colors);
		}
	});
});

describe("linear gradient geometry", () => {
	it("maps `to` keywords to CSS angles on the box", () => {
		expect(getLinearGradientAngle({ kind: "to", x: 0, y: -1 }, 200, 100)).toBe(0);
		expect(getLinearGradientAngle({ kind: "to", x: 1, y: 0 }, 200, 100)).toBe(90);
		expect(getLinearGradientAngle({ kind: "to", x: 0, y: 1 }, 200, 100)).toBe(180);
		expect(getLinearGradientAngle({ kind: "to", x: -1, y: 0 }, 200, 100)).toBe(270);
		// A square's corners are the diagonals.
		expect(getLinearGradientAngle({ kind: "to", x: 1, y: -1 }, 100, 100)).toBeCloseTo(45);
		expect(getLinearGradientAngle({ kind: "to", x: 1, y: 1 }, 100, 100)).toBeCloseTo(135);
		expect(getLinearGradientAngle({ kind: "to", x: -1, y: 1 }, 100, 100)).toBeCloseTo(-135);
		// 200x100 "to top right": perpendicular to the top-left/bottom-right diagonal (200, 100),
		// so pointing along (100, -200): atan2(100, 200) = 26.565°.
		expect(getLinearGradientAngle({ kind: "to", x: 1, y: -1 }, 200, 100)).toBeCloseTo(
			26.56505,
			4,
		);
	});

	it("runs the gradient line through the centre with CSS length |w·sin a| + |h·cos a|", () => {
		// 180deg (to bottom) on 200x100: top centre to bottom centre.
		closeTo(
			{ ...getLinearGradientLine(180, 200, 100) },
			{
				x0: 100,
				y0: 0,
				x1: 100,
				y1: 100,
				length: 100,
			},
		);
		// 0deg (to top): bottom centre to top centre.
		closeTo({ ...getLinearGradientLine(0, 200, 100) }, { x0: 100, y0: 100, x1: 100, y1: 0 });
		// 90deg (to right): left middle to right middle.
		closeTo(
			{ ...getLinearGradientLine(90, 200, 100) },
			{
				x0: 0,
				y0: 50,
				x1: 200,
				y1: 50,
				length: 200,
			},
		);
		// 45deg on 200x100: length = 200·sin45 + 100·cos45 = 212.132; direction (0.7071, -0.7071),
		// so the ends are (100, 50) ∓ 106.066·(0.7071, -0.7071) = (25, 125) and (175, -25).
		closeTo(
			{ ...getLinearGradientLine(45, 200, 100) },
			{
				x0: 25,
				y0: 125,
				x1: 175,
				y1: -25,
				length: 212.13203,
			},
		);
		// 120deg on 1920x1080: length = 1920·sin120 + 1080·|cos120| = 1662.769 + 540 = 2202.769;
		// direction (0.8660, 0.5), ends (960, 540) ∓ 1101.384·(0.8660, 0.5) = ∓(953.827, 550.692).
		closeTo(
			{ ...getLinearGradientLine(120, 1920, 1080) },
			{
				x0: 6.17314,
				y0: -10.69219,
				x1: 1913.82686,
				y1: 1090.69219,
				length: 2202.7688,
			},
		);
	});

	it("puts the corner of a `to` corner gradient's perpendiculars on the box corners", () => {
		// "to top right" on 200x100: the end's perpendicular passes through the top-right corner.
		const angle = getLinearGradientAngle({ kind: "to", x: 1, y: -1 }, 200, 100);
		const line = getLinearGradientLine(angle, 200, 100);
		const dx = (line.x1 - line.x0) / line.length;
		const dy = (line.y1 - line.y0) / line.length;
		// Projection of the corner (200, 0) onto the line equals the end point's.
		const project = (x: number, y: number) => (x - line.x0) * dx + (y - line.y0) * dy;
		expect(project(200, 0)).toBeCloseTo(line.length);
		expect(project(0, 100)).toBeCloseTo(0);
		// The neighbouring corners sit at 50%.
		expect(project(0, 0)).toBeCloseTo(line.length / 2);
		expect(project(200, 100)).toBeCloseTo(line.length / 2);
	});
});

describe("resolveColorStopOffsets", () => {
	it("defaults the ends and spreads missing positions evenly", () => {
		expect(resolveColorStopOffsets([stop("a"), stop("b"), stop("c")], 100)).toEqual([
			0, 0.5, 1,
		]);
		expect(
			resolveColorStopOffsets(
				[stop("a", pct(20)), stop("b"), stop("c"), stop("d", pct(80))],
				100,
			),
		).toEqual([0.2, 0.4, 0.6000000000000001, 0.8]);
	});

	it("raises a position below an earlier one and converts px", () => {
		expect(
			resolveColorStopOffsets([stop("a", pct(50)), stop("b", pct(20)), stop("c")], 100),
		).toEqual([0.5, 0.5, 1]);
		expect(resolveColorStopOffsets([stop("a", px(50)), stop("b", px(150))], 200)).toEqual([
			0.25, 0.75,
		]);
	});
});

describe("radial gradient radii", () => {
	const radial = (shape: "circle" | "ellipse", size: string): CssGradient =>
		parseCssGradient(`radial-gradient(${shape} ${size}, red, blue)`) as CssGradient;
	const radii = (shape: "circle" | "ellipse", size: string, cx: number, cy: number) =>
		getRadialGradientRadii(
			radial(shape, size) as Extract<CssGradient, { kind: "radial" }>,
			cx,
			cy,
			200,
			100,
		);

	it("sizes circles and ellipses from the centre's sides and corners", () => {
		// Centre (50, 20) in 200x100: sides x 50/150, y 20/80.
		expect(radii("circle", "closest-side", 50, 20)).toEqual({ rx: 20, ry: 20 });
		expect(radii("circle", "farthest-side", 50, 20)).toEqual({ rx: 150, ry: 150 });
		expect(radii("circle", "closest-corner", 50, 20).rx).toBeCloseTo(Math.hypot(50, 20));
		expect(radii("circle", "farthest-corner", 50, 20).rx).toBeCloseTo(Math.hypot(150, 80));
		expect(radii("ellipse", "closest-side", 50, 20)).toEqual({ rx: 50, ry: 20 });
		expect(radii("ellipse", "farthest-side", 50, 20)).toEqual({ rx: 150, ry: 80 });
		const corner = radii("ellipse", "farthest-corner", 50, 20);
		expect(corner.rx).toBeCloseTo(150 * Math.SQRT2);
		expect(corner.ry).toBeCloseTo(80 * Math.SQRT2);
		// The farthest corner (200, 100) lies on that ellipse.
		expect((150 / corner.rx) ** 2 + (80 / corner.ry) ** 2).toBeCloseTo(1);
	});
});

describe("paintCssGradient", () => {
	function createContext() {
		const stops: Array<[number, string]> = [];
		const calls: string[] = [];
		const gradient = {
			addColorStop: (offset: number, color: string) => stops.push([offset, color]),
		};
		const ctx = {
			fillStyle: "" as unknown,
			createLinearGradient: vi.fn(() => gradient),
			createRadialGradient: vi.fn(() => gradient),
			fillRect: vi.fn(),
			save: vi.fn(() => calls.push("save")),
			restore: vi.fn(() => calls.push("restore")),
			translate: vi.fn(),
			scale: vi.fn(),
		};
		return { ctx, stops, gradient, calls };
	}
	const paint = (ctx: unknown, value: string, width: number, height: number) =>
		paintCssGradient(
			ctx as CanvasRenderingContext2D,
			parseCssGradient(value) as CssGradient,
			width,
			height,
		);

	it("paints a linear gradient on the CSS line with each stop at its position", () => {
		const { ctx, stops, gradient } = createContext();
		paint(ctx, "linear-gradient(to top, #a 0%, #b 15%, #c 100%)", 100, 50);
		expectCalledCloseTo(ctx.createLinearGradient, [50, 50, 50, 0]);
		expect(stops).toEqual([
			[0, "#a"],
			[0.15, "#b"],
			[1, "#c"],
		]);
		expect(ctx.fillStyle).toBe(gradient);
		expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 100, 50);
	});

	it("extends the line for stops past 100%", () => {
		const { ctx, stops } = createContext();
		paint(ctx, "linear-gradient(90deg, #a 0%, #b 50%, #c 200%)", 100, 50);
		expectCalledCloseTo(ctx.createLinearGradient, [0, 25, 200, 25]);
		expect(stops).toEqual([
			[0, "#a"],
			[0.25, "#b"],
			[1, "#c"],
		]);
	});

	it("paints a radial ellipse as a circle squashed around the centre", () => {
		const { ctx, stops, calls } = createContext();
		// Ellipse farthest-side at the centre of 200x100: rx 100, ry 50.
		paint(ctx, "radial-gradient(ellipse farthest-side, #a, #b 100.2%)", 200, 100);
		expect(ctx.createRadialGradient).toHaveBeenCalledWith(100, 0, 0, 100, 0, 100.2);
		expect(stops[0]).toEqual([0, "#a"]);
		expect(stops[1][0]).toBeCloseTo(1);
		expect(ctx.translate).toHaveBeenCalledWith(0, 50);
		expect(ctx.scale).toHaveBeenCalledWith(1, 0.5);
		// The fill covers the whole canvas once squashed: y from -50/0.5 to +50/0.5.
		expect(ctx.fillRect).toHaveBeenCalledWith(0, -100, 200, 200);
		expect(calls).toEqual(["save", "restore"]);
	});
});
