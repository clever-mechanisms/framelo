import { Button } from "@/components/ui/button";
import { File, GearSix, House, Plus } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { FolderRow } from "./FolderRow";
import { RecordNewButton } from "./RecordNewButton";
import { SidebarCards } from "./SidebarCards";

import type { DashboardProps } from "./types";

import type { DashboardModel } from "./useDashboardModel";
import { FOLDER_COLORS } from "./useProjectFolders";

export function DashboardSidebar({
	busy,
	run,
	folders,
	save,
	section,
	setSection,
	metadata,
	update,
	navClass,
}: Pick<
	DashboardProps & DashboardModel,
	| "busy"
	| "run"
	| "folders"
	| "save"
	| "section"
	| "setSection"
	| "metadata"
	| "update"
	| "navClass"
>) {
	const tCommon = useScopedT("common");
	const tSettings = useScopedT("settings");
	return (
		<aside
			aria-label={tCommon("dashboard.nav.label", "Library navigation")}
			className="flex w-48 shrink-0 flex-col bg-transparent px-4 pb-5 pt-12 lg:w-56"
		>
			<div className="mb-4 flex h-10 items-center gap-2.5 px-2">
				<img
					src={`${import.meta.env.BASE_URL}app-icons/framelo-64.png`}
					alt=""
					className="size-7 rounded-lg"
				/>
				<span className="text-md font-semibold tracking-tight">Framelo</span>
			</div>
			<RecordNewButton busy={busy} run={run} className="mb-4 w-full" />
			<nav className="flex flex-col gap-0.5">
				<Button
					variant="ghost"
					className={navClass(section === "projects")}
					aria-current={section === "projects" ? "page" : undefined}
					onClick={() => setSection("projects")}
				>
					<House
						weight={section === "projects" ? "fill" : "regular"}
						className="size-4.5 shrink-0"
					/>
					<span className="truncate">{tCommon("dashboard.nav.home", "Library")}</span>
				</Button>
				<Button
					variant="ghost"
					className={navClass(section === "raw")}
					// Rows keep one height in every locale: a long label truncates (full text in the tooltip).
					title={tCommon("dashboard.unedited.nav", "Unedited recordings")}
					aria-current={section === "raw" ? "page" : undefined}
					onClick={() => setSection("raw")}
				>
					<File
						weight={section === "raw" ? "fill" : "regular"}
						className="size-4.5 shrink-0"
					/>
					<span className="truncate">
						{tCommon("dashboard.unedited.nav", "Unedited recordings")}
					</span>
				</Button>
			</nav>
			<div className="mb-1 mt-6 flex h-6 items-center justify-between pl-2.5 pr-1.5">
				<h2 className="text-xs font-semibold text-muted">
					{tCommon("dashboard.folders.title", "Folders")}
				</h2>
				<Button
					variant="ghost"
					size="icon-2xs"
					className="text-muted hover:text-foreground"
					aria-label={tCommon("dashboard.folders.new", "New folder")}
					onClick={() => {
						let name = tCommon("dashboard.folders.untitled", "Untitled folder"),
							index = 1;
						while (folders.some((folder) => folder.name === name))
							name = tCommon(
								"dashboard.folders.untitledNumbered",
								"Untitled folder {{index}}",
								{ index: index++ },
							);
						save([
							...folders,
							{
								id: crypto.randomUUID(),
								name,
								color: FOLDER_COLORS[0],
								paths: [],
							},
						]);
					}}
				>
					<Plus className="size-3.5" />
				</Button>
			</div>
			<div className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1">
				{folders.map((folder) => (
					<FolderRow
						key={folder.id}
						folder={folder}
						active={section === folder.id}
						onSelect={() => setSection(folder.id)}
						onChange={(next) =>
							save(folders.map((item) => (item.id === next.id ? next : item)))
						}
						onRemove={() => {
							save(folders.filter((item) => item.id !== folder.id));
							if (section === folder.id) setSection("projects");
						}}
						colors={metadata.colors}
						onColors={(colors) => update({ ...metadata, colors })}
					/>
				))}
			</div>
			<div className="flex flex-col gap-1 pt-6">
				<SidebarCards />
				<Button
					variant="ghost"
					className={navClass(section === "settings")}
					aria-current={section === "settings" ? "page" : undefined}
					onClick={() => setSection("settings")}
				>
					<GearSix
						weight={section === "settings" ? "fill" : "regular"}
						className="size-4.5 shrink-0"
					/>
					<span className="truncate">
						{tSettings("preferences.title", "Preferences")}
					</span>
				</Button>
			</div>
		</aside>
	);
}
