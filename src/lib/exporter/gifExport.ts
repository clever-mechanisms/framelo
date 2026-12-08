// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/ExportPage.tsx
// (GIF_FPS_OPTIONS, the 720p/1080p GIF sizes and the 720p @ 15 fps fallback) and
// crates/enc-gif/src/lib.rs (infinite loop). Cap encodes with gifski; Framelo renders the
// edited video through its normal MP4 pipeline and converts that file with the bundled
// FFmpeg (palettegen + paletteuse), see electron/ipc/export/gifTranscode.ts.
//
// Kept free of runtime imports so the main process can share these constants.

import type { ExportEncodingMode, ExportMp4FrameRate, ExportQuality } from "./exportFormatTypes";

/** Cap's GIF_FPS_OPTIONS. */
export const GIF_FRAME_RATES = [10, 15, 20, 25, 30] as const;
export type GifFrameRate = (typeof GIF_FRAME_RATES)[number];

/** Cap only offers 720p and 1080p for GIFs. */
export const GIF_SIZES = ["720p", "1080p"] as const;
export type GifSize = (typeof GIF_SIZES)[number];

/** Cap's fallback when the saved settings are not valid GIF settings: 720p at 15 fps. */
export const DEFAULT_GIF_FRAME_RATE: GifFrameRate = 15;
export const DEFAULT_GIF_SIZE: GifSize = "720p";

/** GIFs loop forever, like Cap's `Repeat::Infinite`. FFmpeg's `-loop 0` means infinite. */
export const GIF_LOOP_FOREVER = 0;

/**
 * The intermediate MP4 is only an input for the palette, so it is rendered at the
 * highest bitrate step to keep text edges clean before quantisation.
 */
export const GIF_INTERMEDIATE_ENCODING_MODE: ExportEncodingMode = "quality";

const INTERMEDIATE_FRAME_RATES: readonly ExportMp4FrameRate[] = [24, 30, 60];
const FALLBACK_INTERMEDIATE_FRAME_RATE: ExportMp4FrameRate = 30;

export type GifExportOptions = {
	frameRate: GifFrameRate;
	size: GifSize;
};

export function isGifFrameRate(value: unknown): value is GifFrameRate {
	return typeof value === "number" && (GIF_FRAME_RATES as readonly number[]).includes(value);
}

export function normalizeGifFrameRate(value: unknown): GifFrameRate {
	return isGifFrameRate(value) ? value : DEFAULT_GIF_FRAME_RATE;
}

export function normalizeGifSize(value: unknown): GifSize {
	return value === "720p" || value === "1080p" ? value : DEFAULT_GIF_SIZE;
}

/** The MP4 resolution step that renders a GIF size (short side 720 or 1080, never upscaled). */
export function gifSizeToExportQuality(size: GifSize): ExportQuality {
	return size === "1080p" ? "good" : "medium";
}

/**
 * Frame rate of the intermediate MP4. GIF frames are picked from it with FFmpeg's fps
 * filter, so the lowest MP4 rate that is a whole multiple of the GIF rate gives evenly
 * spaced frames (10/15/30 from 30, 20 from 60). 25 fps has no such rate and is picked
 * from 30 fps by nearest timestamp.
 */
export function resolveGifIntermediateFrameRate(frameRate: GifFrameRate): ExportMp4FrameRate {
	return (
		INTERMEDIATE_FRAME_RATES.find((rate) => rate % frameRate === 0) ??
		FALLBACK_INTERMEDIATE_FRAME_RATE
	);
}

export function getGifExportFileName(timestamp: number): string {
	return `export-${timestamp}.gif`;
}
