import { describe, expect, it } from "vitest";
import { createProjectData, normalizeProjectEditor } from "@/lib/project/projectPersistence";
import { computePaddedLayout } from "@/lib/scene/frame/layoutUtils";
import {
	BROWSER_BAR_FRAC,
	buildDeviceFrameSvg,
	DEFAULT_DEVICE_FRAME,
	DEVICE_FRAME_STYLES,
	DEVICE_FRAME_TEXT_MAX_LENGTH,
	type DeviceFrameSettings,
	deviceFrameHasTopBar,
	deviceFrameUsesCardDecoration,
	getChromeInsets,
	getChromeTextureSize,
	getDeviceFrameCardRect,
	getDeviceFrameLayoutInsets,
	getDeviceFrameShadowIntensity,
	MACBOOK_BEZEL_FRAC,
	MACBOOK_DECK_FRAC,
	MACBOOK_OVERHANG_FRAC,
	MACBOOK_SHADOW_ROOM_FRAC,
	MACOS_BAR_FRAC,
	normalizeDeviceFrame,
	WINDOWS_BAR_FRAC,
} from "./deviceFrame";

const frame = (style: DeviceFrameSettings["style"], patch: Partial<DeviceFrameSettings> = {}) => ({
	...DEFAULT_DEVICE_FRAME,
	style,
	...patch,
});

describe("Cap's chrome constants", () => {
	it("keeps Cap's inset fractions of the content height", () => {
		expect(MACOS_BAR_FRAC).toBe(0.055);
		expect(WINDOWS_BAR_FRAC).toBe(0.05);
		expect(BROWSER_BAR_FRAC).toBe(0.075);
		expect(MACBOOK_BEZEL_FRAC).toBe(0.028);
		expect(MACBOOK_DECK_FRAC).toBe(0.045);
		expect(MACBOOK_OVERHANG_FRAC).toBe(0.1);
		expect(MACBOOK_SHADOW_ROOM_FRAC).toBe(0.035);
	});

	it("gives no frame no insets and bars a top inset only", () => {
		expect(getChromeInsets("none")).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
		expect(getChromeInsets("macOS")).toEqual({ top: 0.055, right: 0, bottom: 0, left: 0 });
		expect(getChromeInsets("windows").top).toBe(0.05);
		expect(getChromeInsets("browser").top).toBe(0.075);
		const macbook = getChromeInsets("macbook");
		expect(macbook.top).toBeCloseTo(0.028, 12);
		expect(macbook.left).toBeCloseTo(0.128, 12);
		expect(macbook.right).toBeCloseTo(0.128, 12);
		expect(macbook.bottom).toBeCloseTo(0.108, 12);
	});

	it("moves the card decoration to bar styles only; MacBook bakes its own shadow", () => {
		expect(deviceFrameUsesCardDecoration("none")).toBe(false);
		expect(deviceFrameUsesCardDecoration("macOS")).toBe(true);
		expect(deviceFrameUsesCardDecoration("windows")).toBe(true);
		expect(deviceFrameUsesCardDecoration("browser")).toBe(true);
		expect(deviceFrameUsesCardDecoration("macbook")).toBe(false);
		expect(deviceFrameHasTopBar("macbook")).toBe(false);
		expect(getDeviceFrameShadowIntensity(0.67, frame("macbook"))).toBe(0);
		expect(getDeviceFrameShadowIntensity(0.67, frame("browser"))).toBe(0.67);
		expect(getDeviceFrameShadowIntensity(0.67, undefined)).toBe(0.67);
	});

	it("sizes the chrome texture like Cap (2x supersample, 4096 cap, 16 floor)", () => {
		expect(getChromeTextureSize(1600, 1000)).toEqual({ width: 3200, height: 2000 });
		const wide = getChromeTextureSize(8000, 200);
		expect(wide.width).toBeLessThanOrEqual(4096);
		expect(wide.height).toBeLessThanOrEqual(4096);
		expect(getChromeTextureSize(0, 0)).toEqual({ width: 16, height: 16 });
	});
});

describe("layout", () => {
	it("converts Cap's content-height insets to fractions of the outer card", () => {
		expect(getDeviceFrameLayoutInsets(frame("none"), 16 / 9)).toBeNull();
		expect(getDeviceFrameLayoutInsets(undefined, 16 / 9)).toBeNull();
		expect(getDeviceFrameLayoutInsets(frame("macOS"), 0)).toBeNull();
		const insets = getDeviceFrameLayoutInsets(frame("macbook"), 16 / 10);
		expect(insets).not.toBeNull();
		if (!insets) return;
		expect(insets.top).toBeCloseTo(0.028 / 1.136, 12);
		expect(insets.left).toBeCloseTo(0.128 / (1.6 + 0.256), 12);
	});

	it("solves the content height like Cap: min(boxW/(a+l+r), boxH/(1+t+b)), card centered", () => {
		for (const style of DEVICE_FRAME_STYLES) {
			const width = 1920;
			const height = 1080;
			const aspect = 1920 / 1080;
			const layout = computePaddedLayout({
				width,
				height,
				padding: 10,
				frameInsets: getDeviceFrameLayoutInsets(frame(style), aspect),
				cropRegion: { x: 0, y: 0, width: 1, height: 1 },
				videoWidth: 1920,
				videoHeight: 1080,
			});
			const insets = getChromeInsets(style);
			// Padding 10% of the 0.2 padding scale on every side.
			const boxW = width * (1 - 2 * 0.02);
			const boxH = height * (1 - 2 * 0.02);
			const contentH = Math.min(
				boxW / (aspect + insets.left + insets.right),
				boxH / (1 + insets.top + insets.bottom),
			);
			expect(layout.croppedDisplayHeight).toBeCloseTo(contentH, 6);
			expect(layout.croppedDisplayWidth / layout.croppedDisplayHeight).toBeCloseTo(aspect, 9);

			const card = getDeviceFrameCardRect(style, {
				x: layout.centerOffsetX,
				y: layout.centerOffsetY,
				width: layout.croppedDisplayWidth,
				height: layout.croppedDisplayHeight,
			});
			expect(card.x + card.width / 2).toBeCloseTo(width / 2, 6);
			expect(card.y + card.height / 2).toBeCloseTo(height / 2, 6);
			expect(card.x).toBeGreaterThanOrEqual(0);
			expect(card.y).toBeGreaterThanOrEqual(0);
			expect(card.x + card.width).toBeLessThanOrEqual(width + 1e-6);
			expect(card.y + card.height).toBeLessThanOrEqual(height + 1e-6);
			expect(layout.centerOffsetY - card.y).toBeCloseTo(insets.top * contentH, 6);
		}
	});

	it("lays out exactly as before without a frame", () => {
		const params = {
			width: 1280,
			height: 720,
			padding: 25,
			cropRegion: { x: 0.1, y: 0, width: 0.8, height: 1 },
			videoWidth: 2560,
			videoHeight: 1440,
		};
		expect(
			computePaddedLayout({
				...params,
				frameInsets: getDeviceFrameLayoutInsets(DEFAULT_DEVICE_FRAME, 1.6),
			}),
		).toEqual(computePaddedLayout({ ...params, frameInsets: null }));
	});

	it("scales the card with the scene so preview and export match", () => {
		const shapeAt = (width: number, height: number) => {
			const layout = computePaddedLayout({
				width,
				height,
				padding: 30,
				frameInsets: getDeviceFrameLayoutInsets(frame("browser"), 16 / 9),
				cropRegion: { x: 0, y: 0, width: 1, height: 1 },
				videoWidth: 1920,
				videoHeight: 1080,
			});
			return getDeviceFrameCardRect("browser", {
				x: layout.centerOffsetX,
				y: layout.centerOffsetY,
				width: layout.croppedDisplayWidth,
				height: layout.croppedDisplayHeight,
			});
		};
		const preview = shapeAt(960, 540);
		const exported = shapeAt(3840, 2160);
		for (const key of ["x", "y", "width", "height"] as const) {
			expect(exported[key]).toBeCloseTo(preview[key] * 4, 6);
		}
	});
});

describe("chrome SVG", () => {
	it("is deterministic and draws nothing without a frame", () => {
		expect(buildDeviceFrameSvg(frame("none"), 800, 500, 450)).toBeNull();
		for (const style of DEVICE_FRAME_STYLES.filter((item) => item !== "none")) {
			for (const theme of ["dark", "light"] as const) {
				const settings = frame(style, { theme, title: "Demo", url: "framelo.test" });
				const svg = buildDeviceFrameSvg(settings, 1280, 760, 700);
				expect(svg).toBe(buildDeviceFrameSvg(settings, 1280, 760, 700));
				expect(
					svg?.startsWith('<svg width="1280" height="760" viewBox="0 0 1280 760"'),
				).toBe(true);
				expect(svg?.endsWith("</svg>")).toBe(true);
			}
		}
	});

	it("draws Cap's traffic lights at r = 0.135 × bar", () => {
		const svg = buildDeviceFrameSvg(frame("macOS"), 1000, 600, 400) ?? "";
		const bar = 400 * 0.055;
		const r = bar * 0.135;
		expect(svg).toContain(`cx="${bar * 0.45}" cy="${bar * 0.5}" r="${r}" fill="#FF5F57"`);
		expect(svg).toContain('fill="#FEBC2E"');
		expect(svg).toContain('fill="#28C840"');
	});

	it("uses the theme palette", () => {
		expect(buildDeviceFrameSvg(frame("macOS", { theme: "dark" }), 100, 60, 50)).toContain(
			'fill="#2E2E31"',
		);
		expect(buildDeviceFrameSvg(frame("macOS", { theme: "light" }), 100, 60, 50)).toContain(
			'fill="#ECEBEA"',
		);
	});

	it("escapes the title and address and skips empty text", () => {
		const titled = buildDeviceFrameSvg(frame("macOS", { title: `<a & "b">` }), 100, 60, 50);
		expect(titled).toContain("&lt;a &amp; &quot;b&quot;&gt;");
		expect(titled).not.toContain("<a &");
		expect(buildDeviceFrameSvg(frame("macOS", { title: "  " }), 100, 60, 50)).not.toContain(
			"<text",
		);
		const browser = buildDeviceFrameSvg(frame("browser", { url: "a'b.test" }), 100, 60, 50);
		expect(browser).toContain("a&apos;b.test");
		expect(buildDeviceFrameSvg(frame("browser", { url: "" }), 100, 60, 50)).not.toContain(
			"<text",
		);
		expect(buildDeviceFrameSvg(frame("windows", { title: "Win" }), 100, 60, 50)).toContain(
			'text-anchor="start">Win</text>',
		);
	});

	it("lays the MacBook panel out from the content height", () => {
		const svg = buildDeviceFrameSvg(frame("macbook"), 1000, 600, 500) ?? "";
		// Panel starts at the overhang (0.10 × content height) and stops above deck + shadow room.
		const panelH = 600 - 500 * 0.045 - 500 * 0.035;
		expect(svg).toContain(`<rect x="50" y="0" width="900" height="${panelH}"`);
		expect(svg).toContain('filter="url(#soft)"');
	});
});

describe("normalizeDeviceFrame", () => {
	it("gives projects without a frame none, so they render as before", () => {
		expect(normalizeDeviceFrame(undefined)).toEqual(DEFAULT_DEVICE_FRAME);
		expect(normalizeDeviceFrame(null)).toEqual(DEFAULT_DEVICE_FRAME);
		expect(normalizeDeviceFrame("macOS")).toEqual(DEFAULT_DEVICE_FRAME);
		expect(normalizeDeviceFrame([])).toEqual(DEFAULT_DEVICE_FRAME);
		expect(DEFAULT_DEVICE_FRAME.style).toBe("none");
	});

	it("keeps valid fields and repairs the rest field by field", () => {
		expect(
			normalizeDeviceFrame({ style: "browser", theme: "light", url: "a.test", title: "T" }),
		).toEqual({ style: "browser", theme: "light", url: "a.test", title: "T" });
		expect(normalizeDeviceFrame({ style: "ipad", theme: "blue", url: 4, title: null })).toEqual(
			DEFAULT_DEVICE_FRAME,
		);
		expect(normalizeDeviceFrame({ style: "macOS", title: "x".repeat(500) }).title).toHaveLength(
			DEVICE_FRAME_TEXT_MAX_LENGTH,
		);
	});

	it("round-trips through project normalization and drops nothing", () => {
		expect(normalizeProjectEditor({}).deviceFrame).toEqual(DEFAULT_DEVICE_FRAME);
		const deviceFrame = { style: "macbook", theme: "light", url: "x.test", title: "" } as const;
		const editor = normalizeProjectEditor({ deviceFrame });
		expect(editor.deviceFrame).toEqual(deviceFrame);
		const project = createProjectData("/tmp/recording.mp4", editor);
		const reloaded = normalizeProjectEditor(JSON.parse(JSON.stringify(project)).editor);
		expect(reloaded.deviceFrame).toEqual(deviceFrame);
	});
});
