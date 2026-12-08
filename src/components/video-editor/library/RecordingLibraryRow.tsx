import { Checkbox } from "@heroui/react";
import { Button } from "@/components/ui/button";
import { Plus } from "@/components/ui/icons";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { RECORDING_DRAG_TYPE, type RecordingLibraryEntry } from "@/types/recordingLibrary";
import { RecordingThumbnail } from "./RecordingThumbnail";
import type { useRecordingLibrary } from "./useRecordingLibrary";

type RowProps = {
	entry: RecordingLibraryEntry;
	library: ReturnType<typeof useRecordingLibrary>;
	toggle: (path: string, selected: boolean) => void;
};

/** The paths a drag from `entry` carries: the whole selection when it is part of it. */
function dragPaths(library: RowProps["library"], entry: RecordingLibraryEntry): string[] {
	return library.selected.has(entry.path)
		? library.entries.filter((item) => library.selected.has(item.path)).map((item) => item.path)
		: [entry.path];
}

/** One recording in the library list: a checkbox, the draggable recording and an add button. */
export function RecordingLibraryRow({ entry, library, toggle }: RowProps) {
	const tEditor = useScopedT("editor");
	const { locale } = useI18n();
	const locked = library.busy || library.importing;
	const selected = library.selected.has(entry.path);
	return (
		<div
			data-recording-path={entry.path}
			className={cn(
				"group flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors duration-150",
				selected ? "bg-default" : "hover:bg-default/60",
			)}
		>
			<Checkbox
				aria-label={tEditor("library.selectItem", "Select {{name}}", {
					name: entry.name,
				})}
				isDisabled={locked}
				isSelected={selected}
				onChange={(checked) => toggle(entry.path, checked)}
			>
				<Checkbox.Content>
					<Checkbox.Control>
						<Checkbox.Indicator />
					</Checkbox.Control>
				</Checkbox.Content>
			</Checkbox>
			<button
				type="button"
				className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-focus"
				disabled={locked}
				draggable={!locked}
				onDragStart={(event) => {
					event.dataTransfer.setData(
						RECORDING_DRAG_TYPE,
						JSON.stringify(dragPaths(library, entry)),
					);
					event.dataTransfer.effectAllowed = "copy";
				}}
				onClick={() => toggle(entry.path, !library.selected.has(entry.path))}
				onDoubleClick={() => void library.addToTimeline(entry.path)}
				title={entry.name}
			>
				<RecordingThumbnail entry={entry} />
				<span className="min-w-0">
					<span title={entry.name} className="block truncate text-xs font-medium">
						{entry.name}
					</span>
					<span className="mt-0.5 block whitespace-nowrap text-2xs tabular-nums text-muted">
						{new Date(entry.createdAt).toLocaleDateString(locale, {
							month: "short",
							day: "numeric",
						})}{" "}
						· {(entry.bytes / 1024 / 1024).toFixed(1)} MB
					</span>
				</span>
			</button>
			<Button
				variant="ghost"
				size="icon-xs"
				className="shrink-0 text-muted hover:text-foreground"
				aria-label={tEditor("library.addItem", "Add {{name}} to timeline", {
					name: entry.name,
				})}
				title={tEditor("library.addToTimeline", "Add to timeline")}
				disabled={locked}
				onClick={() => void library.addToTimeline(entry.path)}
			>
				<Plus className="size-4" />
			</Button>
		</div>
	);
}
