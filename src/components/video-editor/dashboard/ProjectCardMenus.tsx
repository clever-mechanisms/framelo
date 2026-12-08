import { Dropdown, Separator } from "@heroui/react";
import { Button } from "@/components/ui/button";
import { Check, DotsThree, FolderSimple, Plus } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import type { ProjectLibraryEntry } from "../state/useProjectState";
import type { DashboardProps } from "./types";
import type { DashboardModel } from "./useDashboardModel";

type FolderMenuProps = Pick<DashboardModel, "folders" | "assignFolder"> & {
	entry: ProjectLibraryEntry;
	selecting: boolean;
	/** True when the project sits in at least one folder. */
	hasFolder: boolean;
};

/** The "Add folder" button under a card and its menu of folders to assign the project to. */
export function ProjectFolderMenu({
	entry,
	selecting,
	hasFolder,
	folders,
	assignFolder,
}: FolderMenuProps) {
	const tCommon = useScopedT("common");
	return (
		<Dropdown>
			<Button
				variant="ghost"
				size="2xs"
				aria-label={tCommon("dashboard.card.addFolderTo", "Add folder to {{name}}", {
					name: entry.name,
				})}
				// Revealed on hover or keyboard focus in the card; a mouse click leaves focus on
				// the card, so focus-within would keep it showing. Not offered while selecting.
				className={cn(
					"min-w-0 shrink-0 text-2xs text-muted opacity-0 transition-opacity duration-150 hover:text-foreground focus-visible:opacity-100 aria-expanded:opacity-100",
					!selecting &&
						"group-hover:opacity-100 group-has-[[data-focus-visible]]:opacity-100",
				)}
			>
				<Plus className="size-3" />
				{tCommon("dashboard.card.addFolder", "Add folder")}
			</Button>
			<Dropdown.Popover>
				<Dropdown.Menu
					aria-label={tCommon("dashboard.card.assignFolder", "Assign project folder")}
				>
					{folders.map((item) => (
						<Dropdown.Item
							key={item.id}
							id={item.id}
							textValue={item.name}
							onAction={() => assignFolder(entry.path, item.id)}
						>
							<FolderSimple
								weight="fill"
								className="size-4 shrink-0"
								style={{ color: item.color }}
							/>
							{item.name}
							{item.paths.includes(entry.path) && (
								<Check className="ms-auto size-4 shrink-0 text-accent" />
							)}
						</Dropdown.Item>
					))}
					{hasFolder && <Separator />}
					{hasFolder && (
						<Dropdown.Item
							id="remove"
							onAction={() => assignFolder(entry.path, "none")}
						>
							{tCommon(
								"dashboard.card.removeFromAllFolders",
								"Remove from all folders",
							)}
						</Dropdown.Item>
					)}
					{!folders.length && (
						<Dropdown.Item id="empty" isDisabled>
							{tCommon(
								"dashboard.card.createFolderFirst",
								"Create a folder in the sidebar",
							)}
						</Dropdown.Item>
					)}
				</Dropdown.Menu>
			</Dropdown.Popover>
		</Dropdown>
	);
}

type OptionsMenuProps = Pick<DashboardProps & DashboardModel, "busy" | "openEntry" | "run"> & {
	entry: ProjectLibraryEntry;
	onRename: () => void;
	onDelete?: () => void;
};

/** The "…" menu on a card: open, rename, show in folder and delete. */
export function ProjectOptionsMenu({
	entry,
	busy,
	openEntry,
	run,
	onRename,
	onDelete,
}: OptionsMenuProps) {
	const tCommon = useScopedT("common");
	const raw = Boolean(entry.rawSource);
	return (
		<Dropdown>
			<Button
				variant="ghost"
				size="icon-2xs"
				aria-label={tCommon("dashboard.card.optionsFor", "Options for {{name}}", {
					name: entry.name,
				})}
				// Centred on the 20px title line.
				className="absolute right-0 top-2 text-muted hover:text-foreground aria-expanded:bg-default aria-expanded:text-foreground"
			>
				<DotsThree weight="bold" className="size-4" />
			</Button>
			<Dropdown.Popover>
				<Dropdown.Menu aria-label={tCommon("dashboard.card.options", "Project options")}>
					<Dropdown.Item id="open" onAction={() => openEntry(entry)}>
						{raw
							? tCommon("dashboard.card.previewFile", "Preview file")
							: tCommon("dashboard.card.openProject", "Open project")}
					</Dropdown.Item>
					<Dropdown.Item id="rename" onAction={onRename}>
						{tCommon("dashboard.card.rename", "Rename")}
					</Dropdown.Item>
					<Dropdown.Item
						aria-label={
							raw
								? tCommon(
										"dashboard.card.showNameInFolder",
										"Show {{name}} in folder",
										{
											name: entry.name,
										},
									)
								: undefined
						}
						id="reveal"
						onAction={() =>
							void run(async () => {
								await window.electronAPI.revealInFolder(entry.path);
							})
						}
					>
						{tCommon("dashboard.card.showInFolder", "Show in folder")}
					</Dropdown.Item>
					{onDelete && <Separator />}
					{onDelete && (
						<Dropdown.Item
							id="delete"
							variant="danger"
							className="text-danger"
							isDisabled={busy}
							onAction={onDelete}
						>
							{raw
								? tCommon("dashboard.card.removeFromLibrary", "Remove from library")
								: tCommon("dashboard.card.deleteProject", "Delete project")}
						</Dropdown.Item>
					)}
				</Dropdown.Menu>
			</Dropdown.Popover>
		</Dropdown>
	);
}
