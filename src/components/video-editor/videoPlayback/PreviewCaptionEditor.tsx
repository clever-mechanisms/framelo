import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSquircleSvgPath } from "@/lib/geometry/squircle";
import {
	type CaptionEditTarget,
	normalizeCaptionEditText,
} from "@/lib/scene/captions/captionEditing";
import { getCaptionScaledRadius } from "@/lib/scene/captions/captionStyle";
import { getCaptionTextMetrics, layoutCaptionAt } from "@/lib/scene/compositor/captionLayer";
import {
	type AutoCaptionSettings,
	type CaptionCue,
	hasVisibleCaptions,
} from "@/lib/scene/model/captions";
import { type CaptionEditSession, PreviewCaption } from "./PreviewLayers";

// The active auto caption on the preview, edited in place.

let captionMeasureContext: CanvasRenderingContext2D | null | undefined;
/** Caption text measurement is font-only; one shared context avoids a canvas per render. */
function getCaptionMeasureContext(): CanvasRenderingContext2D | null {
	if (captionMeasureContext === undefined) {
		captionMeasureContext =
			typeof document === "undefined"
				? null
				: document.createElement("canvas").getContext("2d");
	}
	return captionMeasureContext;
}

/** The caption edit in progress; starting one pauses playback. */
export function useCaptionEditSession(
	onEditAutoCaption: ((target: CaptionEditTarget, text: string) => void) | undefined,
	pausePlayback: () => void,
) {
	const sessionRef = useRef<CaptionEditSession | null>(null);
	const [session, setSession] = useState<CaptionEditSession | null>(null);

	const begin = useCallback(
		(target: CaptionEditTarget) => {
			if (!onEditAutoCaption) {
				return;
			}

			pausePlayback();
			const nextSession = { target, draft: target.text };
			sessionRef.current = nextSession;
			setSession(nextSession);
		},
		[onEditAutoCaption, pausePlayback],
	);

	const commit = useCallback(() => {
		const current = sessionRef.current;
		if (!current || !onEditAutoCaption) {
			sessionRef.current = null;
			setSession(null);
			return;
		}

		const normalizedDraft = normalizeCaptionEditText(current.draft);
		sessionRef.current = null;
		if (!normalizedDraft) {
			setSession(null);
			return;
		}

		if (normalizedDraft !== normalizeCaptionEditText(current.target.text)) {
			onEditAutoCaption(current.target, current.draft);
		}
		setSession(null);
	}, [onEditAutoCaption]);

	const updateDraft = useCallback((draft: string) => {
		setSession((current) => {
			const nextSession = current ? { ...current, draft } : current;
			sessionRef.current = nextSession;
			return nextSession;
		});
	}, []);

	const cancel = useCallback(() => {
		sessionRef.current = null;
		setSession(null);
	}, []);

	return { session, begin, commit, updateDraft, cancel };
}

/** Edit box size, measured from the draft text. */
function useCaptionEditTextMetrics(
	settings: AutoCaptionSettings | undefined,
	session: CaptionEditSession | null,
	overlayRef: RefObject<HTMLDivElement | null>,
) {
	return useMemo(() => {
		if (!session || !settings || typeof document === "undefined") {
			return null;
		}

		const { fontSize, maxTextWidthPx, font } = getCaptionTextMetrics(
			settings,
			overlayRef.current?.clientWidth || 960,
		);
		const measurementContext = getCaptionMeasureContext();
		if (!measurementContext) {
			return null;
		}

		measurementContext.font = font;
		const measuredWidth = Math.max(
			...session.draft
				.split(/\r?\n/)
				.map((line) => measurementContext.measureText(line || " ").width),
		);

		return {
			fontSize,
			maxTextWidthPx,
			widthPx: Math.ceil(Math.min(maxTextWidthPx, Math.max(fontSize * 2, measuredWidth + 2))),
		};
	}, [settings, session, overlayRef]);
}

/** Focuses a new edit box at its end, and grows it with the draft. */
function useCaptionEditInput(
	inputRef: RefObject<HTMLTextAreaElement | null>,
	targetId: string | null,
	sizeKey: string,
) {
	useEffect(() => {
		if (!targetId) {
			return;
		}

		const frame = requestAnimationFrame(() => {
			const input = inputRef.current;
			if (!input) {
				return;
			}

			input.focus();
			const cursorPosition = input.value.length;
			input.setSelectionRange(cursorPosition, cursorPosition);
		});

		return () => cancelAnimationFrame(frame);
	}, [inputRef, targetId]);

	useEffect(() => {
		if (!sizeKey) {
			return;
		}

		const frame = requestAnimationFrame(() => {
			const input = inputRef.current;
			if (!input) {
				return;
			}

			input.style.height = "auto";
			input.style.height = `${input.scrollHeight}px`;
		});

		return () => cancelAnimationFrame(frame);
	}, [inputRef, sizeKey]);
}

/** Clips the caption box to a squircle once it is laid out. */
function clipCaptionBox(
	captionBox: HTMLElement,
	settings: AutoCaptionSettings,
	overlayRef: RefObject<HTMLDivElement | null>,
) {
	const width = captionBox.offsetWidth;
	const height = captionBox.offsetHeight;
	if (width <= 0 || height <= 0) {
		return;
	}

	const { fontSize } = getCaptionTextMetrics(settings, overlayRef.current?.clientWidth || 960);

	const squirclePath = getSquircleSvgPath({
		x: 0,
		y: 0,
		width,
		height,
		radius: getCaptionScaledRadius(settings.boxRadius, fontSize),
	});
	captionBox.style.clipPath = `path('${squirclePath}')`;
	captionBox.style.setProperty("-webkit-clip-path", `path('${squirclePath}')`);
}

export function PreviewCaptionEditor({
	hidden,
	overlayRef,
	overlayWidth,
	captions,
	settings,
	sourceTime,
	editable,
	session,
	onBeginEdit,
	onCommitEdit,
	onCancelEdit,
	onDraftChange,
}: {
	hidden: boolean;
	overlayRef: RefObject<HTMLDivElement | null>;
	/** Width of the preview overlay as it was last laid out. */
	overlayWidth: number | undefined;
	captions: CaptionCue[];
	settings: AutoCaptionSettings | undefined;
	/** Source time in seconds. */
	sourceTime: number;
	/** Caption edits are handled (the parent passed an edit callback). */
	editable: boolean;
	session: CaptionEditSession | null;
	onBeginEdit: (target: CaptionEditTarget) => void;
	onCommitEdit: () => void;
	onCancelEdit: () => void;
	onDraftChange: (draft: string) => void;
}) {
	const boxRef = useRef<HTMLElement | null>(null);
	const inputRef = useRef<HTMLTextAreaElement | null>(null);
	// Laid out at the overlay width as it was last laid out.
	const layout = useMemo(() => {
		if (
			!settings ||
			!hasVisibleCaptions(settings, captions) ||
			typeof document === "undefined"
		) {
			return null;
		}

		const measurementContext = getCaptionMeasureContext();
		if (!measurementContext) {
			return null;
		}

		return layoutCaptionAt(
			captions,
			settings,
			Math.round(sourceTime * 1000),
			getCaptionTextMetrics(settings, overlayRef.current?.clientWidth || 960),
			measurementContext,
		);
	}, [settings, captions, sourceTime, overlayRef]);
	const editMetrics = useCaptionEditTextMetrics(settings, session, overlayRef);
	const sizeKey = session ? `${editMetrics?.widthPx ?? 0}:${session.draft}` : "";
	useCaptionEditInput(inputRef, session?.target.id ?? null, sizeKey);

	const activeTargetId = !hidden && settings?.enabled ? (layout?.editTarget.id ?? null) : null;
	useEffect(() => {
		if (session && activeTargetId !== session.target.id) {
			onCancelEdit();
		}
	}, [session, activeTargetId, onCancelEdit]);

	const isEditing = session !== null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: editing and editability swap the caption box element (see PreviewCaption), which needs its own clip.
	useEffect(() => {
		const captionBox = boxRef.current;
		if (!captionBox || !layout || !settings) {
			if (captionBox) {
				captionBox.style.clipPath = "";
				captionBox.style.removeProperty("-webkit-clip-path");
			}
			return;
		}

		const frame = requestAnimationFrame(() => clipCaptionBox(captionBox, settings, overlayRef));
		return () => cancelAnimationFrame(frame);
	}, [layout, settings, isEditing, editable, overlayRef]);

	const editTarget = layout?.editTarget;
	const beginEdit = useCallback(() => {
		if (editTarget) onBeginEdit(editTarget);
	}, [editTarget, onBeginEdit]);

	return (
		<PreviewCaption
			hidden={hidden}
			layout={layout}
			settings={settings}
			overlayWidth={overlayWidth}
			editable={editable}
			editSession={session}
			editMetrics={editMetrics}
			boxRef={boxRef}
			inputRef={inputRef}
			onBeginEdit={beginEdit}
			onCommitEdit={onCommitEdit}
			onCancelEdit={onCancelEdit}
			onDraftChange={onDraftChange}
		/>
	);
}
