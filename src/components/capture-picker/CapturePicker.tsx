import type { PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useScopedT } from "@/contexts/I18nContext";
import type { CapturePick, CapturePickerWindow } from "../../../shared/ipc/types";
import {
	AREA_HANDLES,
	type AreaHandle,
	type AreaRect,
	frontmostAt,
	MIN_AREA_SIZE,
	moveAreaRect,
	normalizeAreaRect,
	rectContains,
	resizeAreaRect,
} from "./areaGeometry";

type Target =
	| { kind: "window"; window: CapturePickerWindow; rect: AreaRect }
	| { kind: "screen"; rect: AreaRect }
	| { kind: "area"; rect: AreaRect };

function screenRect() {
	return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
}

/** Runs `callback` once the current state has been painted. */
function afterNextPaint(callback: () => void) {
	requestAnimationFrame(() => requestAnimationFrame(callback));
}

function toCapturePick(
	pick: Target,
	displayId: number,
	origin: { x: number; y: number },
): CapturePick {
	const common = { displayId, record: false };
	switch (pick.kind) {
		case "window":
			return { ...common, kind: "window", windowId: pick.window.id };
		case "screen":
			return { ...common, kind: "screen" };
		case "area":
			return {
				...common,
				kind: "area",
				...pick.rect,
				x: origin.x + pick.rect.x,
				y: origin.y + pick.rect.y,
			};
	}
}

function targetLabel(target: Target | null, t: (key: string) => string): string {
	if (target?.kind === "window") {
		return [target.window.appName, target.window.title].filter(Boolean).join(" — ");
	}
	return target?.kind === "screen" ? t("capturePicker.entireScreen") : t("capturePicker.area");
}

/** A handle's position along one axis: on the `start` edge, on the `end` edge, or centred. */
function handleOffset(handle: AreaHandle, start: "w" | "n", end: "e" | "s") {
	if (handle.includes(start)) return "0%";
	if (handle.includes(end)) return "100%";
	return "50%";
}

/** Chooses a source only. Recording remains controlled by the existing HUD. */
function CapturePicker() {
	const t = useScopedT("launch");
	const displayId = Number(new URLSearchParams(window.location.search).get("displayId"));
	const [target, setTarget] = useState<Target | null>(null);
	const windows = useRef<{ window: CapturePickerWindow; rect: AreaRect }[]>([]);
	const origin = useRef({ x: window.screenX, y: window.screenY });
	const current = useRef<Target | null>(null);
	const press = useRef<{
		x: number;
		y: number;
		drawing: boolean;
		rect?: AreaRect;
		handle?: AreaHandle;
	} | null>(null);
	const editingArea = useRef(false);
	const completed = useRef(false);
	const toolbar = useRef<HTMLDivElement>(null);
	const targetAt = useCallback((x: number, y: number): Target => {
		const hit = frontmostAt(windows.current, x, y);
		return hit
			? { kind: "window", window: hit.window, rect: hit.rect }
			: { kind: "screen", rect: screenRect() };
	}, []);
	const update = (next: Target) => {
		const previous = current.current;
		if (
			previous?.kind === next.kind &&
			(previous.kind !== "window" ||
				(next.kind === "window" && previous.window.id === next.window.id)) &&
			previous.rect.x === next.rect.x &&
			previous.rect.y === next.rect.y &&
			previous.rect.width === next.rect.width &&
			previous.rect.height === next.rect.height
		)
			return;
		current.current = next;
		setTarget(next);
	};
	const finish = useCallback(
		(pick: Target | null) => {
			if (completed.current) return;
			if (
				pick?.kind === "area" &&
				(pick.rect.width < MIN_AREA_SIZE || pick.rect.height < MIN_AREA_SIZE)
			)
				return;
			completed.current = true;
			void window.electronAPI.completeCapturePick(
				pick ? toCapturePick(pick, displayId, origin.current) : null,
			);
		},
		[displayId],
	);
	useEffect(() => {
		let disposed = false;
		void window.electronAPI
			.getCapturePickerContext(displayId)
			.then((context) => {
				if (disposed) return;
				if (context.displayBounds) origin.current = context.displayBounds;
				windows.current = context.windows
					.map((entry) => ({
						window: entry,
						rect: normalizeAreaRect(
							{
								...entry,
								x: entry.x - origin.current.x,
								y: entry.y - origin.current.y,
							},
							screenRect(),
						),
					}))
					.filter((entry) => entry.rect.width > 0 && entry.rect.height > 0);
				const next = context.cursor
					? targetAt(
							context.cursor.x - origin.current.x,
							context.cursor.y - origin.current.y,
						)
					: null;
				current.current = next;
				editingArea.current = false;
				setTarget(next);
				afterNextPaint(() => {
					if (!disposed) window.electronAPI.capturePickerReady();
				});
			})
			.catch(() => {
				if (!disposed) finish(null);
			});
		return () => {
			disposed = true;
		};
	}, [displayId, targetAt, finish]);
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				finish(null);
			}
			// Enter on the toolbar's button presses that button; it doesn't confirm the pick.
			if (event.key === "Enter" && !toolbar.current?.contains(event.target as Node)) {
				event.preventDefault();
				if (current.current) finish(current.current);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [finish]);
	const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const start = press.current;
		if (start?.rect) {
			const dx = event.clientX - start.x;
			const dy = event.clientY - start.y;
			update({
				kind: "area",
				rect: start.handle
					? resizeAreaRect(start.rect, start.handle, dx, dy, screenRect())
					: moveAreaRect(start.rect, dx, dy, screenRect()),
			});
		} else if (
			start &&
			(start.drawing || Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 4)
		) {
			start.drawing = true;
			editingArea.current = true;
			update({
				kind: "area",
				rect: normalizeAreaRect(
					{
						x: start.x,
						y: start.y,
						width: event.clientX - start.x,
						height: event.clientY - start.y,
					},
					screenRect(),
				),
			});
		} else if (!start && !editingArea.current) update(targetAt(event.clientX, event.clientY));
	};
	const label = targetLabel(target, t);
	let hint = t("capturePicker.hintClickOrDrag");
	if (target?.kind === "area" && editingArea.current) {
		hint =
			target.rect.width < MIN_AREA_SIZE || target.rect.height < MIN_AREA_SIZE
				? t("capturePicker.hintAreaTooSmall")
				: t("capturePicker.hintMoveArea");
	}
	const toolbarAtTop = target?.kind === "area" && toolbarCovers(target.rect, toolbar.current);
	return (
		// A full-screen pointer surface (a "click screen"); Enter and Escape are handled on the window.
		<div
			role="presentation"
			className="fixed inset-0 select-none overflow-hidden"
			style={{ cursor: "crosshair", background: target ? "transparent" : "rgba(0,0,0,0.38)" }}
			onPointerMove={onMove}
			onPointerDown={(event) => {
				// A press on the toolbar's button neither picks nor starts a drag.
				if (event.button !== 0 || toolbar.current?.contains(event.target as Node)) return;
				const area =
					editingArea.current && current.current?.kind === "area"
						? current.current.rect
						: null;
				const handle = (event.target as HTMLElement).closest<HTMLElement>(
					"[data-area-handle]",
				)?.dataset.areaHandle as AreaHandle | undefined;
				press.current = {
					x: event.clientX,
					y: event.clientY,
					drawing: false,
					...(area && (handle || rectContains(area, event.clientX, event.clientY))
						? { rect: area, handle }
						: {}),
				};
				event.currentTarget.setPointerCapture(event.pointerId);
			}}
			onPointerUp={(event) => {
				if (event.button !== 0 || !press.current) return;
				const start = press.current;
				press.current = null;
				if (event.currentTarget.hasPointerCapture(event.pointerId))
					event.currentTarget.releasePointerCapture(event.pointerId);
				if (start.drawing || start.rect) return;
				if (editingArea.current) {
					editingArea.current = false;
				}
				finish(targetAt(event.clientX, event.clientY));
			}}
			onPointerCancel={() => {
				press.current = null;
			}}
			onContextMenu={(event) => {
				event.preventDefault();
				finish(null);
			}}
		>
			{target && (
				<div
					className={
						target.kind === "area" && editingArea.current
							? "absolute cursor-move"
							: "pointer-events-none absolute"
					}
					style={{
						left: target.rect.x,
						top: target.rect.y,
						width: target.rect.width,
						height: target.rect.height,
						background: "color-mix(in oklab, var(--accent) 16%, transparent)",
						boxShadow: "0 0 0 100vmax rgba(0,0,0,0.38)",
						outline: "2px solid var(--accent)",
						outlineOffset: -2,
						// The hover highlight glides from window to window; a drawn or edited
						// area follows the pointer exactly. Reduced motion is clamped in index.css.
						transition:
							target.kind === "area"
								? undefined
								: "left 140ms ease-out, top 140ms ease-out, width 140ms ease-out, height 140ms ease-out",
					}}
				>
					{/* The size chip sits flat on the dimmed screen (no float shadow, which would haze the
					    selection), and before the handles so they always paint above it. */}
					<div
						className="pointer-events-none absolute whitespace-nowrap rounded-full bg-accent px-2.5 py-1 text-xs font-medium tabular-nums text-accent-foreground"
						style={{ top: target.rect.y >= 34 ? -32 : 8, left: 8 }}
					>
						{label} · {Math.round(target.rect.width)} × {Math.round(target.rect.height)}
					</div>
					{target.kind === "area" &&
						AREA_HANDLES.map((handle) => {
							const left = handleOffset(handle, "w", "e");
							const top = handleOffset(handle, "n", "s");
							return (
								<div
									key={handle}
									data-area-handle={handle}
									className="absolute size-3 rounded-full border border-black/30 bg-white"
									style={{
										left,
										top,
										transform: "translate(-50%, -50%)",
										cursor: `${handle}-resize`,
									}}
								/>
							);
						})}
				</div>
			)}
			{/* One dark floating toolbar in both themes, like the system's capture UI: the hint,
			    and while an area is drawn, the way back to choosing another source. */}
			{/* It sits 96px above the bottom edge and moves to 96px below the top edge when a drawn
			    area would put its edge or handles under it. */}
			<div
				className={`pointer-events-none absolute inset-x-0 flex justify-center px-4 ${
					toolbarAtTop ? "top-24" : "bottom-24"
				}`}
			>
				<div
					ref={toolbar}
					className={`dark flex h-11 max-w-full items-center gap-3 rounded-full bg-overlay text-sm text-foreground shadow-float ${
						target?.kind === "area" ? "pl-4 pr-1.5" : "px-4"
					}`}
				>
					<span className="truncate">{hint}</span>
					{target?.kind === "area" && (
						<div className="pointer-events-auto shrink-0">
							<Button
								variant="secondary"
								size="sm"
								onClick={() => {
									press.current = null;
									editingArea.current = false;
									current.current = null;
									setTarget(null);
								}}
							>
								{t("capturePicker.chooseAnotherSource")}
							</Button>
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
export default CapturePicker;

/** Matches the toolbar's `top-24` / `bottom-24` and `h-11`, plus room for the area's handles. */
const TOOLBAR_INSET = 96;
const TOOLBAR_HEIGHT = 44;
const TOOLBAR_CLEARANCE = 12;
/** The size chip above an area's top edge (32px up) must not land under the toolbar either. */
const AREA_CHIP_SPACE = 40;

/**
 * True when the toolbar belongs at the top: the area meets its bottom band, and the top band is
 * free. An area that fills both bands keeps the toolbar at the bottom, inside the area.
 */
function toolbarCovers(rect: AreaRect, element: HTMLElement | null) {
	const bar = element?.getBoundingClientRect();
	if (
		bar &&
		(rect.x > bar.right + TOOLBAR_CLEARANCE ||
			rect.x + rect.width < bar.left - TOOLBAR_CLEARANCE)
	)
		return false;
	const bottomBand = window.innerHeight - TOOLBAR_INSET;
	const meetsBottom =
		rect.y - AREA_CHIP_SPACE < bottomBand + TOOLBAR_CLEARANCE &&
		rect.y + rect.height > bottomBand - TOOLBAR_HEIGHT - TOOLBAR_CLEARANCE;
	const meetsTop =
		rect.y - AREA_CHIP_SPACE < TOOLBAR_INSET + TOOLBAR_HEIGHT + TOOLBAR_CLEARANCE &&
		rect.y + rect.height > TOOLBAR_INSET - TOOLBAR_CLEARANCE;
	return meetsBottom && !meetsTop;
}
