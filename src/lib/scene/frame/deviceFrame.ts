// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/frame_chrome.rs
// (insets, texture sizing, palettes and the SVG chrome builders), crates/project/src/configuration.rs
// (FrameStyle, FrameTheme, FrameConfiguration) and the display layout in crates/rendering/src/lib.rs.

/**
 * Decorative window or device frame ("chrome") drawn around the recording: a macOS or Windows
 * title bar, a browser toolbar or a MacBook body.
 *
 * Geometry model (Cap's): the *outer card* (video + chrome) is what padding and zoom apply to; the
 * video sits inside it offset by the chrome insets. Insets are fractions of the video content
 * height, so the chrome keeps its proportions at any recording size. Framelo's padded layout takes
 * insets as fractions of the outer card instead; `getDeviceFrameLayoutInsets` converts.
 */

import { isRecord } from "@/lib/valueNormalization";

export type DeviceFrameStyle = "none" | "macOS" | "windows" | "browser" | "macbook";
export type DeviceFrameTheme = "dark" | "light";

export interface DeviceFrameSettings {
	style: DeviceFrameStyle;
	theme: DeviceFrameTheme;
	/** Text in the browser style's address bar. */
	url: string;
	/** Text in the macOS and Windows title bars. */
	title: string;
}

export const DEVICE_FRAME_STYLES: readonly DeviceFrameStyle[] = [
	"none",
	"macOS",
	"windows",
	"browser",
	"macbook",
];
const DEVICE_FRAME_THEMES: readonly DeviceFrameTheme[] = ["dark", "light"];
export const DEVICE_FRAME_TEXT_MAX_LENGTH = 200;

/** No frame: the recording renders exactly as before this feature. */
export const DEFAULT_DEVICE_FRAME: DeviceFrameSettings = {
	style: "none",
	theme: "dark",
	url: "example.com",
	title: "",
};

/** Content insets of a frame style, as fractions of the video content height. */
export interface ChromeInsets {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

export interface FrameRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** macOS window title bar height. */
export const MACOS_BAR_FRAC = 0.055;
/** Windows 11 window title bar height. */
export const WINDOWS_BAR_FRAC = 0.05;
/** Browser toolbar height. */
export const BROWSER_BAR_FRAC = 0.075;
/** MacBook screen bezel thickness (all four sides of the panel). */
export const MACBOOK_BEZEL_FRAC = 0.028;
/** MacBook deck (keyboard base) height below the panel. */
export const MACBOOK_DECK_FRAC = 0.045;
/** How far the deck overhangs the panel on each side. */
export const MACBOOK_OVERHANG_FRAC = 0.1;
/** Room reserved under the deck for its baked soft shadow. */
export const MACBOOK_SHADOW_ROOM_FRAC = 0.035;

/** Supersampling factor for the rasterized chrome, so it stays crisp when zoom scales the card up. */
const CHROME_SUPERSAMPLE = 2;
/** Hard cap on either chrome texture dimension. */
const CHROME_MAX_TEXTURE_DIM = 4096;

const NO_INSETS: ChromeInsets = { top: 0, right: 0, bottom: 0, left: 0 };

function normalizeText(value: unknown, fallback: string): string {
	if (typeof value !== "string") return fallback;
	return value.slice(0, DEVICE_FRAME_TEXT_MAX_LENGTH);
}

/** Projects saved before frames existed have none; anything malformed falls back field by field. */
export function normalizeDeviceFrame(value: unknown): DeviceFrameSettings {
	const candidate = isRecord(value) ? value : {};
	const style = DEVICE_FRAME_STYLES.find((item) => item === candidate.style);
	const theme = DEVICE_FRAME_THEMES.find((item) => item === candidate.theme);
	return {
		style: style ?? DEFAULT_DEVICE_FRAME.style,
		theme: theme ?? DEFAULT_DEVICE_FRAME.theme,
		url: normalizeText(candidate.url, DEFAULT_DEVICE_FRAME.url),
		title: normalizeText(candidate.title, DEFAULT_DEVICE_FRAME.title),
	};
}

export function getActiveDeviceFrameStyle(
	frame: DeviceFrameSettings | null | undefined,
): DeviceFrameStyle {
	return frame?.style ?? "none";
}

export function getChromeInsets(style: DeviceFrameStyle): ChromeInsets {
	switch (style) {
		case "macOS":
			return { ...NO_INSETS, top: MACOS_BAR_FRAC };
		case "windows":
			return { ...NO_INSETS, top: WINDOWS_BAR_FRAC };
		case "browser":
			return { ...NO_INSETS, top: BROWSER_BAR_FRAC };
		case "macbook":
			return {
				top: MACBOOK_BEZEL_FRAC,
				right: MACBOOK_BEZEL_FRAC + MACBOOK_OVERHANG_FRAC,
				bottom: MACBOOK_BEZEL_FRAC + MACBOOK_DECK_FRAC + MACBOOK_SHADOW_ROOM_FRAC,
				left: MACBOOK_BEZEL_FRAC + MACBOOK_OVERHANG_FRAC,
			};
		default:
			return { ...NO_INSETS };
	}
}

/**
 * Whether the card decoration (the Look tab's shadow and border) wraps this style's silhouette.
 * The MacBook silhouette is not a rectangle, so it bakes its own shadow instead, like Cap.
 */
export function deviceFrameUsesCardDecoration(style: DeviceFrameStyle): boolean {
	return style === "macOS" || style === "windows" || style === "browser";
}

/** Bar styles butt the video flush under the bar, so the video's top corners go square. */
export function deviceFrameHasTopBar(style: DeviceFrameStyle): boolean {
	return deviceFrameUsesCardDecoration(style);
}

/** The shadow strength the scene uses: a MacBook frame replaces it with its own baked shadow. */
export function getDeviceFrameShadowIntensity(
	shadowIntensity: number,
	frame: DeviceFrameSettings | null | undefined,
): number {
	return getActiveDeviceFrameStyle(frame) === "macbook" ? 0 : shadowIntensity;
}

/**
 * Chrome insets as fractions of the outer card, the form `computePaddedLayout` takes, for a
 * content area of aspect `contentAspect` (width / height). Null without a frame.
 */
export function getDeviceFrameLayoutInsets(
	frame: DeviceFrameSettings | null | undefined,
	contentAspect: number,
): ChromeInsets | null {
	const style = getActiveDeviceFrameStyle(frame);
	if (style === "none" || !Number.isFinite(contentAspect) || contentAspect <= 0) return null;
	const insets = getChromeInsets(style);
	// In content heights the card is (aspect + l + r) wide and (1 + t + b) tall.
	const outerW = contentAspect + insets.left + insets.right;
	const outerH = 1 + insets.top + insets.bottom;
	return {
		top: insets.top / outerH,
		right: insets.right / outerW,
		bottom: insets.bottom / outerH,
		left: insets.left / outerW,
	};
}

/** The outer card around a content rect: the content offset by the chrome insets. */
export function getDeviceFrameCardRect(style: DeviceFrameStyle, content: FrameRect): FrameRect {
	const insets = getChromeInsets(style);
	const h = content.height;
	return {
		x: content.x - insets.left * h,
		y: content.y - insets.top * h,
		width: content.width + (insets.left + insets.right) * h,
		height: h * (1 + insets.top + insets.bottom),
	};
}

/** Texture size for a chrome card whose unzoomed on-screen size is `w`×`h` output pixels. */
export function getChromeTextureSize(w: number, h: number): { width: number; height: number } {
	const scale = Math.min(
		CHROME_MAX_TEXTURE_DIM / Math.max(w, 1),
		CHROME_MAX_TEXTURE_DIM / Math.max(h, 1),
		CHROME_SUPERSAMPLE,
	);
	const clampDim = (value: number) => Math.min(CHROME_MAX_TEXTURE_DIM, Math.max(16, value));
	return { width: clampDim(Math.round(w * scale)), height: clampDim(Math.round(h * scale)) };
}

function escapeXml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&apos;");
}

interface Palette {
	bar: string;
	barTopHighlight: string;
	hairline: string;
	titleText: string;
	icon: string;
	pillFill: string;
	pillStroke: string;
	pillText: string;
}

function palette(theme: DeviceFrameTheme): Palette {
	return theme === "light"
		? {
				bar: "#ECEBEA",
				barTopHighlight: "rgba(255,255,255,0.55)",
				hairline: "rgba(0,0,0,0.12)",
				titleText: "#4B4B4E",
				icon: "#87868B",
				pillFill: "#FFFFFF",
				pillStroke: "rgba(0,0,0,0.07)",
				pillText: "#414145",
			}
		: {
				bar: "#2E2E31",
				barTopHighlight: "rgba(255,255,255,0.07)",
				hairline: "rgba(0,0,0,0.55)",
				titleText: "#C9C9CE",
				icon: "#9A9AA1",
				pillFill: "#3C3C41",
				pillStroke: "rgba(255,255,255,0.06)",
				pillText: "#C9C9CE",
			};
}

/** The three traffic-light buttons in a bar of height `barH` whose vertical center is `cy`. */
function trafficLights(barH: number, cy: number): string {
	const r = barH * 0.135;
	const firstCx = barH * 0.45;
	const gap = r * 3;
	return (
		`<circle cx="${firstCx}" cy="${cy}" r="${r}" fill="#FF5F57"/>` +
		`<circle cx="${firstCx + gap}" cy="${cy}" r="${r}" fill="#FEBC2E"/>` +
		`<circle cx="${firstCx + gap * 2}" cy="${cy}" r="${r}" fill="#28C840"/>`
	);
}

/** Font stack for chrome text; system fonts only (an SVG image cannot load web fonts). */
const CHROME_FONTS = "Helvetica Neue, Helvetica, Segoe UI, Arial, sans-serif";

/** The bar fill extends slightly below the bar so no seam shows above the video's square top edge. */
function barFillHeight(barH: number): number {
	return barH + Math.max(barH * 0.04, 1.5);
}

function svgOpen(w: number, h: number): string {
	return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">`;
}

function macosSvg(w: number, h: number, barH: number, theme: DeviceFrameTheme, title: string) {
	const p = palette(theme);
	const titleEl = title.trim()
		? `<text x="${w * 0.5}" y="${barH * 0.5 + barH * 0.155}" font-family="${CHROME_FONTS}" font-size="${barH * 0.42}" font-weight="600" fill="${p.titleText}" text-anchor="middle">${escapeXml(title)}</text>`
		: "";
	const hairH = Math.max(barH * 0.03, 1);
	return (
		svgOpen(w, h) +
		`<rect width="${w}" height="${barFillHeight(barH)}" fill="${p.bar}"/>` +
		`<rect width="${w}" height="${Math.max(barH * 0.045, 1)}" fill="${p.barTopHighlight}"/>` +
		`<rect y="${barH - hairH}" width="${w}" height="${hairH}" fill="${p.hairline}"/>` +
		trafficLights(barH, barH * 0.5) +
		titleEl +
		"</svg>"
	);
}

/** Windows 11 title bar: left-aligned title, right-aligned minimize / maximize / close controls. */
function windowsSvg(w: number, h: number, barH: number, theme: DeviceFrameTheme, title: string) {
	const p = palette(theme);
	const cy = barH * 0.5;
	const g = barH * 0.145;
	const stroke = `stroke="${p.icon}" stroke-width="${Math.max(barH * 0.038, 1.2)}" stroke-linecap="round" fill="none"`;
	// Caption controls, right to left: close, maximize, minimize.
	const zone = barH * 1.3;
	const closeCx = w - zone * 0.5;
	const maxCx = w - zone * 1.5;
	const minCx = w - zone * 2.5;
	const controls =
		`<path d="M ${minCx - g} ${cy} H ${minCx + g}" ${stroke}/>` +
		`<rect x="${maxCx - g}" y="${cy - g}" width="${g * 2}" height="${g * 2}" rx="${g * 0.3}" ${stroke}/>` +
		`<path d="M ${closeCx - g} ${cy - g} L ${closeCx + g} ${cy + g} M ${closeCx - g} ${cy + g} L ${closeCx + g} ${cy - g}" ${stroke}/>`;
	const titleEl = title.trim()
		? `<text x="${barH * 0.55}" y="${cy + barH * 0.14}" font-family="${CHROME_FONTS}" font-size="${barH * 0.38}" fill="${p.titleText}" text-anchor="start">${escapeXml(title)}</text>`
		: "";
	const hairH = Math.max(barH * 0.028, 1);
	return (
		svgOpen(w, h) +
		`<rect width="${w}" height="${barFillHeight(barH)}" fill="${p.bar}"/>` +
		`<rect y="${barH - hairH}" width="${w}" height="${hairH}" fill="${p.hairline}"/>` +
		titleEl +
		controls +
		"</svg>"
	);
}

function browserSvg(w: number, h: number, barH: number, theme: DeviceFrameTheme, url: string) {
	const p = palette(theme);
	const cy = barH * 0.5;

	// Navigation glyphs (back / forward chevrons, reload arc) right of the traffic lights.
	const lightsEnd = barH * 0.45 + barH * 0.135 * 3 * 2 + barH * 0.135;
	const glyph = barH * 0.14;
	const navStroke = `stroke="${p.icon}" stroke-width="${Math.max(barH * 0.032, 1.2)}" stroke-linecap="round" stroke-linejoin="round" fill="none"`;
	const backX = lightsEnd + barH * 0.42;
	const fwdX = backX + barH * 0.62;
	const reloadX = fwdX + barH * 0.62;
	// Reload: clockwise arc with the gap at the top-right and an arrow head at the arc's end.
	// Angles are in y-down screen space, where increasing angle travels clockwise.
	const reload = (() => {
		const r = glyph * 1.05;
		const point = (deg: number) => {
			const rad = (deg * Math.PI) / 180;
			return [reloadX + r * Math.cos(rad), cy + r * Math.sin(rad)] as const;
		};
		const [sx, sy] = point(-15);
		const endDeg = 300;
		const [ex, ey] = point(endDeg);
		const trad = (endDeg * Math.PI) / 180;
		const tx = -Math.sin(trad);
		const ty = Math.cos(trad);
		const nx = -ty;
		const ny = tx;
		const head = glyph * 0.85;
		return (
			`<path d="M ${sx} ${sy} A ${r} ${r} 0 1 1 ${ex} ${ey}" ${navStroke}/>` +
			`<path d="M ${ex + tx * head} ${ey + ty * head} L ${ex - tx * head * 0.25 + nx * head * 0.75} ${ey - ty * head * 0.25 + ny * head * 0.75} L ${ex - tx * head * 0.25 - nx * head * 0.75} ${ey - ty * head * 0.25 - ny * head * 0.75} Z" fill="${p.icon}"/>`
		);
	})();
	const topY = cy - glyph;
	const bottomY = cy + glyph;
	const nav =
		`<path d="M ${backX + glyph * 0.55} ${topY} L ${backX - glyph * 0.55} ${cy} L ${backX + glyph * 0.55} ${bottomY}" ${navStroke}/>` +
		`<path d="M ${fwdX - glyph * 0.55} ${topY} L ${fwdX + glyph * 0.55} ${cy} L ${fwdX - glyph * 0.55} ${bottomY}" ${navStroke}/>` +
		reload;

	// Centered address pill; padlock and text sit left-aligned inside it at fixed positions.
	const pillH = barH * 0.6;
	const pillW = Math.min(Math.max(w * 0.42, pillH * 4), w * 0.8);
	const pillX = (w - pillW) * 0.5;
	const pillY = cy - pillH * 0.5;
	const text = escapeXml(url.trim());
	const fontSize = barH * 0.3;
	const lockX = pillX + pillH * 0.6;
	const bodyW = fontSize * 0.74;
	const bodyH = fontSize * 0.56;
	const bodyY = cy - fontSize * 0.05;
	const shackleR = bodyW * 0.3;
	const lock =
		`<path d="M ${lockX + bodyW * 0.5 - shackleR} ${bodyY} v ${-fontSize * 0.14} a ${shackleR} ${shackleR} 0 0 1 ${shackleR * 2} 0 v ${fontSize * 0.14}" stroke="${p.icon}" stroke-width="${Math.max(fontSize * 0.16, 1)}" fill="none"/>` +
		`<rect x="${lockX}" y="${bodyY}" width="${bodyW}" height="${bodyH}" rx="${bodyW * 0.18}" fill="${p.icon}"/>`;
	const urlEl = text
		? `${lock}<text x="${lockX + bodyW + fontSize * 0.42}" y="${cy + fontSize * 0.36}" font-family="${CHROME_FONTS}" font-size="${fontSize}" fill="${p.pillText}" text-anchor="start">${text}</text>`
		: "";
	const hairH = Math.max(barH * 0.022, 1);
	return (
		svgOpen(w, h) +
		`<rect width="${w}" height="${barFillHeight(barH)}" fill="${p.bar}"/>` +
		`<rect width="${w}" height="${Math.max(barH * 0.03, 1)}" fill="${p.barTopHighlight}"/>` +
		`<rect y="${barH - hairH}" width="${w}" height="${hairH}" fill="${p.hairline}"/>` +
		trafficLights(barH, cy) +
		nav +
		`<rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${pillH * 0.5}" fill="${p.pillFill}" stroke="${p.pillStroke}" stroke-width="1"/>` +
		urlEl +
		"</svg>"
	);
}

/**
 * MacBook mockup: black panel bezel around the screen, aluminum deck with a thumb scoop, camera
 * dot, and a baked soft shadow (its silhouette is not a rectangle, so the card shadow stays off).
 */
function macbookSvg(w: number, h: number, contentH: number, theme: DeviceFrameTheme) {
	const bezel = contentH * MACBOOK_BEZEL_FRAC;
	const deckH = contentH * MACBOOK_DECK_FRAC;
	const overhang = contentH * MACBOOK_OVERHANG_FRAC;
	const shadowRoom = contentH * MACBOOK_SHADOW_ROOM_FRAC;

	const panelX = overhang;
	const panelW = w - overhang * 2;
	const panelH = h - deckH - shadowRoom;
	const panelRadius = bezel * 1.35;

	const deckY = panelH;
	const deckRadius = deckH * 0.42;
	const scoopW = w * 0.14;
	const scoopH = deckH * 0.52;

	const [aluTop, aluBottom, aluEdge, panelFill, scoopTop, scoopBottom] =
		theme === "light"
			? ["#E6E7E9", "#ADAFB4", "#8E9094", "#0E0E11", "#C4C6CA", "#9EA0A5"]
			: ["#3E3F43", "#232427", "#151619", "#0E0E11", "#2A2B2F", "#1B1C1F"];

	const camR = Math.max(bezel * 0.16, 1.5);
	const camRInner = Math.max(bezel * 0.07, 0.8);
	const deckBot = deckY + deckH;
	const deckBotEdge = deckY + deckH - deckRadius;
	const scoopR = scoopH * 0.5;
	const deckEdgeH = Math.max(deckH * 0.08, 1);

	return (
		svgOpen(w, h) +
		"<defs>" +
		`<linearGradient id="alu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${aluTop}"/><stop offset="1" stop-color="${aluBottom}"/></linearGradient>` +
		`<linearGradient id="scoop" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${scoopTop}"/><stop offset="1" stop-color="${scoopBottom}"/></linearGradient>` +
		`<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${deckH * 0.55}"/></filter>` +
		"</defs>" +
		// Baked ground shadow under the deck.
		`<ellipse cx="${w * 0.5}" cy="${deckY + deckH * 0.9}" rx="${w * 0.46}" ry="${deckH * 0.55}" fill="rgba(0,0,0,0.42)" filter="url(#soft)"/>` +
		// Panel with bezel; the video sits inset by the bezel.
		`<rect x="${panelX}" y="0" width="${panelW}" height="${panelH}" rx="${panelRadius}" fill="${panelFill}"/>` +
		// Camera dot centered in the top bezel.
		`<circle cx="${w * 0.5}" cy="${bezel * 0.5}" r="${camR}" fill="#17181C"/>` +
		`<circle cx="${w * 0.5}" cy="${bezel * 0.5}" r="${camRInner}" fill="#2A3138"/>` +
		// Deck with rounded bottom corners and the thumb scoop.
		`<path d="M 0 ${deckY} H ${w} V ${deckBotEdge} Q ${w} ${deckBot} ${w - deckRadius} ${deckBot} H ${deckRadius} Q 0 ${deckBot} 0 ${deckBotEdge} Z" fill="url(#alu)"/>` +
		`<rect x="0" y="${deckY}" width="${w}" height="${Math.max(deckH * 0.06, 1)}" fill="${aluEdge}" fill-opacity="0.35"/>` +
		`<path d="M ${(w - scoopW) * 0.5} ${deckY} h ${scoopW} v ${scoopH - scoopH * 0.5} a ${scoopR} ${scoopR} 0 0 1 -${scoopR} ${scoopR} h -${scoopW - scoopH} a ${scoopR} ${scoopR} 0 0 1 -${scoopR} -${scoopR} Z" fill="url(#scoop)"/>` +
		// Bottom edge line of the deck for definition.
		`<rect x="${deckRadius}" y="${deckY + deckH - deckEdgeH}" width="${w - deckRadius * 2}" height="${deckEdgeH}" fill="${aluEdge}" fill-opacity="0.6"/>` +
		"</svg>"
	);
}

/**
 * The SVG for a chrome card of `w`×`h` texture pixels wrapping a video content area of height
 * `contentH` texture pixels. Null without a frame.
 */
export function buildDeviceFrameSvg(
	frame: DeviceFrameSettings,
	w: number,
	h: number,
	contentH: number,
): string | null {
	switch (frame.style) {
		case "macOS":
			return macosSvg(w, h, contentH * MACOS_BAR_FRAC, frame.theme, frame.title);
		case "windows":
			return windowsSvg(w, h, contentH * WINDOWS_BAR_FRAC, frame.theme, frame.title);
		case "browser":
			return browserSvg(w, h, contentH * BROWSER_BAR_FRAC, frame.theme, frame.url);
		case "macbook":
			return macbookSvg(w, h, contentH, frame.theme);
		default:
			return null;
	}
}
