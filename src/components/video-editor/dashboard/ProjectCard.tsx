import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Check } from "@/components/ui/icons";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import type { ProjectLibraryEntry } from "../state/useProjectState";
import { ProjectFolderMenu, ProjectOptionsMenu } from "./ProjectCardMenus";
import { ProjectFolderChips } from "./ProjectFolderChips";
import { ProjectThumbnail } from "./ProjectThumbnail";
import { RawThumbnail } from "./RawRecordings";
import type { DashboardProps } from "./types";
import type { DashboardModel } from "./useDashboardModel";
import type { ProjectFolder } from "./useProjectFolders";

type Props = Pick<
	DashboardProps & DashboardModel,
	| "busy"
	| "selecting"
	| "selected"
	| "toggleSelected"
	| "openEntry"
	| "run"
	| "onRenameProject"
	| "folders"
	| "save"
	| "assignFolder"
> & { entry: ProjectLibraryEntry; onDelete?: () => void };
/** The folders with one project path swapped for its renamed path. */
function renameFolderPath(folders: ProjectFolder[], from: string, to: string): ProjectFolder[] {
	return folders.map((folder) => ({
		...folder,
		paths: folder.paths.map((path) => (path === from ? to : path)),
	}));
}
export function ProjectCard({
	onDelete,
	entry,
	busy,
	selecting,
	selected,
	toggleSelected,
	openEntry,
	run,
	onRenameProject,
	folders,
	save,
	assignFolder,
}: Props) {
	const { locale } = useI18n();
	const [editing, setEditing] = useState(false);
	const renaming = useRef(false);
	const [name, setName] = useState(entry.name);
	const assignedFolders = folders.filter((folder) => folder.paths.includes(entry.path));
	const isSelected = selecting && selected.includes(entry.path);
	const rename = () => {
		if (renaming.current) return;
		renaming.current = true;
		void run(async () => {
			if (!name.trim() || name.trim() === entry.name) {
				setEditing(false);
				return;
			}
			const target = await onRenameProject(entry.path, name.trim());
			save(renameFolderPath(folders, entry.path, target));
			setEditing(false);
		}).finally(() => {
			renaming.current = false;
		});
	};
	return (
		<li className="group min-w-0">
			<ProjectCardCover
				entry={entry}
				busy={busy}
				selecting={selecting}
				isSelected={isSelected}
				onPress={() => (selecting ? toggleSelected(entry.path) : openEntry(entry))}
			/>
			<div className="relative flex items-start justify-between gap-3 pt-2.5">
				<div data-project-caption className="flex min-w-0 flex-1 flex-col gap-0.5">
					{editing ? (
						<ProjectNameField
							raw={Boolean(entry.rawSource)}
							name={name}
							busy={busy}
							setName={setName}
							onCommit={rename}
							onCancel={() => setEditing(false)}
						/>
					) : (
						<p
							title={entry.name}
							className="truncate pr-8 text-sm font-medium leading-5"
						>
							{entry.name}
						</p>
					)}
					<div className="flex h-6 min-w-0 items-center gap-2">
						<p className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted">
							{new Date(entry.updatedAt).toLocaleDateString(locale, {
								month: "short",
								day: "numeric",
							})}
						</p>
						<ProjectFolderChips
							folders={assignedFolders}
							name={entry.name}
							onRemove={(id) => assignFolder(entry.path, id)}
						/>
						<ProjectFolderMenu
							entry={entry}
							selecting={selecting}
							hasFolder={assignedFolders.length > 0}
							folders={folders}
							assignFolder={assignFolder}
						/>
					</div>
				</div>
				<ProjectOptionsMenu
					entry={entry}
					busy={busy}
					openEntry={openEntry}
					run={run}
					onDelete={onDelete}
					onRename={() => {
						setName(entry.name);
						requestAnimationFrame(() => requestAnimationFrame(() => setEditing(true)));
					}}
				/>
			</div>
		</li>
	);
}

type CoverProps = Pick<DashboardModel, "busy" | "selecting"> & {
	entry: ProjectLibraryEntry;
	isSelected: boolean;
	onPress: () => void;
};

/** The thumbnail button that opens (or, while selecting, selects) the project. */
function ProjectCardCover({ entry, busy, selecting, isSelected, onPress }: CoverProps) {
	const [hovering, setHovering] = useState(false);
	const previewActive = hovering && !selecting && !busy;
	return (
		<Button
			variant="ghost"
			disabled={busy}
			aria-label={entry.name}
			onPointerEnter={(event) => {
				if (event.pointerType === "mouse") setHovering(true);
			}}
			onPointerLeave={() => setHovering(false)}
			onFocus={() => setHovering(true)}
			onBlur={() => setHovering(false)}
			onClick={onPress}
			aria-pressed={selecting ? isSelected : undefined}
			// The thumbnail is the card: it lifts on hover, and a selected card gets an accent ring
			// with a gap in the card color.
			className={cn(
				"relative block h-auto w-full min-w-0 rounded-lg bg-transparent p-0 transition-[transform,box-shadow] duration-150 hover:bg-transparent group-hover:shadow-md",
				isSelected &&
					"ring-2 ring-accent ring-offset-2 ring-offset-background dark:ring-offset-surface",
			)}
		>
			{entry.rawSource ? (
				<RawThumbnail entry={entry.rawSource} active={previewActive} />
			) : (
				<ProjectThumbnail
					key={`${entry.thumbnailPath}-${entry.updatedAt}`}
					revision={entry.updatedAt}
					path={entry.thumbnailPath}
					projectPath={entry.path}
					previewActive={previewActive}
				/>
			)}
			{selecting && (
				// A white-outlined box on a dark scrim reads on any thumbnail, light or dark.
				<span
					aria-hidden="true"
					className={cn(
						"absolute right-2.5 top-2.5 flex size-5 items-center justify-center rounded-md border-[1.5px] shadow-[0_1px_2px_rgb(0_0_0/0.25)] transition-colors duration-150",
						isSelected
							? "border-accent bg-accent text-accent-foreground"
							: "border-white/90 bg-black/25 backdrop-blur-sm",
					)}
				>
					{isSelected && <Check weight="bold" className="size-3.5" />}
				</span>
			)}
		</Button>
	);
}

type NameFieldProps = {
	raw: boolean;
	name: string;
	busy: boolean;
	setName: (name: string) => void;
	onCommit: () => void;
	onCancel: () => void;
};

/** The inline rename field that replaces the card title while editing. */
function ProjectNameField({ raw, name, busy, setName, onCommit, onCancel }: NameFieldProps) {
	const tCommon = useScopedT("common");
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				onCommit();
			}}
		>
			<input
				autoFocus
				onFocus={(event) => event.currentTarget.select()}
				aria-label={
					raw
						? tCommon("dashboard.unedited.nameLabel", "Recording name")
						: tCommon("dashboard.projects.nameLabel", "Project name")
				}
				// A 24px field on the 20px title line (-my-0.5 keeps the caption still),
				// centred like the options button and ending 6px before it.
				className="inline-project-name -my-0.5 h-6 w-[calc(100%-1.5rem)] text-sm font-medium"
				value={name}
				disabled={busy}
				maxLength={120}
				onChange={(event) => setName(event.target.value)}
				onBlur={onCommit}
				onKeyDown={(event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						onCancel();
					}
				}}
			/>
		</form>
	);
}
