// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/TranscriptPage.tsx
// (word selection, per-word delete/cut actions and keys), restyled as a Captions tab group.
import {
	type KeyboardEvent,
	type MouseEvent,
	memo,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { Scissors, Trash } from "@/components/ui/icons";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import type { CaptionCue } from "@/lib/scene/model/captions";
import {
	type ClipRegion,
	getClipSourceEndMs,
	getClipSourceStartMs,
	mapTimelineTimeToSourceTime,
} from "@/lib/scene/model/clips";
import { cn } from "@/lib/utils";
import { HINT_CLASS, InspectorGroup } from "../controls/primitives";
import {
	type FlatWord,
	findActiveWordIndex,
	flattenTranscriptWords,
	selectWordRange,
	stepWordSelection,
	type TranscriptDeleteMode,
	transcriptKeyAction,
} from "../edits/transcriptEdits";
import { editorPlayheadStore } from "../videoPlayback/playheadStore";

export type TranscriptSectionProps = {
	autoCaptions: CaptionCue[];
	clipRegions: ClipRegion[];
	/** Returns true when the words were removed (the selection is then cleared). */
	onDeleteWords?: (words: FlatWord[], mode: TranscriptDeleteMode) => boolean;
	onSeekWord?: (word: FlatWord) => void;
};

const NO_SELECTION: ReadonlySet<number> = new Set();

/** The word under the playhead; re-renders its caller only when that word changes. */
function useActiveWordIndex(words: FlatWord[], clipRegions: ClipRegion[]) {
	const getSnapshot = useCallback(
		() =>
			findActiveWordIndex(
				words,
				mapTimelineTimeToSourceTime(editorPlayheadStore.getTime() * 1000, clipRegions),
			),
		[words, clipRegions],
	);
	return useSyncExternalStore(editorPlayheadStore.subscribe, getSnapshot, getSnapshot);
}

function isWordInEdit(word: FlatWord, clipRegions: ClipRegion[]) {
	return clipRegions.some(
		(clip) =>
			word.startMs < getClipSourceEndMs(clip) && word.endMs > getClipSourceStartMs(clip),
	);
}

/** Selected words take the accent, the playing word a soft accent; others tint on hover. */
function wordStateClass(isSelected: boolean, isActive: boolean): string {
	if (isSelected) return "bg-accent text-accent-foreground";
	if (isActive) return "bg-accent-soft text-foreground";
	return "hover:bg-default";
}

/** Shift-click extends from the anchor, Cmd/Ctrl-click toggles one word, a plain click selects it. */
function clickSelectionMode(event: MouseEvent): "single" | "range" | "toggle" {
	if (event.shiftKey) return "range";
	if (event.metaKey || event.ctrlKey) return "toggle";
	return "single";
}

const TranscriptWordList = memo(function TranscriptWordList({
	words,
	inEdit,
	selected,
	activeIndex,
	cutLabel,
}: {
	words: FlatWord[];
	inEdit: boolean[];
	selected: ReadonlySet<number>;
	activeIndex: number;
	cutLabel: string;
}) {
	return (
		<>
			{words.map((word, index) => {
				const isSelected = selected.has(index);
				return (
					<span
						key={`${word.cueId}:${word.wordIndex}`}
						role="option"
						aria-selected={isSelected}
						data-word-index={index}
						title={inEdit[index] ? undefined : cutLabel}
						className={cn(
							"cursor-pointer rounded-sm px-0.5 py-px transition-colors duration-100",
							wordStateClass(isSelected, index === activeIndex),
							!inEdit[index] && !isSelected && "text-muted line-through",
						)}
					>
						{word.text}
					</span>
				);
			})}
		</>
	);
});

/** Edit by transcript: select words, remove them from the captions or cut them out of the video. */
export function TranscriptSection({
	autoCaptions,
	clipRegions,
	onDeleteWords,
	onSeekWord,
}: TranscriptSectionProps) {
	const t = useScopedT("editor");
	const { locale } = useI18n();
	const words = useMemo(() => flattenTranscriptWords(autoCaptions), [autoCaptions]);
	const inEdit = useMemo(
		() => words.map((word) => isWordInEdit(word, clipRegions)),
		[words, clipRegions],
	);
	const [selection, setSelection] = useState<{ indices: ReadonlySet<number>; anchor: number }>({
		indices: NO_SELECTION,
		anchor: -1,
	});
	const activeIndex = useActiveWordIndex(words, clipRegions);
	const listRef = useRef<HTMLDivElement>(null);

	// Indices point into the flattened list; any caption change invalidates them.
	useEffect(() => {
		void words;
		setSelection({ indices: NO_SELECTION, anchor: -1 });
	}, [words]);

	// Keep the playing word in view inside the list without scrolling the inspector.
	useEffect(() => {
		const list = listRef.current;
		if (!list || activeIndex < 0) return;
		const element = list.querySelector<HTMLElement>(`[data-word-index="${activeIndex}"]`);
		if (!element) return;
		const top = element.offsetTop;
		if (
			top < list.scrollTop ||
			top + element.offsetHeight > list.scrollTop + list.clientHeight
		) {
			list.scrollTop = Math.max(0, top - list.clientHeight / 3);
		}
	}, [activeIndex]);

	const selectIndex = useCallback((index: number, mode: "single" | "range" | "toggle") => {
		setSelection((current) => {
			if (mode === "range" && current.anchor >= 0) {
				return {
					indices: new Set(selectWordRange(current.anchor, index)),
					anchor: current.anchor,
				};
			}
			if (mode === "toggle") {
				const next = new Set(current.indices);
				if (next.has(index)) next.delete(index);
				else next.add(index);
				return { indices: next, anchor: index };
			}
			return { indices: new Set([index]), anchor: index };
		});
	}, []);

	const removeSelection = useCallback(
		(mode: TranscriptDeleteMode) => {
			const chosen = [...selection.indices]
				.sort((left, right) => left - right)
				.map((index) => words[index])
				.filter(Boolean);
			if (chosen.length === 0) return;
			if (onDeleteWords?.(chosen, mode)) {
				setSelection({ indices: NO_SELECTION, anchor: -1 });
				listRef.current?.focus({ preventScroll: true });
			}
		},
		[onDeleteWords, selection.indices, words],
	);

	const handleClick = useCallback(
		(event: MouseEvent<HTMLDivElement>) => {
			const target = (event.target as HTMLElement).closest<HTMLElement>("[data-word-index]");
			if (!target) return;
			const index = Number(target.dataset.wordIndex);
			const word = words[index];
			if (!word) return;
			selectIndex(index, clickSelectionMode(event));
			onSeekWord?.(word);
		},
		[onSeekWord, selectIndex, words],
	);

	const handleKeyDown = useCallback(
		(event: KeyboardEvent<HTMLDivElement>) => {
			if (event.key === "Escape" && selection.indices.size > 0) {
				event.preventDefault();
				setSelection({ indices: NO_SELECTION, anchor: -1 });
				return;
			}
			const action = transcriptKeyAction(event, selection.indices.size);
			if (!action) return;
			event.preventDefault();
			event.stopPropagation();
			if (action === "delete" || action === "cut") {
				removeSelection(action === "cut" ? "video" : "captions");
				return;
			}
			const index = stepWordSelection(selection.indices, action, words.length);
			selectIndex(index, "single");
			const word = words[index];
			if (word) onSeekWord?.(word);
		},
		[onSeekWord, removeSelection, selectIndex, selection, words],
	);

	if (words.length === 0) return null;

	const selectedWords = [...selection.indices].map((index) => words[index]).filter(Boolean);
	const selectedSeconds = (
		selectedWords.reduce((total, word) => total + (word.endMs - word.startMs), 0) / 1000
	).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
	let selectionText: string;
	if (selectedWords.length === 0) {
		selectionText = t("transcript.selectionNone", "No words selected");
	} else if (selectedWords.length === 1) {
		selectionText = t("transcript.selectionOne", "1 word · {{seconds}} s", {
			seconds: selectedSeconds,
		});
	} else {
		selectionText = t("transcript.selectionMany", "{{count}} words · {{seconds}} s", {
			count: selectedWords.length,
			seconds: selectedSeconds,
		});
	}
	const nothingSelected = selectedWords.length === 0;

	return (
		<InspectorGroup title={t("transcript.title", "Edit by transcript")}>
			<p className={HINT_CLASS}>
				{t(
					"transcript.description",
					"Click a word to jump to it. Shift-click selects a range, Cmd- or Ctrl-click adds words.",
				)}
			</p>
			<div
				ref={listRef}
				role="listbox"
				aria-multiselectable="true"
				aria-label={t("transcript.listLabel", "Transcript words")}
				tabIndex={0}
				onClick={handleClick}
				onKeyDown={handleKeyDown}
				data-transcript-editor
				// The inset card recipe (InspectorEmptyState, PreferenceGroup): hairline, surface in
				// light, surface-secondary in dark; the ring sits inside because the list scrolls.
				className="relative flex max-h-72 flex-wrap content-start gap-x-0.5 gap-y-1 overflow-y-auto rounded-xl border border-separator bg-surface p-2.5 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-focus dark:bg-surface-secondary"
			>
				<TranscriptWordList
					words={words}
					inEdit={inEdit}
					selected={selection.indices}
					activeIndex={activeIndex}
					cutLabel={t("transcript.wordCut", "Already cut from the video")}
				/>
			</div>
			<output className={cn(HINT_CLASS, "block tabular-nums")}>{selectionText}</output>
			{/* Stacked like Generate/Clear above: the labels do not fit half a narrow panel. */}
			<div className="flex flex-col gap-2">
				<Button
					type="button"
					variant="secondary"
					size="sm"
					disabled={nothingSelected}
					onClick={() => removeSelection("captions")}
					className="w-full min-w-0"
				>
					<Trash className="size-4 shrink-0" />
					<span className="truncate">
						{t("transcript.removeFromCaptions", "Remove from captions")}
					</span>
				</Button>
				<Button
					type="button"
					size="sm"
					disabled={nothingSelected}
					onClick={() => removeSelection("video")}
					className="w-full min-w-0"
				>
					<Scissors className="size-4 shrink-0" />
					<span className="truncate">
						{t("transcript.cutFromVideo", "Cut from video")}
					</span>
				</Button>
			</div>
			<p className={HINT_CLASS}>
				{t(
					"transcript.shortcutsHint",
					"Backspace removes the selection from the captions; Shift+Backspace cuts it from the video.",
				)}
			</p>
		</InspectorGroup>
	);
}
