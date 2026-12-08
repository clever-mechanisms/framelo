import { Assets, CanvasSource, Texture } from "pixi.js";
import minimalCursorUrl from "@/assets/cursors/custom/minimal-cursor.svg";
import {
	type CursorStyle,
	type CursorTelemetryPoint,
	DEFAULT_CURSOR_STYLE,
} from "@/lib/scene/model/cursor";
import { clamp } from "@/lib/valueNormalization";
import { findOpaqueBounds, invertVisiblePixels } from "./cursorPixels";
import { cursorSetAssets } from "./uploadedCursorAssets";

// Cursor images rasterized into textures, per cursor style and cursor type.

type CursorAssetKey = NonNullable<CursorTelemetryPoint["cursorType"]>;
type StatefulCursorStyle = Extract<CursorStyle, "macos" | "tahoe" | "tahoe-inverted" | "windows11">;
type SingleCursorStyle = Extract<CursorStyle, "dot" | "figma">;

export type LoadedCursorAsset = {
	texture: Texture;
	/** Rasterized pixels (the inverted Tahoe set is drawn from them). */
	source: HTMLCanvasElement | HTMLImageElement;
	width: number;
	height: number;
	aspectRatio: number;
	anchorX: number;
	anchorY: number;
};

const MIN_RASTERIZED_CURSOR_HEIGHT = 512;

// Cursor assets are rasterized per load group, only for the styles that are actually
// rendered: rasterizing every set up front cost ~200 ms of main-thread time per editor open.
type CursorAssetLoadGroup = StatefulCursorStyle | SingleCursorStyle;
const cursorAssetLoads = new Map<CursorAssetLoadGroup, Promise<void>>();
let loadedCursorSetAssets: Partial<
	Record<StatefulCursorStyle, Partial<Record<CursorAssetKey, LoadedCursorAsset>>>
> = {};
let loadedCursorStyleAssets: Partial<Record<SingleCursorStyle, LoadedCursorAsset>> = {};
const SUPPORTED_CURSOR_KEYS: CursorAssetKey[] = [
	"arrow",
	"text",
	"pointer",
	"crosshair",
	"open-hand",
	"closed-hand",
	"resize-ew",
	"resize-ns",
	"not-allowed",
];

function isStatefulCursorStyle(style: CursorStyle): style is StatefulCursorStyle {
	return (
		style === "macos" ||
		style === "tahoe" ||
		style === "tahoe-inverted" ||
		style === "windows11"
	);
}

function isSingleCursorStyle(style: CursorStyle): style is SingleCursorStyle {
	return style === "dot" || style === "figma";
}

/** The load group a style renders from. Unknown (legacy) styles render as Tahoe. */
function getCursorAssetLoadGroup(style: CursorStyle): CursorAssetLoadGroup {
	return isStatefulCursorStyle(style) || isSingleCursorStyle(style) ? style : "tahoe";
}

/**
 * Wraps a canvas as a texture without a PNG round trip. The canvas must not be drawn
 * to afterwards: it stays the texture's source and is uploaded on first render.
 */
function createCanvasTexture(canvas: HTMLCanvasElement) {
	return configureCursorTexture(
		new Texture({ source: new CanvasSource({ resource: canvas, resolution: 1 }) }),
	);
}

function createCanvasCursorAsset(
	canvas: HTMLCanvasElement,
	anchorX: number,
	anchorY: number,
): LoadedCursorAsset {
	return {
		texture: createCanvasTexture(canvas),
		source: canvas,
		width: canvas.width,
		height: canvas.height,
		aspectRatio: canvas.height > 0 ? canvas.width / canvas.height : 1,
		anchorX,
		anchorY,
	};
}

async function createCursorStyleAsset(style: SingleCursorStyle): Promise<LoadedCursorAsset> {
	if (style === "figma") {
		const image = await loadImage(minimalCursorUrl);
		const sourceCanvas = document.createElement("canvas");
		sourceCanvas.width = image.naturalWidth;
		sourceCanvas.height = image.naturalHeight;
		const sourceCtx = sourceCanvas.getContext("2d")!;
		sourceCtx.drawImage(image, 0, 0);
		const trimmed = trimCanvasToAlpha(sourceCanvas, { x: 40, y: 22 });

		return createCanvasCursorAsset(
			trimmed.canvas,
			trimmed.hotspot && trimmed.width > 0 ? trimmed.hotspot.x / trimmed.width : 0,
			trimmed.hotspot && trimmed.height > 0 ? trimmed.hotspot.y / trimmed.height : 0,
		);
	}

	const canvas = document.createElement("canvas");
	canvas.width = 112;
	canvas.height = 112;
	const ctx = canvas.getContext("2d")!;
	const cx = canvas.width / 2;
	const cy = canvas.height / 2;
	const radius = 26;
	ctx.fillStyle = "#ffffff";
	ctx.strokeStyle = "rgba(15, 23, 42, 0.88)";
	ctx.lineWidth = 10;
	ctx.beginPath();
	ctx.arc(cx, cy, radius, 0, Math.PI * 2);
	ctx.fill();
	ctx.stroke();

	return createCanvasCursorAsset(canvas, 0.5, 0.5);
}

/** A cursor asset drawn straight from a loaded image's texture. */
function createImageCursorAsset(
	texture: Texture,
	image: HTMLImageElement,
	anchor: { x: number; y: number },
): LoadedCursorAsset {
	return {
		texture,
		source: image,
		width: image.naturalWidth,
		height: image.naturalHeight,
		aspectRatio: image.naturalHeight > 0 ? image.naturalWidth / image.naturalHeight : 1,
		anchorX: clamp(anchor.x, 0, 1),
		anchorY: clamp(anchor.y, 0, 1),
	};
}

async function createRasterizedCursorAsset(
	url: string,
	anchor: { x: number; y: number },
	options: { preserveCanvas?: boolean } = {},
): Promise<LoadedCursorAsset> {
	const image = await loadImage(url);
	const sourceCanvas = document.createElement("canvas");
	const rasterScale =
		image.naturalHeight > 0
			? Math.max(1, MIN_RASTERIZED_CURSOR_HEIGHT / image.naturalHeight)
			: 1;
	sourceCanvas.width = Math.max(1, Math.round(image.naturalWidth * rasterScale));
	sourceCanvas.height = Math.max(1, Math.round(image.naturalHeight * rasterScale));
	const sourceCtx = sourceCanvas.getContext("2d");
	if (!sourceCtx) {
		await Assets.load(url);
		const texture = configureCursorTexture(Texture.from(url));
		return createImageCursorAsset(texture, image, anchor);
	}

	sourceCtx.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
	sourceCtx.drawImage(image, 0, 0, sourceCanvas.width, sourceCanvas.height);

	if (options.preserveCanvas) {
		return createCanvasCursorAsset(sourceCanvas, clamp(anchor.x, 0, 1), clamp(anchor.y, 0, 1));
	}

	const trimmed = trimCanvasToAlpha(sourceCanvas, {
		x: sourceCanvas.width * clamp(anchor.x, 0, 1),
		y: sourceCanvas.height * clamp(anchor.y, 0, 1),
	});

	return createCanvasCursorAsset(
		trimmed.canvas,
		trimmed.hotspot && trimmed.width > 0
			? clamp(trimmed.hotspot.x / trimmed.width, 0, 1)
			: clamp(anchor.x, 0, 1),
		trimmed.hotspot && trimmed.height > 0
			? clamp(trimmed.hotspot.y / trimmed.height, 0, 1)
			: clamp(anchor.y, 0, 1),
	);
}

function loadImage(dataUrl: string) {
	return new Promise<HTMLImageElement>((resolve, reject) => {
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () =>
			reject(new Error(`Failed to load cursor image: ${dataUrl.slice(0, 128)}`));
		image.src = dataUrl;
	});
}

function configureCursorTexture(texture: Texture) {
	texture.source.scaleMode = "linear";
	texture.source.autoGenerateMipmaps = true;
	return texture;
}

function trimCanvasToAlpha(canvas: HTMLCanvasElement, hotspot?: { x: number; y: number }) {
	const ctx = canvas.getContext("2d");
	if (!ctx) {
		return { canvas, width: canvas.width, height: canvas.height, hotspot };
	}

	const { width, height } = canvas;
	const { minX, minY, maxX, maxY } = findOpaqueBounds(
		ctx.getImageData(0, 0, width, height).data,
		width,
		height,
	);

	if (maxX < minX || maxY < minY) {
		return { canvas, width, height, hotspot };
	}

	const croppedWidth = maxX - minX + 1;
	const croppedHeight = maxY - minY + 1;
	const croppedCanvas = document.createElement("canvas");
	croppedCanvas.width = croppedWidth;
	croppedCanvas.height = croppedHeight;
	const croppedCtx = croppedCanvas.getContext("2d")!;
	croppedCtx.drawImage(
		canvas,
		minX,
		minY,
		croppedWidth,
		croppedHeight,
		0,
		0,
		croppedWidth,
		croppedHeight,
	);

	return {
		canvas: croppedCanvas,
		width: croppedWidth,
		height: croppedHeight,
		hotspot: hotspot
			? {
					x: hotspot.x - minX,
					y: hotspot.y - minY,
				}
			: undefined,
	};
}

function createInvertedCursorAsset(asset: LoadedCursorAsset): LoadedCursorAsset {
	const canvas = document.createElement("canvas");
	canvas.width = asset.width;
	canvas.height = asset.height;
	const ctx = canvas.getContext("2d")!;
	ctx.drawImage(asset.source, 0, 0);
	const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
	invertVisiblePixels(imageData.data);
	ctx.putImageData(imageData, 0, 0);

	return {
		...createCanvasCursorAsset(canvas, asset.anchorX, asset.anchorY),
		aspectRatio: asset.aspectRatio,
	};
}

/**
 * The loaded asset for a style and cursor type (falling back to the style's arrow), or
 * null while the style's assets are not loaded.
 */
export function findCursorAsset(style: CursorStyle, key: CursorAssetKey): LoadedCursorAsset | null {
	if (isStatefulCursorStyle(style)) {
		const assetMap = loadedCursorSetAssets[style];
		return assetMap?.[key] ?? assetMap?.arrow ?? null;
	}

	if (isSingleCursorStyle(style)) {
		return loadedCursorStyleAssets[style] ?? null;
	}

	return findCursorAsset("tahoe", key);
}

async function loadCursorSet(
	style: keyof typeof cursorSetAssets,
): Promise<Partial<Record<CursorAssetKey, LoadedCursorAsset>>> {
	const entries = await Promise.all(
		SUPPORTED_CURSOR_KEYS.map(async (key) => {
			const sourceAsset = cursorSetAssets[style][key];
			if (!sourceAsset?.url) {
				console.warn(`[CursorRenderer] No cursor image for: ${style}/${key}`);
				return null;
			}

			try {
				const asset = await createRasterizedCursorAsset(
					sourceAsset.url,
					sourceAsset.fallbackAnchor,
					{ preserveCanvas: sourceAsset.preserveCanvas },
				);

				return [key, asset] as const;
			} catch (error) {
				console.warn(
					`[CursorRenderer] Failed to load cursor image for: ${style}/${key}`,
					error,
				);
				return null;
			}
		}),
	);

	const assets = Object.fromEntries(entries.filter(Boolean).map((entry) => entry!)) as Partial<
		Record<CursorAssetKey, LoadedCursorAsset>
	>;
	if (!assets.arrow) {
		throw new Error(`Failed to initialize the ${style} arrow cursor asset`);
	}
	return assets;
}

async function loadCursorAssetGroup(group: CursorAssetLoadGroup): Promise<void> {
	if (isSingleCursorStyle(group)) {
		loadedCursorStyleAssets = {
			...loadedCursorStyleAssets,
			[group]: await createCursorStyleAsset(group),
		};
		return;
	}

	if (group === "tahoe-inverted") {
		await ensureCursorAssetGroupLoaded("tahoe");
		const tahoeAssets = loadedCursorSetAssets.tahoe ?? {};
		const invertedAssets = Object.fromEntries(
			(Object.entries(tahoeAssets) as Array<[CursorAssetKey, LoadedCursorAsset]>).map(
				([key, asset]) => [key, createInvertedCursorAsset(asset)] as const,
			),
		) as Partial<Record<CursorAssetKey, LoadedCursorAsset>>;
		loadedCursorSetAssets = { ...loadedCursorSetAssets, "tahoe-inverted": invertedAssets };
		return;
	}

	const setAssets = await loadCursorSet(group);
	loadedCursorSetAssets = { ...loadedCursorSetAssets, [group]: setAssets };
}

function ensureCursorAssetGroupLoaded(group: CursorAssetLoadGroup): Promise<void> {
	let load = cursorAssetLoads.get(group);
	if (!load) {
		load = loadCursorAssetGroup(group);
		cursorAssetLoads.set(group, load);
		// A failed load is retried by the next request.
		load.catch(() => {
			if (cursorAssetLoads.get(group) === load) {
				cursorAssetLoads.delete(group);
			}
		});
	}
	return load;
}

/**
 * Rasterizes the cursor assets that `style` renders with. Each style is loaded once;
 * PixiCursorOverlay skips the cursor until its style is loaded.
 */
export async function preloadCursorAssets(style: CursorStyle = DEFAULT_CURSOR_STYLE) {
	await ensureCursorAssetGroupLoaded(getCursorAssetLoadGroup(style));
}
