import { Label } from "@heroui/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, TextArea } from "@/components/ui/input";
import { useScopedT } from "@/contexts/I18nContext";
import type { CaptionCue } from "@/lib/scene/model/captions";
import { clamp } from "@/lib/valueNormalization";
import { formatTimeLabel } from "../timeline/core/time";
import type { CaptionRetimeSpan } from "./captionOps";

interface CaptionListPanelProps {
	cues: CaptionCue[];
	selectedCaptionId: string | null;
	currentTimeMs: number;
	onBeginCaptionEdit: (id: string) => void;
	onCaptionTextEdit: (id: string, text: string) => void;
	onCaptionRetime: (id: string, span: CaptionRetimeSpan) => void;
	onCaptionSplit: (id: string, atMs: number) => void;
	onCaptionMerge: (idA: string, idB: string) => void;
}

/**
 * The inspector's one time format (RULES.md "Type"): m:ss.s, the same as the header's range.
 * Typed values may still carry milliseconds ("0:01.989") or hours ("1:02:03.4").
 */
function formatTimecode(ms: number): string {
	return formatTimeLabel(ms, 500);
}

function parseTimecode(value: string): number | null {
	const match = /^(?:(?:(\d+):)?(\d+):)?(\d{1,2})(?:\.(\d{1,3}))?$/.exec(value.trim());
	if (!match) {
		return null;
	}
	const hours = match[1] ? Number.parseInt(match[1], 10) : 0;
	const minutes = match[2] ? Number.parseInt(match[2], 10) : 0;
	const seconds = Number.parseInt(match[3], 10);
	const millis = match[4] ? Number.parseInt(match[4].padEnd(3, "0"), 10) : 0;
	return ((hours * 60 + minutes) * 60 + seconds) * 1_000 + millis;
}

/** Start and end fields match the 32px buttons and selects around them. */
const TIME_INPUT_CLASS = "h-8 min-h-8 w-full px-3 py-1 tabular-nums";
/** 32px (min-h-8) with one line; a long label wraps to a second line (same recipe as ZoomTab). */
const CAPTION_ACTION_CLASS = "h-auto min-h-8 w-full min-w-0 whitespace-normal px-3 py-1";
const CAPTION_ACTION_LABEL_CLASS = "min-w-0 text-balance text-center leading-5";

/** A cue's Start or End timecode; Enter commits it like leaving the field does. */
function CueTimeField({
	id,
	label,
	value,
	onChange,
	onCommit,
}: {
	id: string;
	label: string;
	value: string;
	onChange: (value: string) => void;
	onCommit: () => void;
}) {
	return (
		<div className="flex min-w-0 flex-col gap-2">
			<Label htmlFor={id} className="text-xs font-medium">
				{label}
			</Label>
			<Input
				id={id}
				variant="secondary"
				value={value}
				onChange={(event) => onChange(event.target.value)}
				onBlur={onCommit}
				onKeyDown={(event) => {
					if (event.key === "Enter") {
						event.currentTarget.blur();
					}
				}}
				className={TIME_INPUT_CLASS}
			/>
		</div>
	);
}

interface CaptionEditorProps {
	cue: CaptionCue;
	canMerge: boolean;
	currentTimeMs: number;
	onBeginEdit: (id: string) => void;
	onTextEdit: (id: string, text: string) => void;
	onRetime: (id: string, span: CaptionRetimeSpan) => void;
	onSplit: (id: string, atMs: number) => void;
	onMerge: (id: string) => void;
}

function CaptionEditor({
	cue,
	canMerge,
	currentTimeMs,
	onBeginEdit,
	onTextEdit,
	onRetime,
	onSplit,
	onMerge,
}: CaptionEditorProps) {
	const t = useScopedT("settings");
	const [draftText, setDraftText] = useState(cue.text);
	const [startValue, setStartValue] = useState(formatTimecode(cue.startMs));
	const [endValue, setEndValue] = useState(formatTimecode(cue.endMs));
	// Escape resets the draft and blurs, but `setDraftText` is batched so the blur-driven
	// `commitText` would still see the stale (edited) draft and save it. This flag lets the
	// cancel path tell the next blur to discard instead of commit.
	const cancelNextCommitRef = useRef(false);
	const fieldId = useId();

	useEffect(() => {
		setDraftText(cue.text);
		setStartValue(formatTimecode(cue.startMs));
		setEndValue(formatTimecode(cue.endMs));
	}, [cue.text, cue.startMs, cue.endMs]);

	const commitText = useCallback(() => {
		if (cancelNextCommitRef.current) {
			cancelNextCommitRef.current = false;
			setDraftText(cue.text);
			return;
		}
		const normalized = draftText.trim();
		if (normalized && normalized !== cue.text) {
			onTextEdit(cue.id, normalized);
		} else {
			setDraftText(cue.text);
		}
	}, [cue.id, cue.text, draftText, onTextEdit]);

	const commitTiming = useCallback(() => {
		// The fields show tenths: an untouched field keeps the cue's exact time instead of
		// snapping it to the shown value.
		const parsedStart =
			startValue === formatTimecode(cue.startMs) ? cue.startMs : parseTimecode(startValue);
		const parsedEnd =
			endValue === formatTimecode(cue.endMs) ? cue.endMs : parseTimecode(endValue);
		if (parsedStart === null || parsedEnd === null || parsedEnd <= parsedStart) {
			setStartValue(formatTimecode(cue.startMs));
			setEndValue(formatTimecode(cue.endMs));
			return;
		}
		if (parsedStart !== cue.startMs || parsedEnd !== cue.endMs) {
			onRetime(cue.id, { startMs: parsedStart, endMs: parsedEnd });
		} else {
			// A typed "0:00.489" that matches the cue shows in the panel's format again.
			setStartValue(formatTimecode(cue.startMs));
			setEndValue(formatTimecode(cue.endMs));
		}
	}, [cue.endMs, cue.id, cue.startMs, endValue, onRetime, startValue]);

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${fieldId}-text`} className="text-xs font-medium">
					{t("captions.editor.text", "Text")}
				</Label>
				<TextArea
					id={`${fieldId}-text`}
					variant="secondary"
					data-caption-text-editor
					value={draftText}
					rows={3}
					// Freshly-added captions start empty — focus the field so the
					// user can type immediately after dropping one on the timeline.
					autoFocus={cue.text === ""}
					onFocus={() => onBeginEdit(cue.id)}
					onChange={(event) => setDraftText(event.target.value)}
					onBlur={commitText}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.shiftKey) {
							event.preventDefault();
							event.currentTarget.blur();
						}
						if (event.key === "Escape") {
							cancelNextCommitRef.current = true;
							setDraftText(cue.text);
							event.currentTarget.blur();
						}
					}}
					className="min-h-18 w-full resize-none px-3 py-2"
				/>
			</div>

			<div className="grid grid-cols-2 gap-2">
				<CueTimeField
					id={`${fieldId}-start`}
					label={t("captions.editor.start", "Start")}
					value={startValue}
					onChange={setStartValue}
					onCommit={commitTiming}
				/>
				<CueTimeField
					id={`${fieldId}-end`}
					label={t("captions.editor.end", "End")}
					value={endValue}
					onChange={setEndValue}
					onCommit={commitTiming}
				/>
			</div>

			{/* On the Start/End grid. A long locale wraps the label instead of cutting off the
			    command, like the Zoom tab's actions; equal rows keep the pair the same height. */}
			<div className="grid auto-rows-fr grid-cols-2 gap-2">
				<Button
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => onSplit(cue.id, clamp(currentTimeMs, cue.startMs, cue.endMs))}
					className={CAPTION_ACTION_CLASS}
				>
					<span className={CAPTION_ACTION_LABEL_CLASS}>
						{t("captions.editor.splitAtPlayhead", "Split at playhead")}
					</span>
				</Button>
				<Button
					variant="secondary"
					size="sm"
					type="button"
					disabled={!canMerge}
					onClick={() => onMerge(cue.id)}
					className={CAPTION_ACTION_CLASS}
				>
					<span className={CAPTION_ACTION_LABEL_CLASS}>
						{t("captions.editor.mergeWithNext", "Merge with next")}
					</span>
				</Button>
			</div>
		</div>
	);
}

export default function CaptionListPanel({
	cues,
	selectedCaptionId,
	currentTimeMs,
	onBeginCaptionEdit,
	onCaptionTextEdit,
	onCaptionRetime,
	onCaptionSplit,
	onCaptionMerge,
}: CaptionListPanelProps) {
	const index = cues.findIndex((cue) => cue.id === selectedCaptionId);
	if (index < 0) {
		return null;
	}

	const cue = cues[index];
	const canMerge = index < cues.length - 1;

	return (
		<CaptionEditor
			key={cue.id}
			cue={cue}
			canMerge={canMerge}
			currentTimeMs={currentTimeMs}
			onBeginEdit={onBeginCaptionEdit}
			onTextEdit={onCaptionTextEdit}
			onRetime={onCaptionRetime}
			onSplit={onCaptionSplit}
			onMerge={(id) => {
				if (canMerge) {
					onCaptionMerge(id, cues[index + 1].id);
				}
			}}
		/>
	);
}
