import { type MouseEvent, type RefObject, useCallback, useEffect, useRef } from "react";
import { setHudOverlayIgnoreMouse } from "../hudOverlayMouseIgnore";

export function useLaunchHudInteractionState({
	openId,
	isHudDraggingRef,
	isWebcamPreviewDraggingRef,
	webcamPreviewDragStartRef,
}: {
	openId: string | null;
	isHudDraggingRef: RefObject<boolean>;
	isWebcamPreviewDraggingRef: RefObject<boolean>;
	webcamPreviewDragStartRef: RefObject<unknown>;
}) {
	const isMouseOverHudRef = useRef(false);
	const timeoutRef = useRef<NodeJS.Timeout | null>(null);

	useEffect(() => {
		if (openId === null) {
			// Proactively check if we should ignore mouse when popover closes
			setTimeout(() => {
				if (!isMouseOverHudRef.current) {
					setHudOverlayIgnoreMouse(true);
				}
			}, 150);
		} else {
			if (timeoutRef.current) clearTimeout(timeoutRef.current);
			setHudOverlayIgnoreMouse(false);
		}
	}, [openId]);

	/** The pointer left the HUD: once nothing holds it, let clicks pass through the overlay. */
	const releaseMouseWhenIdle = useCallback(() => {
		isMouseOverHudRef.current = false;
		if (timeoutRef.current) clearTimeout(timeoutRef.current);
		timeoutRef.current = setTimeout(() => {
			if (
				openId === null &&
				!isHudDraggingRef.current &&
				!isWebcamPreviewDraggingRef.current &&
				!webcamPreviewDragStartRef.current &&
				!isMouseOverHudRef.current
			) {
				setHudOverlayIgnoreMouse(true, { dedupe: true });
			}
		}, 0);
	}, [openId, isHudDraggingRef, isWebcamPreviewDraggingRef, webcamPreviewDragStartRef]);

	useEffect(() => {
		const handleMouseOver = (e: globalThis.MouseEvent) => {
			const target = e.target as HTMLElement | null;
			if (!target) return;
			const isInteractive = !!target.closest(".pointer-events-auto, [data-hud-interactive]");

			if (isInteractive) {
				isMouseOverHudRef.current = true;
				if (timeoutRef.current) clearTimeout(timeoutRef.current);
				setHudOverlayIgnoreMouse(false, { dedupe: true });
			} else if (openId === null) {
				releaseMouseWhenIdle();
			}
		};

		window.addEventListener("mouseover", handleMouseOver);
		return () => window.removeEventListener("mouseover", handleMouseOver);
	}, [openId, releaseMouseWhenIdle]);

	const beginInteractiveHudAction = useCallback(() => {
		isMouseOverHudRef.current = true;
		setHudOverlayIgnoreMouse(false);
	}, []);

	const handleHudMouseEnter = useCallback(() => {
		isMouseOverHudRef.current = true;
		if (timeoutRef.current) clearTimeout(timeoutRef.current);
		setHudOverlayIgnoreMouse(false, { dedupe: true });
	}, []);

	const handleHudMouseLeave = useCallback(
		(event: MouseEvent<HTMLDivElement>) => {
			const nextTarget = event.relatedTarget;
			if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
				return;
			}

			releaseMouseWhenIdle();
		},
		[releaseMouseWhenIdle],
	);

	return {
		handleHudMouseEnter,
		handleHudMouseLeave,
		beginInteractiveHudAction,
	};
}
