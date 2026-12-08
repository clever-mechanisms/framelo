import { Separator } from "@heroui/react";
import { type CSSProperties, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CaretDown, FilmStrip, Redo, Undo } from "@/components/ui/icons";
import { useI18n } from "@/contexts/I18nContext";
import { useEditingController, useProjectController } from "../controllers/editorControllers";
import { useEditorPreview, useEditorProject, useEditorRefs } from "../state/editorStore";
import { EditorExportMenu } from "./EditorExportMenu";

type Props = {
	clipsOpen: boolean;
	onToggleClips: () => void;
	headerLeftControlsPaddingClass: string;
	/** Opens Home > Preferences (also ⌘,). */
	onOpenPreferences?: () => void;
};

/** The recording's size in pixels once the preview has loaded it. */
function useRecordingSize(): { width: number; height: number } | null {
	const { isPreviewReady } = useEditorPreview();
	const { videoPlaybackRef } = useEditorRefs();
	const video = isPreviewReady ? videoPlaybackRef.current?.video : null;
	return video ? { width: video.videoWidth, height: video.videoHeight } : null;
}

/** "0:42", "12:05", "1:02:03". */
function formatHeaderDuration(seconds: number): string {
	const total = Math.max(0, Math.round(seconds));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const secs = (total % 60).toString().padStart(2, "0");
	return hours > 0
		? `${hours}:${minutes.toString().padStart(2, "0")}:${secs}`
		: `${minutes}:${secs}`;
}

/** Same accelerators as the native File menu (electron/main.ts). */
function formatMenuShortcut(key: string, shift = false) {
	return `${shift ? "⇧" : ""}⌘${key}`;
}

export function EditorHeader({
	clipsOpen,
	onToggleClips,
	headerLeftControlsPaddingClass,
	onOpenPreferences,
}: Props) {
	const { t } = useI18n();
	const project = useEditorProject();
	const { projectBrowserTriggerRef, projectNameInputRef } = useEditorRefs();
	const recordingSize = useRecordingSize();
	const projectController = useProjectController();
	const { projectDisplayName } = projectController.snapshot;
	const { hasUnsavedChanges } = projectController;
	const { canUndo, canRedo, handleUndo, handleRedo } = projectController.history;
	const {
		handleSaveProject,
		handleSaveProjectAs,
		handleProjectNameSubmit,
		closeProjectNameEditor,
	} = projectController.saveActions;
	const { handleOpenProjectBrowser } = projectController.openActions;
	/** Length of the edited video in seconds, for the "Saved · 0:42 · 1920 × 1080" line. */
	const durationSeconds = useEditingController().projection.timelineDuration;
	const {
		isEditingProjectName,
		setIsEditingProjectName,
		projectNameDraft,
		setProjectNameDraft,
		isSavingProjectName,
	} = project;
	// The menu hands focus back to its button when it closes; start renaming after that.
	const renameAfterMenuCloses = useRef(false);
	const libraryLabel = t("editor.header.library", "Library");
	const renameLabel = t("editor.project.renameTitle", "Rename project");
	const formatStatusLine = (saveState: string) =>
		[
			saveState,
			durationSeconds && durationSeconds > 0 ? formatHeaderDuration(durationSeconds) : null,
			recordingSize && recordingSize.width > 0 && recordingSize.height > 0
				? `${recordingSize.width} × ${recordingSize.height}`
				: null,
		]
			.filter(Boolean)
			.join(" · ");
	const savedStatusLine = formatStatusLine(t("editor.header.saved", "Saved"));
	const unsavedStatusLine = formatStatusLine(
		t("editor.header.unsavedChanges", "Unsaved changes"),
	);

	return (
		<header
			className="editor-header relative z-50 grid h-14 shrink-0 border-b border-separator grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4"
			style={{ WebkitAppRegion: "drag" } as CSSProperties}
		>
			<div
				className={`editor-header-start flex min-w-0 items-center gap-2 ${headerLeftControlsPaddingClass}`}
				style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
			>
				<Button
					ref={projectBrowserTriggerRef}
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleOpenProjectBrowser}
					className="shrink-0 gap-1 pl-1.5 pr-3"
					title={libraryLabel}
					aria-label={libraryLabel}
				>
					<CaretDown className="size-4 rotate-90" aria-hidden="true" />
					<span>{libraryLabel}</span>
				</Button>
				<Separator orientation="vertical" className="h-5 shrink-0 self-center" />

				<div
					className="editor-header-title flex min-w-0 flex-col justify-center"
					style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
				>
					<div className="flex min-w-0 items-center">
						{isEditingProjectName ? (
							<form
								onSubmit={(event) => void handleProjectNameSubmit(event)}
								className="flex h-6 w-full min-w-0 items-center px-1.5"
							>
								<input
									ref={projectNameInputRef}
									type="text"
									value={projectNameDraft}
									onChange={(event) => setProjectNameDraft(event.target.value)}
									onBlur={() => {
										if (
											!isSavingProjectName &&
											projectNameDraft.trim() !== projectDisplayName
										)
											void handleProjectNameSubmit();
										else if (!isSavingProjectName) closeProjectNameEditor();
									}}
									onKeyDown={(event) => {
										if (event.key === "Escape") {
											event.preventDefault();
											closeProjectNameEditor();
										}
									}}
									disabled={isSavingProjectName}
									className="inline-project-name h-6 min-w-0 max-w-full text-sm font-semibold text-foreground disabled:cursor-wait"
									style={{
										// The field's 6px side insets come on top of the text width.
										width: `calc(${Math.max(12, projectNameDraft.length + 1)}ch + 0.75rem)`,
									}}
									aria-label={t("editor.project.renameInput", "Project name")}
								/>
							</form>
						) : (
							<Button
								variant="ghost"
								size="2xs"
								type="button"
								onClick={() => setIsEditingProjectName(true)}
								className="min-w-0 max-w-full px-1.5"
								title={renameLabel}
								aria-label={renameLabel}
							>
								<span className="truncate text-sm font-semibold text-foreground">
									{projectDisplayName}
								</span>
							</Button>
						)}
						<DropdownMenu
							onOpenChange={(open) => {
								if (open || !renameAfterMenuCloses.current) return;
								renameAfterMenuCloses.current = false;
								window.setTimeout(() => setIsEditingProjectName(true), 0);
							}}
						>
							<DropdownMenuTrigger>
								<Button
									variant="ghost"
									size="icon-2xs"
									type="button"
									className="shrink-0 text-muted hover:text-foreground"
									title={t("editor.header.projectMenu", "Project menu")}
									aria-label={t("editor.header.projectMenu", "Project menu")}
								>
									<CaretDown className="size-3.5" />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start" className="min-w-56">
								<DropdownMenuItem
									id="rename"
									textValue={t("editor.header.rename", "Rename…")}
									onAction={() => {
										renameAfterMenuCloses.current = true;
									}}
								>
									{t("editor.header.rename", "Rename…")}
								</DropdownMenuItem>
								<DropdownMenuItem
									id="save"
									textValue={t("editor.header.saveProject", "Save project")}
									onAction={() => void handleSaveProject?.()}
								>
									{t("editor.header.saveProject", "Save project")}
									<DropdownMenuShortcut>
										{formatMenuShortcut("S")}
									</DropdownMenuShortcut>
								</DropdownMenuItem>
								<DropdownMenuItem
									id="save-as"
									textValue={t("editor.header.saveProjectAs", "Save as…")}
									onAction={() => void handleSaveProjectAs?.()}
								>
									{t("editor.header.saveProjectAs", "Save as…")}
									<DropdownMenuShortcut>
										{formatMenuShortcut("S", true)}
									</DropdownMenuShortcut>
								</DropdownMenuItem>
								<DropdownMenuSeparator />
								<DropdownMenuItem
									id="open"
									textValue={t("editor.header.openProject", "Open project…")}
									onAction={handleOpenProjectBrowser}
								>
									{t("editor.header.openProject", "Open project…")}
									<DropdownMenuShortcut>
										{formatMenuShortcut("O")}
									</DropdownMenuShortcut>
								</DropdownMenuItem>
								{onOpenPreferences && <DropdownMenuSeparator />}
								{onOpenPreferences && (
									<DropdownMenuItem
										id="preferences"
										textValue={t(
											"settings.preferences.menuItem",
											"Preferences…",
										)}
										onAction={onOpenPreferences}
									>
										{t("settings.preferences.menuItem", "Preferences…")}
										<DropdownMenuShortcut>
											{formatMenuShortcut(",")}
										</DropdownMenuShortcut>
									</DropdownMenuItem>
								)}
							</DropdownMenuContent>
						</DropdownMenu>
					</div>
					{/* Both lines share one cell, so the column (and the Clips button after it)
					    keeps its width when the save state changes. */}
					<span className="grid min-w-0 px-1.5 text-2xs leading-4 text-muted">
						<span className="truncate [grid-area:1/1]" data-editor-header-status>
							{hasUnsavedChanges ? unsavedStatusLine : savedStatusLine}
						</span>
						<span className="invisible truncate [grid-area:1/1]" aria-hidden="true">
							{hasUnsavedChanges ? savedStatusLine : unsavedStatusLine}
						</span>
					</span>
				</div>
				<Separator orientation="vertical" className="mx-1 h-5 shrink-0 self-center" />
				<Button
					variant="secondary"
					size="sm"
					className="shrink-0 gap-2"
					aria-expanded={clipsOpen}
					onClick={onToggleClips}
				>
					<FilmStrip weight={clipsOpen ? "fill" : "regular"} className="size-4" />
					{t("editor.header.clips", "Recordings")}
				</Button>
			</div>

			<div
				className="editor-header-end flex min-w-0 items-center justify-self-end gap-3"
				style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
			>
				<div className="flex items-center gap-0.5">
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						onClick={handleUndo}
						disabled={!canUndo}
						className="disabled:cursor-not-allowed"
						title={t("common.actions.undo", "Undo")}
						aria-label={t("common.actions.undo", "Undo")}
					>
						<Undo className="size-4" />
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="icon-sm"
						onClick={handleRedo}
						disabled={!canRedo}
						className="disabled:cursor-not-allowed"
						title={t("common.actions.redo", "Redo")}
						aria-label={t("common.actions.redo", "Redo")}
					>
						<Redo className="size-4" />
					</Button>
				</div>
				<EditorExportMenu />
			</div>
		</header>
	);
}
