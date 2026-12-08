const VALID_CUSTOM_WALLPAPER_MIME_TYPES = new Set([
	"image/jpeg",
	"image/jpg",
	"image/png",
	"image/webp",
]);

const VALID_CUSTOM_WALLPAPER_EXTENSION_PATTERN = /\.(jpe?g|png|webp)$/i;

export const CUSTOM_WALLPAPER_ACCEPT = ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp";

/** JPG, PNG or WebP. Falls back to the file extension when the browser omits the MIME type. */
export function isValidCustomWallpaperFile(file: {
	type?: string | null;
	name?: string | null;
}): boolean {
	const mimeType = typeof file.type === "string" ? file.type.trim().toLowerCase() : "";
	if (mimeType.length > 0) {
		return VALID_CUSTOM_WALLPAPER_MIME_TYPES.has(mimeType);
	}
	const fileName = typeof file.name === "string" ? file.name.trim() : "";
	return VALID_CUSTOM_WALLPAPER_EXTENSION_PATTERN.test(fileName);
}
