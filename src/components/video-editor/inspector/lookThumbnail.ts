import { type ColorGrade, getColorGradeUniforms, gradeColor } from "@/lib/scene/frame/colorGrade";
import {
	type FrameBorderSettings,
	type FrameShadowDetail,
	getFrameBorderColorNumber,
	isFrameBorderVisible,
} from "@/lib/scene/frame/frameStyle";

/**
 * The sample scene of the Color tiles (`ColorGradeSection`). A graded look's miniature shows it
 * through the look's grade in place of the plain white recording.
 */
const GRADE_SAMPLE_STOPS: ReadonlyArray<{ rgb: [number, number, number]; at: number }> = [
	{ rgb: [0x60, 0xa5, 0xfa], at: 0 },
	{ rgb: [0xe2, 0xe8, 0xf0], at: 35 },
	{ rgb: [0xfb, 0x92, 0x3c], at: 62 },
	{ rgb: [0x1e, 0x29, 0x3b], at: 100 },
];

function toCssRgb([red, green, blue]: readonly [number, number, number]) {
	return `rgb(${Math.round(red * 255)} ${Math.round(green * 255)} ${Math.round(blue * 255)})`;
}

/**
 * The miniature recording's fill for a look's grade: the sample scene graded with the shader's
 * CPU reference (at the frame center, so without vignette or grain), or null for no grade.
 */
export function getLookThumbnailRecordingFill(grade: ColorGrade | undefined): string | null {
	const uniforms = getColorGradeUniforms(grade);
	if (!uniforms) return null;
	const stops = GRADE_SAMPLE_STOPS.map(({ rgb, at }) => {
		const graded = gradeColor([rgb[0] / 255, rgb[1] / 255, rgb[2] / 255], uniforms);
		return `${toCssRgb(graded)} ${at}%`;
	});
	return `linear-gradient(160deg, ${stops.join(", ")})`;
}

/**
 * The miniature's drop shadow for the Shadow slider, scaled by the shadow detail the way
 * `applyShadowLayerDetail` scales the real one: size moves the drop and widens the blur, blur
 * softens it, opacity darkens it. The default detail gives the plain slider's shadow.
 */
export function getLookThumbnailShadow(
	shadowIntensity: number,
	detail: FrameShadowDetail | undefined,
): string | null {
	if (shadowIntensity <= 0) return null;
	const size = Math.max(0, detail?.size ?? 1);
	const blur = Math.max(0, detail?.blur ?? 1);
	const opacity = Math.max(0, detail?.opacity ?? 1);
	const offsetY = (0.5 + shadowIntensity) * size;
	const radius = (1 + shadowIntensity * 3) * size * blur;
	const alpha = Math.min(1, (0.15 + shadowIntensity * 0.3) * opacity);
	return `0 ${offsetY}px ${radius}px rgb(0 0 0 / ${alpha})`;
}

/**
 * The frame border as a ring outside the miniature recording's edge, like the real border. Real
 * widths are well under a pixel at this size, so the ring is 1 to 2 px: it shows that the look
 * has a border, its color and its opacity.
 */
export function getLookThumbnailBorder(border: FrameBorderSettings | undefined): string | null {
	if (!border || !isFrameBorderVisible(border)) return null;
	const width = Math.min(2, Math.max(1, border.width / 4));
	const color = getFrameBorderColorNumber(border);
	return `0 0 0 ${width}px rgb(${(color >> 16) & 0xff} ${(color >> 8) & 0xff} ${color & 0xff} / ${border.opacity})`;
}
