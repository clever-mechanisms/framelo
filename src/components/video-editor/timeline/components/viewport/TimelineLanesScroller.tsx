import { type ReactNode, type RefObject, useState, type WheelEvent } from "react";

/**
 * Track header buttons (+, ?) take focus on their own when clicked. The playhead cap is a
 * button too, but it prevents mousedown focus, so it still relies on the container.
 */
const TRACK_HEADER_CONTROL_SELECTOR = "[data-timeline-track-header] button";

interface TimelineLanesScrollerProps {
	containerRef: RefObject<HTMLDivElement | null>;
	/** True while the lanes hold focus, for the keyboard shortcuts. */
	focusedRef: RefObject<boolean>;
	/** A click on the lanes around the blocks. */
	onBackgroundClick: () => void;
	onWheel: (event: WheelEvent<HTMLDivElement>) => void;
	children: ReactNode;
}

/**
 * The vertically scrolling lanes. They take keyboard focus (Tab from the toolbar). Their
 * focus ring is a sibling overlay: on the scroller itself the lanes would paint over it.
 */
export function TimelineLanesScroller({
	containerRef,
	focusedRef,
	onBackgroundClick,
	onWheel,
	children,
}: TimelineLanesScrollerProps) {
	// The ring shows only while the lanes hold keyboard focus. A click into them clears it,
	// although the browser keeps :focus-visible on an element that was already focused.
	const [showLanesFocusRing, setShowLanesFocusRing] = useState(false);
	return (
		<div className="relative flex min-h-0 flex-1 flex-col">
			<div
				ref={containerRef}
				data-testid="timeline-scroll"
				// Inline: the global :focus-visible outline beats a class, and the panel
				// clips it to a stray line above the lanes. The overlay below rings them.
				style={{ outline: "none" }}
				// The scrollbar's room is reserved, so the time scale keeps its width when added
				// layers start to scroll. The end padding stays: the clip's end grip overhangs into it.
				className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-transparent px-3 [scrollbar-gutter:stable]"
				tabIndex={0}
				onFocus={(event) => {
					focusedRef.current = true;
					if (event.target === event.currentTarget) {
						setShowLanesFocusRing(event.currentTarget.matches(":focus-visible"));
					}
				}}
				onBlur={(event) => {
					focusedRef.current = false;
					if (event.target === event.currentTarget) setShowLanesFocusRing(false);
				}}
				onPointerDownCapture={(event) => {
					// A track header button takes focus itself. Focusing the container
					// first would make react-aria treat the control's focus as keyboard focus
					// and leave a focus ring after a mouse click.
					const target = event.target as Element | null;
					if (!target?.closest?.(TRACK_HEADER_CONTROL_SELECTOR)) {
						containerRef.current?.focus({ preventScroll: true });
					}
					setShowLanesFocusRing(false);
					focusedRef.current = true;
				}}
				onClick={(event) => {
					// A click on a block selects it; only the lanes around blocks clear.
					if ((event.target as Element).closest("[data-timeline-block]")) return;
					onBackgroundClick();
				}}
				onWheel={onWheel}
			>
				{children}
			</div>
			<div
				aria-hidden="true"
				className={`pointer-events-none absolute inset-0 z-[55] rounded-lg ring-2 ring-inset ring-focus ${showLanesFocusRing ? "opacity-100" : "opacity-0"}`}
			/>
		</div>
	);
}
