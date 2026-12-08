import { Checkbox, Dropdown, Button as HeroButton, Label, SearchField } from "@heroui/react";
import type { KeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	ArrowCounterClockwise,
	DotsThree,
	FilmStrip,
	FolderOpen,
	MagnifyingGlass,
	Trash,
	WarningCircleIcon,
	X,
} from "@/components/ui/icons";
import { EmptyState } from "@/components/video-editor/dashboard/EmptyState";
import { useScopedT } from "@/contexts/I18nContext";
import type { RecordingLibraryEntry } from "@/types/recordingLibrary";
import { RecordingLibraryRow } from "./RecordingLibraryRow";
import type { useRecordingLibrary } from "./useRecordingLibrary";

type Library = ReturnType<typeof useRecordingLibrary>;

/**
 * Empty-state placement in the panel's list: two spacers (1 : 2) put the block at a third of the
 * free height, and collapse in a short window instead of squeezing it.
 */
const PANEL_EMPTY_CLASS =
	"min-h-0 flex-1 justify-normal px-2 pb-0 before:flex-1 before:content-[''] after:flex-[2] after:content-['']";

/** Escape closes the panel; outside text fields ⌘Z undoes a removal and Delete trashes the selection. */
function handlePanelKeyDown(event: KeyboardEvent<HTMLElement>, library: Library) {
	if (event.key === "Escape") {
		event.preventDefault();
		library.setOpen(false);
	}
	// Only text entry keeps these keys: a selection checkbox with focus must not.
	const isInput =
		event.target instanceof HTMLInputElement &&
		event.target.type !== "checkbox" &&
		event.target.type !== "radio";
	if (
		!isInput &&
		(event.metaKey || event.ctrlKey) &&
		event.key.toLowerCase() === "z" &&
		!event.shiftKey
	) {
		event.preventDefault();
		event.stopPropagation();
		void library.undo();
	}
	if (
		!isInput &&
		(event.key === "Delete" || event.key === "Backspace") &&
		library.selected.size
	) {
		event.preventDefault();
		event.stopPropagation();
		void library.remove([...library.selected]);
	}
}

export function RecordingLibraryPanel({ library }: { library: Library }) {
	const tEditor = useScopedT("editor");
	const panelRef = useRef<HTMLElement>(null);
	const [query, setQuery] = useState("");
	// biome-ignore lint/correctness/useExhaustiveDependencies: restore focus when removal unmounts the focused recording.
	useEffect(() => {
		if (library.open) panelRef.current?.focus();
	}, [library.open, library.entries.length]);
	if (!library.open) return null;
	const searchLabel = tEditor("library.search", "Search recordings");
	const entries = library.entries.filter((entry) =>
		entry.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
	);
	const toggle = (path: string, selected: boolean) =>
		library.setSelected((previous) => {
			const next = new Set(previous);
			if (selected) next.add(path);
			else next.delete(path);
			return next;
		});
	return (
		<section
			ref={panelRef}
			tabIndex={-1}
			aria-label={tEditor("library.panelLabel", "Recordings library")}
			data-recording-library
			className="outline-none flex min-h-0 flex-1 flex-col"
			onKeyDown={(event) => handlePanelKeyDown(event, library)}
		>
			<LibraryHeader library={library} />
			<div className="px-5 pb-3">
				<SearchField aria-label={searchLabel} value={query} onChange={setQuery}>
					<SearchField.Group className="h-8 min-h-8">
						<SearchField.SearchIcon />
						<SearchField.Input placeholder={searchLabel} />
						<SearchField.ClearButton />
					</SearchField.Group>
				</SearchField>
			</div>
			{/* Select-all and the count only when there is something to select. */}
			{(entries.length > 0 || library.selected.size > 0) && (
				<LibrarySelectionBar library={library} entries={entries} />
			)}
			{/* The scrollbar's room is reserved (the end padding gives back its 10px), so rows keep
			    their width when the list starts to scroll. */}
			<div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden pb-3 pl-3 pr-0.5 [scrollbar-gutter:stable]">
				<LibraryListStatus
					library={library}
					searching={Boolean(query)}
					empty={!entries.length}
				/>
				{entries.map((entry) => (
					<RecordingLibraryRow
						key={entry.path}
						entry={entry}
						library={library}
						toggle={toggle}
					/>
				))}
			</div>
			<LibraryFooter library={library} />
		</section>
	);
}

/** The panel title, its actions menu (open folder, trash all) and the close button. */
function LibraryHeader({ library }: { library: Library }) {
	const tEditor = useScopedT("editor");
	const actionsLabel = tEditor("library.actions", "Recordings library actions");
	const openFolderLabel = tEditor("openRecordingsFolder", "Open recordings folder");
	const moveAllLabel = tEditor("library.moveAllToTrash", "Move all recordings to Trash");
	return (
		<header className="flex min-h-14 shrink-0 items-center gap-2 px-5 py-3">
			<h2 className="flex-1 text-md font-semibold">
				{tEditor("header.clips", "Recordings")}
			</h2>
			<Dropdown>
				<HeroButton isIconOnly variant="ghost" size="sm" aria-label={actionsLabel}>
					<DotsThree weight="bold" className="size-4" />
				</HeroButton>
				<Dropdown.Popover placement="bottom end">
					<Dropdown.Menu aria-label={actionsLabel}>
						<Dropdown.Item
							id="folder"
							textValue={openFolderLabel}
							onAction={() => void window.electronAPI.openRecordingsFolder()}
						>
							<FolderOpen weight="fill" className="size-4" />
							<Label>{openFolderLabel}</Label>
						</Dropdown.Item>
						<Dropdown.Item
							id="trash"
							textValue={moveAllLabel}
							variant="danger"
							isDisabled={
								!library.entries.length || library.busy || library.importing
							}
							onAction={() =>
								void library.remove(library.entries.map((entry) => entry.path))
							}
						>
							<Trash className="size-4" />
							<Label>{moveAllLabel}</Label>
						</Dropdown.Item>
					</Dropdown.Menu>
				</Dropdown.Popover>
			</Dropdown>
			<Button
				variant="ghost"
				size="icon-sm"
				aria-label={tEditor("library.close", "Close Recordings")}
				onClick={() => library.setOpen(false)}
			>
				<X />
			</Button>
		</header>
	);
}

/** Select-all over the listed recordings, the count, and trashing the selection. */
function LibrarySelectionBar({
	library,
	entries,
}: {
	library: Library;
	entries: RecordingLibraryEntry[];
}) {
	const tEditor = useScopedT("editor");
	const tCommon = useScopedT("common");
	const locked = library.busy || library.importing;
	const moveSelectedLabel = tEditor(
		"library.moveSelectedToTrash",
		"Move selected recordings to Trash",
	);
	const allSelected =
		entries.length > 0 && entries.every((entry) => library.selected.has(entry.path));
	const recordingsCountLabel =
		entries.length === 1
			? tEditor("library.countOne", "1 recording")
			: tEditor("library.countMany", "{{count}} recordings", { count: entries.length });
	const countLabel = library.selected.size
		? tCommon("dashboard.selection.count", "{{count}} selected", {
				count: library.selected.size,
			})
		: recordingsCountLabel;
	return (
		<div className="flex min-h-10 items-center gap-2 px-5 pb-2">
			<Checkbox
				aria-label={tEditor("library.selectAll", "Select all recordings")}
				isSelected={allSelected}
				isIndeterminate={!allSelected && library.selected.size > 0}
				isDisabled={!entries.length || locked}
				onChange={(checked) =>
					library.setSelected((previous) => {
						const next = new Set(previous);
						for (const entry of entries) {
							if (checked) next.add(entry.path);
							else next.delete(entry.path);
						}
						return next;
					})
				}
			>
				<Checkbox.Content>
					<Checkbox.Control>
						<Checkbox.Indicator />
					</Checkbox.Control>
				</Checkbox.Content>
			</Checkbox>
			<span className="flex-1 text-xs text-muted">{countLabel}</span>
			{library.selected.size > 0 && (
				<Button
					variant="ghost"
					size="icon-xs"
					className="text-danger hover:bg-danger-soft"
					aria-label={moveSelectedLabel}
					title={moveSelectedLabel}
					disabled={locked}
					onClick={() => void library.remove([...library.selected])}
				>
					<Trash className="size-4" />
				</Button>
			)}
		</div>
	);
}

/** Loading, load error and empty (or no search match) states above the list rows. */
function LibraryListStatus({
	library,
	searching,
	empty,
}: {
	library: Library;
	searching: boolean;
	empty: boolean;
}) {
	const tEditor = useScopedT("editor");
	const tCommon = useScopedT("common");
	return (
		<>
			{library.loading && (
				<output className="block px-2 py-4 text-xs text-muted">
					{tEditor("library.loading", "Loading recordings…")}
				</output>
			)}
			{/* Error and empty states use the dashboard's empty-state recipe (Unedited recordings),
			    placed at about a third of the list's height. */}
			{library.error && (
				<EmptyState
					role="alert"
					className={PANEL_EMPTY_CLASS}
					icon={<WarningCircleIcon />}
					title={tCommon("dashboard.unedited.loadFailed", "Couldn't load recordings")}
					description={library.error}
					action={
						<Button
							variant="secondary"
							size="sm"
							onClick={() => void library.refresh()}
						>
							{tEditor("library.retry", "Retry")}
						</Button>
					}
				/>
			)}
			{!library.loading && !library.error && empty && (
				<EmptyState
					className={PANEL_EMPTY_CLASS}
					icon={searching ? <MagnifyingGlass /> : <FilmStrip />}
					title={
						searching
							? tEditor("library.noMatches", "No matching recordings")
							: tEditor("library.emptyTitle", "Your recordings appear here")
					}
					description={
						searching
							? tEditor("library.noMatchesHint", "Try another search.")
							: tEditor("library.emptyHint", "Record a video to get started.")
					}
				/>
			)}
		</>
	);
}

/** The drag hint, or after a removal the "Moved to Trash" note and its Undo button. */
function LibraryFooter({ library }: { library: Library }) {
	const tEditor = useScopedT("editor");
	const tCommon = useScopedT("common");
	return (
		<footer className="flex items-center gap-2 px-5 py-3 text-2xs text-muted">
			<span className="flex-1">
				{library.canUndo
					? tEditor("library.movedToTrash", "Moved to Trash")
					: tEditor("library.dragHint", "Drag to the timeline or click + to add.")}
			</span>
			{library.canUndo && (
				<Button
					variant="ghost"
					size="sm"
					disabled={library.busy || library.importing}
					onClick={() => void library.undo()}
					title={tEditor("library.undoHint", "Undo ({{shortcut}})", {
						shortcut: "⌘Z / Ctrl+Z",
					})}
				>
					<ArrowCounterClockwise className="size-3.5" />
					{tCommon("actions.undo", "Undo")}
				</Button>
			)}
		</footer>
	);
}
