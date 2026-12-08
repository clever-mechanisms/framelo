import type { BrowserWindow } from "electron";
import { isRecord, pickFiniteNumbers } from "../src/lib/valueNormalization";
import { getScreen } from "./appWindow";
import {
	clampHudOverlayAnchor,
	getHudOverlayAnchorFromBarOffset,
	getHudOverlayCompactSize,
	type HudOverlayEdges,
	type HudOverlayLayout,
	type HudOverlayPoint,
	resolveHudOverlayLayout,
} from "./hudOverlayBounds";
import { getHudOverlayWindow, hudOverlay } from "./hudOverlayState";
import * as ipc from "./ipcCore/typedIpc";
import { positionUpdateToastWindow } from "./updateToastWindow";

/** Approximate distance from the HUD window bottom to the bar's center. */
const HUD_BAR_CENTER_FROM_BOTTOM_DIP = 68;

type HudCompactDrag = {
	pointerToAnchor: HudOverlayPoint;
	barEdges: HudOverlayEdges;
	lastCursor: HudOverlayPoint;
};

/**
 * Where the compact HUD window would sit if unclamped (null = bottom-centered
 * default). See resolveHudOverlayLayout().
 */
let hudBarAnchor: HudOverlayPoint | null = null;
let hudBarLayoutEpoch = 0;
let hudBarLayoutOffset: HudOverlayPoint = { x: 0, y: 0 };
let hudBarLayoutFullWorkArea = false;
let hudCompactDrag: HudCompactDrag | null = null;
let hudOverlayWebcamPreviewVisible = false;

function getHudOverlayDisplay() {
	const hudWindow = getHudOverlayWindow();
	if (hudWindow) {
		return getScreen().getDisplayMatching(hudWindow.getBounds());
	}
	return getScreen().getPrimaryDisplay();
}

function getHudOverlayAnchorDisplay() {
	if (!hudBarAnchor) {
		return getHudOverlayDisplay();
	}
	const { width, height } = getHudOverlayCompactSize(getHudOverlayDisplay().workArea);
	return getScreen().getDisplayMatching({ ...hudBarAnchor, width, height });
}

function getHudOverlayLayout(): HudOverlayLayout {
	// Only the floating webcam preview (recording/countdown) can be dragged
	// anywhere on the display, so only it needs a work-area-sized window. The
	// idle HUD stays compact so it does not composite a screen-sized layer or
	// receive forwarded mouse moves from the whole display.
	return resolveHudOverlayLayout({
		workArea: getHudOverlayAnchorDisplay().workArea,
		anchor: hudBarAnchor,
		fullWorkArea: hudOverlayWebcamPreviewVisible,
	});
}

export function getHudOverlayBounds() {
	return getHudOverlayLayout().bounds;
}

export function getHudOverlayBarLayoutState() {
	return {
		x: hudBarLayoutOffset.x,
		y: hudBarLayoutOffset.y,
		epoch: hudBarLayoutEpoch,
		fullWorkArea: hudBarLayoutFullWorkArea,
	};
}

/**
 * A fresh renderer starts with the bar at its default spot, so start the window there too.
 * The epoch keeps increasing so stale reports from a previous renderer can never be accepted.
 */
export function resetHudOverlayLayout() {
	hudOverlayWebcamPreviewVisible = false;
	hudBarAnchor = null;
	hudCompactDrag = null;
	hudBarLayoutOffset = { x: 0, y: 0 };
	hudBarLayoutFullWorkArea = false;
	hudBarLayoutEpoch += 1;
}

export function cancelHudCompactDrag() {
	hudCompactDrag = null;
}

function publishHudOverlayBarLayout(layout: HudOverlayLayout) {
	if (
		layout.barOffset.x === hudBarLayoutOffset.x &&
		layout.barOffset.y === hudBarLayoutOffset.y &&
		layout.fullWorkArea === hudBarLayoutFullWorkArea
	) {
		return;
	}

	hudBarLayoutOffset = { ...layout.barOffset };
	hudBarLayoutFullWorkArea = layout.fullWorkArea;
	hudBarLayoutEpoch += 1;
	const hud = hudOverlay.window;
	if (hud && !hud.webContents.isDestroyed()) {
		ipc.send(hud.webContents, "hud-overlay-bar-layout-changed", getHudOverlayBarLayoutState());
	}
}

function setHudOverlayWindowBounds(bounds: HudOverlayLayout["bounds"]) {
	const hud = hudOverlay.window;
	if (!hud || hud.isDestroyed()) {
		return;
	}
	const current = hud.getBounds();
	if (
		current.x === bounds.x &&
		current.y === bounds.y &&
		current.width === bounds.width &&
		current.height === bounds.height
	) {
		return;
	}
	hud.setBounds(bounds, false);
}

export function applyHudOverlayBounds() {
	const hud = hudOverlay.window;
	if (!hud || hud.isDestroyed()) {
		return;
	}
	const layout = getHudOverlayLayout();
	setHudOverlayWindowBounds(layout.bounds);
	publishHudOverlayBarLayout(layout);

	positionUpdateToastWindow();
	if (!hud.isVisible()) {
		return;
	}
	hud.moveTop();
}

export function setHudOverlayWebcamPreviewVisible(visible: boolean) {
	if (hudOverlayWebcamPreviewVisible === visible) {
		return;
	}

	hudOverlayWebcamPreviewVisible = visible;
	// The renderer only shows the floating preview while recording or counting
	// down; it is what switches the HUD between the compact window and the
	// work-area-sized one.
	hudCompactDrag = null;
	applyHudOverlayBounds();
}

function toFiniteNumber(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const HUD_BAR_EDGE_KEYS = ["left", "top", "right", "bottom"] as const;
const HUD_POINT_KEYS = ["x", "y"] as const;

/** The renderer's drag-start payload: the bar's rect and its offset in the window, all finite. */
function parseHudDragStartDetails(
	details: unknown,
): { barRect: HudOverlayEdges; barOffset: HudOverlayPoint } | null {
	if (!isRecord(details)) {
		return null;
	}
	const barRect = pickFiniteNumbers(details.barRect, HUD_BAR_EDGE_KEYS);
	const barOffset = pickFiniteNumbers(details.barOffset, HUD_POINT_KEYS);
	return barRect && barOffset ? { barRect, barOffset } : null;
}

function startHudCompactDrag(hud: BrowserWindow, cursor: HudOverlayPoint, details: unknown) {
	const parsed = parseHudDragStartDetails(details);
	if (!parsed) {
		hudCompactDrag = null;
		return;
	}
	const bounds = hud.getBounds();
	// The renderer is authoritative for where the bar currently is.
	const anchor = {
		x: Math.round(bounds.x + parsed.barOffset.x),
		y: Math.round(bounds.y + parsed.barOffset.y),
	};
	hudBarAnchor = anchor;
	hudCompactDrag = {
		pointerToAnchor: { x: cursor.x - anchor.x, y: cursor.y - anchor.y },
		barEdges: {
			left: parsed.barRect.left - parsed.barOffset.x,
			top: parsed.barRect.top - parsed.barOffset.y,
			right: parsed.barRect.right - parsed.barOffset.x,
			bottom: parsed.barRect.bottom - parsed.barOffset.y,
		},
		lastCursor: cursor,
	};
	hudBarLayoutOffset = { ...parsed.barOffset };
}

function moveHudCompactDrag(drag: HudCompactDrag, cursor: HudOverlayPoint) {
	if (drag.lastCursor.x === cursor.x && drag.lastCursor.y === cursor.y) {
		return;
	}
	drag.lastCursor = cursor;

	const { workArea } = getScreen().getDisplayNearestPoint(cursor);
	hudBarAnchor = clampHudOverlayAnchor(
		{
			x: cursor.x - drag.pointerToAnchor.x,
			y: cursor.y - drag.pointerToAnchor.y,
		},
		drag.barEdges,
		workArea,
	);
	const layout = resolveHudOverlayLayout({
		workArea,
		anchor: hudBarAnchor,
		fullWorkArea: false,
	});
	setHudOverlayWindowBounds(layout.bounds);
	publishHudOverlayBarLayout(layout);
}

export function handleHudOverlayDrag(phase: string, details: unknown) {
	const hud = hudOverlay.window;
	if (!hud || hud.isDestroyed()) return;

	// While the work-area-sized window hosts the floating webcam preview the
	// renderer drags the bar with CSS and reports the result instead.
	if (hudBarLayoutFullWorkArea && phase !== "end") {
		hudCompactDrag = null;
		return;
	}

	// The compact window is moved natively. Use the main-process cursor so the
	// math stays in one DIP coordinate space across mixed-DPI displays.
	const cursor = getScreen().getCursorScreenPoint();

	if (phase === "start") {
		startHudCompactDrag(hud, cursor, details);
		return;
	}

	if (phase === "move" && hudCompactDrag) {
		moveHudCompactDrag(hudCompactDrag, cursor);
		return;
	}

	if (phase === "end") {
		hudCompactDrag = null;
		positionUpdateToastWindow();
	}
}

/** The renderer reports where it settled the bar after main published layout `epoch`. */
export function reportHudOverlayBarOffset(x: unknown, y: unknown, epoch: unknown) {
	const offsetX = toFiniteNumber(x);
	const offsetY = toFiniteNumber(y);
	const hud = hudOverlay.window;
	if (
		offsetX === null ||
		offsetY === null ||
		epoch !== hudBarLayoutEpoch ||
		hudCompactDrag ||
		!hud ||
		hud.isDestroyed()
	) {
		// A stale epoch means main already moved the layout on; the renderer
		// will receive (and settle on) the newer offset.
		return;
	}

	const bounds = hud.getBounds();
	hudBarAnchor = getHudOverlayAnchorFromBarOffset({
		bounds,
		workArea: getScreen().getDisplayMatching(bounds).workArea,
		fullWorkArea: hudBarLayoutFullWorkArea,
		barOffset: { x: offsetX, y: offsetY },
	});
	hudBarLayoutOffset = { x: offsetX, y: offsetY };
}

function isAnchoredBarOnAnyDisplay(screen: Electron.Screen, anchor: HudOverlayPoint): boolean {
	const { width, height } = getHudOverlayCompactSize(getHudOverlayDisplay().workArea);
	// The bar sits at the bottom center of the anchored rect.
	const barCenter = {
		x: anchor.x + width / 2,
		y: anchor.y + height - HUD_BAR_CENTER_FROM_BOTTOM_DIP,
	};
	return screen
		.getAllDisplays()
		.some(
			(d) =>
				barCenter.x >= d.workArea.x &&
				barCenter.x < d.workArea.x + d.workArea.width &&
				barCenter.y >= d.workArea.y &&
				barCenter.y < d.workArea.y + d.workArea.height,
		);
}

/**
 * Resets the user's saved HUD position when displays change so the bar doesn't end up
 * stranded off-screen after a monitor is disconnected. Returns the unsubscribe.
 */
export function watchHudOverlayDisplays(): () => void {
	const screen = getScreen();
	const handleDisplayRemoved = () => {
		hudBarAnchor = null;
		hudCompactDrag = null;
	};
	const handleDisplayMetricsChanged = () => {
		if (hudBarAnchor && !isAnchoredBarOnAnyDisplay(screen, hudBarAnchor)) {
			hudBarAnchor = null;
		}
		applyHudOverlayBounds();
	};
	screen.on("display-removed", handleDisplayRemoved);
	screen.on("display-metrics-changed", handleDisplayMetricsChanged);
	return () => {
		screen.removeListener("display-removed", handleDisplayRemoved);
		screen.removeListener("display-metrics-changed", handleDisplayMetricsChanged);
	};
}
