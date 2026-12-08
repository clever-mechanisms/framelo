import { Dropdown, Input, Separator } from "@heroui/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DotsThree } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { FolderColors } from "./FolderColors";
import type { ProjectFolder } from "./useProjectFolders";

export function FolderRow({
	folder,
	active,
	onSelect,
	onChange,
	onRemove,
	colors,
	onColors,
}: {
	folder: ProjectFolder;
	active: boolean;
	onSelect: () => void;
	onChange: (folder: ProjectFolder) => void;
	onRemove: () => void;
	colors: string[];
	onColors: (colors: string[]) => void;
}) {
	const tCommon = useScopedT("common");
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(folder.name);
	const finish = () => {
		if (draft.trim()) onChange({ ...folder, name: draft.trim() });
		setEditing(false);
	};
	const edit = () => {
		setDraft(folder.name);
		requestAnimationFrame(() => requestAnimationFrame(() => setEditing(true)));
	};
	return (
		// Same row recipe as the sidebar nav (`sidebarRowClass`): the row carries the fill, so the
		// color, name and options buttons inside read as one item. Keyboard focus on the name
		// draws the row's inset 8px ring (the scroller would clip a ring outside the row).
		// pl-0.5 + gap-1 around the 28px color button put its 18px icon and the name on the same
		// columns as the nav rows' icon and label above.
		<div
			className={`folder-row group flex h-9 shrink-0 items-center gap-1 rounded-lg pl-0.5 pr-1.5 transition-colors duration-150 has-[[data-folder-name][data-focus-visible]]:ring-2 has-[[data-folder-name][data-focus-visible]]:ring-inset has-[[data-folder-name][data-focus-visible]]:ring-focus ${
				active
					? "bg-default text-foreground"
					: "text-muted hover:bg-default/60 hover:text-foreground active:bg-default"
			}`}
		>
			<FolderColors
				value={folder.color}
				name={folder.name}
				onChange={(color) => onChange({ ...folder, color })}
				custom={colors}
				onCustomChange={onColors}
			/>
			{editing ? (
				<form
					className="min-w-0 flex-1"
					onSubmit={(event) => {
						event.preventDefault();
						finish();
					}}
				>
					<Input
						autoFocus
						onFocus={(event) => event.currentTarget.select()}
						aria-label={tCommon("dashboard.folders.nameLabel", "Folder name")}
						className="h-7 w-full min-w-0 rounded-md bg-transparent px-0 text-sm font-medium shadow-none"
						value={draft}
						maxLength={80}
						onChange={(event) => setDraft(event.target.value)}
						onBlur={finish}
						onKeyDown={(event) => {
							if (event.key === "Escape") {
								event.preventDefault();
								setEditing(false);
							}
						}}
					/>
				</form>
			) : (
				<Button
					variant="ghost"
					aria-current={active ? "page" : undefined}
					onClick={onSelect}
					onDoubleClick={edit}
					data-folder-name
					className="h-full min-w-0 flex-1 justify-start rounded-none bg-transparent px-0 text-sm font-medium text-inherit hover:bg-transparent data-[focus-visible=true]:ring-transparent"
				>
					<span className="truncate">{folder.name}</span>
				</Button>
			)}
			<Dropdown>
				<Button
					variant="ghost"
					size="icon-2xs"
					aria-label={tCommon("dashboard.folders.optionsFor", "Options for {{name}}", {
						name: folder.name,
					})}
					className="shrink-0 text-muted opacity-0 transition-opacity duration-150 hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
				>
					<DotsThree weight="bold" className="size-4" />
				</Button>
				<Dropdown.Popover>
					<Dropdown.Menu
						aria-label={tCommon("dashboard.folders.options", "Folder options")}
					>
						<Dropdown.Item id="rename" onAction={edit}>
							{tCommon("dashboard.folders.rename", "Rename")}
						</Dropdown.Item>
						<Separator />
						<Dropdown.Item
							id="remove"
							variant="danger"
							className="text-danger"
							onAction={onRemove}
						>
							{tCommon("dashboard.folders.remove", "Remove folder")}
						</Dropdown.Item>
					</Dropdown.Menu>
				</Dropdown.Popover>
			</Dropdown>
		</div>
	);
}
