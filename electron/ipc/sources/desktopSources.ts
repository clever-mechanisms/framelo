import { app, BrowserWindow, type DesktopCapturerSource, desktopCapturer } from "electron";
import { ALLOW_FRAMELO_WINDOW_CAPTURE } from "../../ipcCore/constants";
import type { NativeMacWindowSource, ProcessedDesktopSource } from "../../ipcCore/types";
import { getScreen } from "../../ipcCore/utils";
import { getNativeMacWindowSources } from "../cursor/bounds";
import { getScreenSourceIdForDisplay } from "./sourceMapping";

const SOURCE_LIST_CACHE_TTL_MS = 1200;
let sourceListCache: {
	key: string;
	expiresAt: number;
	value: ProcessedDesktopSource[];
} | null = null;
let sourceListCacheExpiryTimer: NodeJS.Timeout | null = null;

// Cached entries hold thumbnail and icon data URLs, so drop them once they expire
// instead of keeping the last listing alive until the next request.
function cacheSourceList(key: string, value: ProcessedDesktopSource[]) {
	if (sourceListCacheExpiryTimer) {
		clearTimeout(sourceListCacheExpiryTimer);
	}
	const entry = { key, expiresAt: Date.now() + SOURCE_LIST_CACHE_TTL_MS, value };
	sourceListCache = entry;
	sourceListCacheExpiryTimer = setTimeout(() => {
		sourceListCacheExpiryTimer = null;
		if (sourceListCache === entry) {
			sourceListCache = null;
		}
	}, SOURCE_LIST_CACHE_TTL_MS);
	sourceListCacheExpiryTimer.unref?.();
}

function readCachedSourceList(key: string) {
	return sourceListCache?.key === key && sourceListCache.expiresAt > Date.now()
		? sourceListCache.value
		: null;
}

/** Whether a listing asks for this kind of source (both kinds when it names none). */
function includesSourceType(opts: Electron.SourcesOptions | undefined, type: "screen" | "window") {
	return Array.isArray(opts?.types) ? opts.types.includes(type) : true;
}

function normalizeDesktopSourceName(value: string) {
	return value.trim().replaceAll(/\s+/g, " ").toLowerCase();
}

async function fetchElectronSources(
	opts: Electron.SourcesOptions | undefined,
	types: Array<"screen" | "window">,
	strict: boolean | undefined,
): Promise<DesktopCapturerSource[]> {
	if (types.length === 0) return [];
	return desktopCapturer
		.getSources({
			...opts,
			types,
		})
		.catch((error) => {
			if (strict)
				throw new Error(
					"Unable to detect recording sources. Check capture permission and try again.",
				);
			console.warn(
				"desktopCapturer.getSources failed (screen recording permission may be missing):",
				error,
			);
			return [];
		});
}

/** Normalized names of Framelo's own windows, which the window list leaves out. */
function collectOwnWindowNames() {
	return new Set(
		[
			app.getName(),
			"Framelo",
			...BrowserWindow.getAllWindows().flatMap((win) => {
				const title = win.getTitle().trim();
				return title ? [title] : [];
			}),
		]
			.map((name) => normalizeDesktopSourceName(name))
			.filter(Boolean),
	);
}

function thumbnailDataUrl(source: DesktopCapturerSource | undefined) {
	return source?.thumbnail ? source.thumbnail.toDataURL() : null;
}

function isScreenSource(source: DesktopCapturerSource) {
	return source.id.startsWith("screen:");
}

function isWindowSource(source: DesktopCapturerSource) {
	return source.id.startsWith("window:");
}

function compareDisplaysLeftToRight(left: Electron.Display, right: Electron.Display) {
	return left.bounds.x - right.bounds.x || left.bounds.y - right.bounds.y || left.id - right.id;
}

/** One source per display, in left-to-right order, matched to Electron's screen sources. */
function buildScreenSources(
	electronSources: DesktopCapturerSource[],
	strict: boolean,
): ProcessedDesktopSource[] {
	const displays = [...getScreen().getAllDisplays()].sort(compareDisplaysLeftToRight);
	const primaryDisplayId = String(getScreen().getPrimaryDisplay().id);
	// desktopCapturer display_id values may not match screen.getAllDisplays() IDs, so fall
	// back to position-based matching when both lists have the same length.
	const screenSources = electronSources.filter(isScreenSource);
	const screenSourcesByDisplayId = new Map(
		screenSources.map((source) => [String(source.display_id ?? ""), source] as const),
	);
	const positionalSources = screenSources.length === displays.length ? screenSources : [];

	return displays.map((display, index) => {
		const displayId = String(display.id);
		const matchedSource = screenSourcesByDisplayId.get(displayId) ?? positionalSources[index];
		if (strict && !matchedSource)
			throw new Error("Unable to identify this screen. Try the picker again.");
		const displayName = `Screen ${index + 1}${displayId === primaryDisplayId ? " (Primary)" : ""}`;

		return {
			id: getScreenSourceIdForDisplay({ displayId, matchedSourceId: matchedSource?.id }),
			name: displayName,
			originalName: matchedSource?.name ?? displayName,
			display_id: displayId,
			thumbnail: thumbnailDataUrl(matchedSource),
			appIcon: null,
			sourceType: "screen" as const,
		};
	});
}

/** Whether the development build may list this window although it is Framelo's own. */
function isCapturableFrameloWindow(appName: string, windowName: string) {
	return (
		ALLOW_FRAMELO_WINDOW_CAPTURE && (appName === "framelo" || windowName.includes("framelo"))
	);
}

/** Whether a native window belongs in the list (Framelo's own windows are left out). */
function shouldListNativeWindow(
	source: NativeMacWindowSource,
	ownWindowNames: Set<string>,
	ownAppName: string,
) {
	const windowName = normalizeDesktopSourceName(source.windowTitle ?? source.name);
	const appName = normalizeDesktopSourceName(source.appName ?? "");
	if (isCapturableFrameloWindow(appName, windowName)) {
		return true;
	}
	if (!ALLOW_FRAMELO_WINDOW_CAPTURE && appName && appName === ownAppName) {
		return false;
	}
	return !ownWindowNames.has(windowName);
}

function nativeWindowAppIcon(
	source: NativeMacWindowSource,
	electronSource: DesktopCapturerSource | undefined,
	includeWindowIcons: boolean,
) {
	if (!includeWindowIcons) {
		return null;
	}
	return source.appIcon ?? electronSource?.appIcon?.toDataURL() ?? null;
}

/** Native macOS windows, with thumbnails and icons from Electron's matching sources. */
async function listNativeWindowSources(
	electronSources: DesktopCapturerSource[],
	ownWindowNames: Set<string>,
	ownAppName: string,
	includeWindowIcons: boolean,
): Promise<ProcessedDesktopSource[]> {
	const nativeWindowSources = await getNativeMacWindowSources();
	const electronWindowSourceMap = new Map(
		electronSources.filter(isWindowSource).map((source) => [source.id, source] as const),
	);

	return nativeWindowSources
		.filter((source) => shouldListNativeWindow(source, ownWindowNames, ownAppName))
		.map((source) => {
			const electronWindowSource = electronWindowSourceMap.get(source.id);
			return {
				id: source.id,
				name: source.name,
				originalName: source.name,
				display_id: source.display_id ?? electronWindowSource?.display_id ?? "",
				thumbnail: thumbnailDataUrl(electronWindowSource),
				appIcon: nativeWindowAppIcon(source, electronWindowSource, includeWindowIcons),
				appName: source.appName,
				windowTitle: source.windowTitle,
				bundleId: source.bundleId,
				sourceType: "window" as const,
			};
		});
}

/** Whether an Electron window source belongs in the fallback list. */
function shouldListElectronWindow(name: string, ownWindowNames: Set<string>) {
	const normalizedName = normalizeDesktopSourceName(name);
	if (!normalizedName || isCapturableFrameloWindow("", normalizedName)) {
		return true;
	}
	// Electron's titles are less exact than the native list's, so match loosely.
	return ![...ownWindowNames].some(
		(ownName) => normalizedName.includes(ownName) || ownName.includes(normalizedName),
	);
}

/** Electron's own window enumeration, used when the native window list fails. */
function listElectronWindowSources(
	electronSources: DesktopCapturerSource[],
	ownWindowNames: Set<string>,
	includeWindowIcons: boolean,
): ProcessedDesktopSource[] {
	return electronSources
		.filter(isWindowSource)
		.filter((source) => shouldListElectronWindow(source.name, ownWindowNames))
		.map((source) => ({
			id: source.id,
			name: source.name,
			originalName: source.name,
			display_id: source.display_id,
			thumbnail: thumbnailDataUrl(source),
			appIcon: includeWindowIcons && source.appIcon ? source.appIcon.toDataURL() : null,
			sourceType: "window" as const,
		}));
}

async function listWindowSources(
	electronSources: DesktopCapturerSource[],
	includeWindowIcons: boolean,
): Promise<ProcessedDesktopSource[]> {
	const ownWindowNames = collectOwnWindowNames();
	try {
		return await listNativeWindowSources(
			electronSources,
			ownWindowNames,
			normalizeDesktopSourceName(app.getName()),
			includeWindowIcons,
		);
	} catch (error) {
		console.warn("Falling back to Electron window enumeration:", error);
		return listElectronWindowSources(electronSources, ownWindowNames, includeWindowIcons);
	}
}

function sourceListCacheKey(opts: Electron.SourcesOptions | undefined) {
	return JSON.stringify({
		types: opts?.types,
		thumbnailSize: opts?.thumbnailSize,
		fetchWindowIcons: opts?.fetchWindowIcons,
	});
}

/**
 * Screens (left to right) then windows. A strict listing (the picker's final check) skips the
 * short-lived cache and throws instead of returning an incomplete list.
 */
export async function getDesktopSources(
	opts?: Electron.SourcesOptions,
	{ strict = false }: { strict?: boolean } = {},
): Promise<ProcessedDesktopSource[]> {
	const cacheKey = sourceListCacheKey(opts);
	const cached = strict ? null : readCachedSourceList(cacheKey);
	if (cached) {
		return cached;
	}

	const types = (["screen", "window"] as const).filter((type) => includesSourceType(opts, type));
	const electronSources = await fetchElectronSources(opts, types, strict);
	const screenSources = types.includes("screen")
		? buildScreenSources(electronSources, strict)
		: [];
	const windowSources = types.includes("window")
		? await listWindowSources(electronSources, Boolean(opts?.fetchWindowIcons))
		: [];

	const result = [...screenSources, ...windowSources];
	cacheSourceList(cacheKey, result);
	return result;
}
