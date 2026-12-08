// Google Fonts loading and management utility

export interface CustomFont {
	id: string;
	name: string; // Display name
	fontFamily: string; // CSS font-family value
	importUrl: string; // Google Fonts @import URL
}

const STORAGE_KEY = "framelo_custom_fonts";
const LEGACY_STORAGE_KEY = "openscreen_custom_fonts";
const loadedFonts = new Set<string>();

export class DuplicateFontError extends Error {
	constructor(fontName: string) {
		super(`Font "${fontName}" has already been added`);
		this.name = "DuplicateFontError";
	}
}

// Load custom fonts from localStorage
export function getCustomFonts(): CustomFont[] {
	try {
		const stored =
			localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
		return stored ? JSON.parse(stored) : [];
	} catch (error) {
		console.error("Failed to load custom fonts from storage:", error);
		return [];
	}
}

// Save custom fonts to localStorage
function saveCustomFonts(fonts: CustomFont[]): void {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(fonts));
		localStorage.removeItem(LEGACY_STORAGE_KEY);
	} catch (error) {
		console.error("Failed to save custom fonts to storage:", error);
	}
}

// Add a new custom font (throws error if font fails to load)
export async function addCustomFont(font: CustomFont): Promise<CustomFont[]> {
	const fonts = getCustomFonts();
	const normalizedFontFamily = font.fontFamily.trim().toLowerCase();
	const exists = fonts.some(
		(existingFont) =>
			existingFont.id === font.id ||
			existingFont.fontFamily.trim().toLowerCase() === normalizedFontFamily,
	);

	if (exists) {
		throw new DuplicateFontError(font.name);
	}

	// Try to load the font first - this will throw if it fails
	await loadFont(font);

	// Only add to storage if font loaded successfully
	fonts.push(font);
	saveCustomFonts(fonts);

	return fonts;
}

const FONT_LOAD_TIMEOUT_MS = 5000;

/** Rejects with "Font load timeout" when `promise` takes longer than the font load allows. */
function withFontTimeout<T>(promise: Promise<T>): Promise<T> {
	return Promise.race([
		promise,
		new Promise<never>((_, reject) =>
			setTimeout(() => reject(new Error("Font load timeout")), FONT_LOAD_TIMEOUT_MS),
		),
	]);
}

/** Adds the font's Google Fonts stylesheet; resolves once it loaded, rejects when it failed. */
function addFontStylesheet(font: CustomFont): Promise<void> {
	const linkId = `custom-font-${font.id}`;
	document.getElementById(linkId)?.remove();
	const link = document.createElement("link");
	link.id = linkId;
	link.rel = "stylesheet";
	link.href = font.importUrl;
	const loaded = new Promise<void>((resolve, reject) => {
		link.onload = () => resolve();
		link.onerror = () => reject(new Error(`Font "${font.fontFamily}" failed to load`));
	});
	document.head.appendChild(link);
	return loaded;
}

/**
 * Load a Google Font into the document. Waits for its stylesheet, then for a face of its
 * family: `document.fonts.check` alone also passes for a family nothing defines, so a URL
 * that names no real font would be accepted.
 */
async function loadFont(font: CustomFont): Promise<void> {
	if (loadedFonts.has(font.id)) return;
	try {
		await withFontTimeout(addFontStylesheet(font));
		const faces = await withFontTimeout(document.fonts.load(`16px "${font.fontFamily}"`));
		if (faces.length === 0) throw new Error(`Font "${font.fontFamily}" failed to load`);
		loadedFonts.add(font.id);
	} catch (error) {
		document.getElementById(`custom-font-${font.id}`)?.remove();
		throw error;
	}
}

// Load all stored custom fonts on app initialization
export function loadAllCustomFonts(): Promise<void[]> {
	const fonts = getCustomFonts();
	return Promise.all(
		fonts.map((font) =>
			loadFont(font).catch((err) => {
				console.error("Failed to load custom font:", font.name, err);
			}),
		),
	);
}

// Generate a unique ID for a font
export function generateFontId(name: string): string {
	return `${name.toLowerCase().replaceAll(/\s+/g, "-")}-${Date.now()}`;
}

// Parse Google Fonts @import URL to extract font family name
export function parseFontFamilyFromImport(importUrl: string): string | null {
	try {
		// Extract from URL like: https://fonts.googleapis.com/css2?family=Roboto:wght@400;700&display=swap
		const url = new URL(importUrl);
		const familyParam = url.searchParams.get("family");

		if (familyParam) {
			// Remove weight/style info: "Roboto:wght@400;700" -> "Roboto"
			const fontName = familyParam.split(":")[0];
			// Replace + with spaces: "Open+Sans" -> "Open Sans"
			return fontName.replaceAll("+", " ");
		}

		return null;
	} catch (error) {
		console.error("Failed to parse font family from import URL:", error);
		return null;
	}
}

// Validate if a string looks like a Google Fonts import URL
export function isValidGoogleFontsUrl(url: string): boolean {
	try {
		const urlObj = new URL(url);
		return (
			urlObj.protocol === "https:" &&
			urlObj.hostname === "fonts.googleapis.com" &&
			/^\/css2?$/.test(urlObj.pathname) &&
			urlObj.searchParams.has("family")
		);
	} catch {
		return false;
	}
}
