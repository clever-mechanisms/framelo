import { Button as HeroButton } from "@heroui/react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DotsThree, UploadSimple, X } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { FIELD_32_CLASS } from "../controls/primitives";
import type { EditorPreset } from "../presets/editorPreferences";
import { MAX_LOOK_IMPORT_BYTES } from "../presets/lookTransfer";

export interface UserLookActionsProps {
	name: string;
	removeLabel: string;
	menuOpen: boolean;
	onMenuOpenChange: (open: boolean) => void;
	onRequestRename: () => void;
	onUpdate: () => void;
	onExport: () => void;
	onRemove: () => void;
}

const ACTION_ICON_BUTTON_CLASS =
	"size-5 min-w-0 rounded-full p-0 text-muted transition-opacity hover:text-foreground";

/** Hover-revealed actions on a user-created saved look: menu (rename/update/export/delete) + quick delete. */
export function UserLookActionButtons({
	name,
	removeLabel,
	menuOpen,
	onMenuOpenChange,
	onRequestRename,
	onUpdate,
	onExport,
	onRemove,
}: UserLookActionsProps) {
	const { t } = useI18n();
	const tSettings = useScopedT("settings");
	return (
		<div
			className={cn(
				"absolute right-1 top-1/2 z-10 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
				menuOpen && "opacity-100",
			)}
		>
			<DropdownMenu open={menuOpen} onOpenChange={onMenuOpenChange}>
				<DropdownMenuTrigger>
					<HeroButton
						variant="ghost"
						isIconOnly
						aria-label={t(
							"editor.presets.actionsAriaLabel",
							"More actions for look {{name}}",
							{ name },
						)}
						className={ACTION_ICON_BUTTON_CLASS}
					>
						<DotsThree className="size-3.5" />
					</HeroButton>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" sideOffset={6}>
					<DropdownMenuItem id="rename" onAction={onRequestRename}>
						{tSettings("looks.renameAction", "Rename…")}
					</DropdownMenuItem>
					<DropdownMenuItem id="update" onAction={onUpdate}>
						{tSettings("looks.updateAction", "Update with current settings")}
					</DropdownMenuItem>
					<DropdownMenuItem id="export" onAction={onExport}>
						{tSettings("looks.exportAction", "Export JSON")}
					</DropdownMenuItem>
					<DropdownMenuSeparator />
					<DropdownMenuItem id="delete" variant="danger" onAction={onRemove}>
						{t("common.actions.delete", "Delete")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<HeroButton
				variant="ghost"
				isIconOnly
				aria-label={removeLabel}
				onPress={onRemove}
				className={ACTION_ICON_BUTTON_CLASS}
			>
				<X className="size-3" />
			</HeroButton>
		</div>
	);
}

export function RenameLookDialog({
	preset,
	onClose,
	onRename,
}: {
	preset: EditorPreset | null;
	onClose: () => void;
	onRename: (presetId: string, nextName: string) => boolean;
}) {
	const { t } = useI18n();
	const tSettings = useScopedT("settings");
	const [draft, setDraft] = useState("");

	useEffect(() => {
		if (preset) setDraft(preset.name);
	}, [preset]);

	const nameLabel = tSettings("looks.nameLabel", "Look name");
	return (
		<Dialog
			open={Boolean(preset)}
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			<DialogContent className="max-w-[360px]">
				<DialogHeader>
					<DialogTitle>{tSettings("looks.renameTitle", "Rename look")}</DialogTitle>
				</DialogHeader>
				<form
					className="flex items-center gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (preset && onRename(preset.id, draft)) onClose();
					}}
				>
					<Input
						autoFocus
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						className={cn("min-w-0 flex-1", FIELD_32_CLASS)}
						placeholder={nameLabel}
						aria-label={nameLabel}
					/>
					<Button type="submit" size="sm" className="shrink-0">
						{t("common.actions.save", "Save")}
					</Button>
				</form>
			</DialogContent>
		</Dialog>
	);
}

/** File-picker button that reads and validates an imported `.framelo-look.json` file. */
export function ImportLookButton({ onImport }: { onImport: (rawJson: string) => boolean }) {
	const { t } = useI18n();
	const tSettings = useScopedT("settings");
	const inputRef = useRef<HTMLInputElement>(null);

	const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (!file) return;
		if (file.size > MAX_LOOK_IMPORT_BYTES) {
			toast.error(
				t("editor.presets.errors.importTooLarge", "This look file is too large to import."),
			);
			return;
		}
		const reader = new FileReader();
		reader.onload = (loadEvent) => {
			const text =
				typeof loadEvent.target?.result === "string" ? loadEvent.target.result : "";
			onImport(text);
		};
		reader.onerror = () => {
			toast.error(
				t(
					"editor.presets.errors.importInvalid",
					"This file is not a valid Framelo look JSON.",
				),
			);
		};
		reader.readAsText(file);
	};

	return (
		<>
			<input
				ref={inputRef}
				type="file"
				accept=".json,.framelo-look.json,application/json"
				onChange={handleFileChange}
				className="hidden"
			/>
			<Button
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => inputRef.current?.click()}
				aria-label={tSettings("looks.importAriaLabel", "Import look from JSON")}
				className="shrink-0 min-w-0 border border-dashed border-border text-muted hover:text-foreground"
			>
				<UploadSimple className="size-4 shrink-0" />
				<span className="min-w-0 truncate">{tSettings("looks.import", "Import")}</span>
			</Button>
		</>
	);
}
