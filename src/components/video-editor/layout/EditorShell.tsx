import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorAnnouncementBanner } from "@/components/announcements/EditorAnnouncementBanner";
import { OnboardingController } from "@/components/onboarding/OnboardingController";
import { Button } from "@/components/ui/button";
import { WarningCircleIcon } from "@/components/ui/icons";
import { Toaster } from "@/components/ui/toast";
import { useI18n } from "@/contexts/I18nContext";
import type { EditorEffectSection } from "@/lib/editorSections";
import { getStartupView } from "@/lib/startupView";
import { RECORDING_DRAG_TYPE } from "@/types/recordingLibrary";
import { useProjectController } from "../controllers/editorControllers";
import {
	DashboardSettingsContext,
	type DashboardSettingsContextValue,
} from "../dashboard/DashboardSettings";
import { EmptyState } from "../dashboard/EmptyState";
import { HomeLoadingSkeleton } from "../dashboard/HomeLoadingSkeleton";
import { usePreferencesRequests } from "../dashboard/usePreferencesRequests";
import { useVideoSourceRecovery } from "../hooks/useVideoSourceRecovery";
import { RecordingLibraryPanel } from "../library/RecordingLibraryPanel";
import { useRecordingLibrary } from "../library/useRecordingLibrary";
import { useEditorProject, useEditorRefs, useEditorSession } from "../state/editorStore";
import { CropEditorDialog } from "./CropEditorDialog";
import { EditorDialogs } from "./EditorDialogs";
import { EditorHeader } from "./EditorHeader";
import { EditorLoadingSkeleton } from "./EditorLoadingSkeleton";
import { EditorPreviewPanel } from "./EditorPreviewPanel";
import { EditorSidebar } from "./EditorSidebar";
import { EditorTimelinePanel } from "./EditorTimelinePanel";

/** Room for the window's traffic lights while they show (the hidden-inset title bar). */
function useHeaderLeftControlsPaddingClass(): string {
	const [trafficLightsVisible, setTrafficLightsVisible] = useState(false);
	useEffect(() => {
		let active = true;
		let receivedEvent = false;
		const unsubscribe = window.electronAPI.onWindowChromeChanged((chrome) => {
			receivedEvent = true;
			if (active) setTrafficLightsVisible(chrome.trafficLightsVisible);
		});
		void window.electronAPI
			.getWindowChrome?.()
			.then((chrome) => {
				if (active && !receivedEvent) setTrafficLightsVisible(chrome.trafficLightsVisible);
			})
			.catch(() => {
				/* Window controls are absent in renderer-only previews. */
			});
		return () => {
			active = false;
			unsubscribe?.();
		};
	}, []);
	return trafficLightsVisible ? "pl-[76px]" : "";
}

/** The editor window: header, inspector, preview, timeline and the editor's dialogs. */
export function EditorShell() {
	const { t } = useI18n();
	const headerLeftControlsPaddingClass = useHeaderLeftControlsPaddingClass();
	const project = useEditorProject();
	const ui = useEditorSession();
	const refs = useEditorRefs();
	const projectController = useProjectController();
	const [onboardingRequest, setOnboardingRequest] = useState(0);
	const showOnboarding = useCallback(() => setOnboardingRequest((value) => value + 1), []);
	const library = useRecordingLibrary();
	// biome-ignore lint/correctness/useExhaustiveDependencies: Changing the active inspector closes the Videos view.
	useEffect(() => {
		library.setOpen(false);
	}, [ui.activeEffectSection, library.setOpen]);
	const timelinePanelRef = useRef<HTMLDivElement>(null);
	const wasImporting = useRef(false);
	useEffect(() => {
		if (wasImporting.current && !library.importing) timelinePanelRef.current?.focus();
		wasImporting.current = library.importing;
	}, [library.importing]);
	const handlePreviewError = useVideoSourceRecovery();
	const { setOpen: setLibraryOpen } = library;
	const { setActiveEffectSection } = ui;
	const { readLatest } = refs;
	// The rail opens a tab: the Videos view closes and the timeline selection clears (read when
	// clicked, so the shell does not re-render on timeline edits).
	const selectSection = useCallback(
		(section: EditorEffectSection) => {
			setLibraryOpen(false);
			readLatest().timeline.clearSelection();
			setActiveEffectSection(section);
		},
		[setLibraryOpen, readLatest, setActiveEffectSection],
	);
	const { openActions } = projectController;
	// App preferences (theme, language, shortcuts, permissions, updates) live on the
	// dashboard's Preferences page, not in the editor inspector; its Developer section reads
	// the editor store itself.
	const dashboardSettingsContent = useMemo<DashboardSettingsContextValue>(
		() => ({ onShowOnboarding: showOnboarding }),
		[showOnboarding],
	);
	// Preferences open on the dashboard: from the project menu, the app menu (⌘,),
	// or another window such as the recorder bar.
	const [preferencesRequest, setPreferencesRequest] = useState(0);
	const { projectBrowser } = refs;
	const { handleOpenProjectBrowser } = openActions;
	const openPreferences = useCallback(() => {
		setPreferencesRequest((request) => request + 1);
		if (!projectBrowser.isOpen()) void handleOpenProjectBrowser();
	}, [projectBrowser, handleOpenProjectBrowser]);
	usePreferencesRequests(openPreferences, !project.loading);
	const onboarding = (
		<OnboardingController requestNonce={onboardingRequest} ready={!project.loading} />
	);
	const editorDialogs = (
		<DashboardSettingsContext.Provider value={dashboardSettingsContent}>
			<EditorDialogs preferencesRequest={preferencesRequest} />
		</DashboardSettingsContext.Provider>
	);
	if (project.loading && !project.error)
		return (
			<>
				{getStartupView() === "home" ? <HomeLoadingSkeleton /> : <EditorLoadingSkeleton />}
				{editorDialogs}
				{onboarding}
				<Toaster className="pointer-events-auto" />
			</>
		);
	if (project.error)
		return (
			<div className="h-screen overflow-y-auto bg-background px-6">
				{/* The empty-state recipe (RULES.md §11): a status title, the error as the
				    description (two lines, the full text in its tooltip), one way forward. */}
				<EmptyState
					role="alert"
					icon={<WarningCircleIcon />}
					title={t("editor.project.openFailedTitle", "Couldn't open the file")}
					description={project.error}
					action={
						<Button
							variant="secondary"
							size="sm"
							ref={refs.projectBrowserFallbackTriggerRef}
							type="button"
							onClick={openActions.handleOpenProjectBrowser}
						>
							{t("editor.project.openProjects", "Open projects")}
						</Button>
					}
				/>
				{editorDialogs}
				{onboarding}
				<Toaster className="pointer-events-auto" />
			</div>
		);

	return (
		<div className="flex h-screen flex-col overflow-hidden bg-editor-bg text-foreground selection:bg-accent/20">
			<EditorHeader
				clipsOpen={library.open}
				onToggleClips={() => library.setOpen((open) => !open)}
				headerLeftControlsPaddingClass={headerLeftControlsPaddingClass}
				onOpenPreferences={openPreferences}
			/>
			<EditorAnnouncementBanner />
			<div
				className="relative flex min-h-0 flex-1 flex-col"
				onPointerDownCapture={(event) => {
					if ((event.target as HTMLElement).closest("[data-timeline-item]"))
						library.setOpen(false);
				}}
				onDragOver={(event) => {
					if (event.dataTransfer.types.includes(RECORDING_DRAG_TYPE)) {
						event.preventDefault();
						event.dataTransfer.dropEffect = "copy";
					}
				}}
				onDrop={(event) => {
					const path = event.dataTransfer.getData(RECORDING_DRAG_TYPE);
					if (!path) return;
					event.preventDefault();
					event.stopPropagation();
					const timelinePanel = (event.target as HTMLElement).closest(
						"[data-timeline-panel]",
					);
					let index: number | undefined;
					if (timelinePanel) {
						const clips = [
							...timelinePanel.querySelectorAll<HTMLElement>(
								'[data-timeline-item][data-variant="clip"]',
							),
						].sort((a, b) => Number(a.dataset.startMs) - Number(b.dataset.startMs));
						index = clips.findIndex((clip) => {
							const rect = clip.getBoundingClientRect();
							return event.clientX < rect.left + rect.width / 2;
						});
						if (index < 0) index = clips.length;
					}
					let paths: unknown;
					try {
						paths = JSON.parse(path);
					} catch {
						paths = [path];
					}
					if (
						Array.isArray(paths) &&
						paths.every((value) => typeof value === "string" && value.length > 0)
					)
						void library.addToTimeline(paths, index);
				}}
			>
				<div className="relative z-10 flex min-h-0 flex-1 pt-3">
					<EditorSidebar
						panelContent={
							library.open ? <RecordingLibraryPanel library={library} /> : undefined
						}
						t={t}
						setActiveSection={selectSection}
					/>
					<EditorPreviewPanel onPreviewError={handlePreviewError} />
				</div>
				<EditorTimelinePanel panelRef={timelinePanelRef} />
			</div>
			{library.importing && (
				<output
					className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80"
					aria-live="polite"
				>
					<div className="rounded-xl border border-separator bg-background p-6 text-center">
						<p className="font-medium">{t("editor.library.addingVideo")}</p>
						<p className="mt-2 text-sm text-muted">
							{t("editor.library.preparingFootage")}
						</p>
						<Button
							className="mt-4"
							variant="ghost"
							size="sm"
							disabled={library.cancelling}
							onClick={() => void library.cancelImport()}
						>
							{t("common.actions.cancel", "Cancel")}
						</Button>
					</div>
				</output>
			)}
			{editorDialogs}
			{onboarding}
			<CropEditorDialog />
			<Toaster className="pointer-events-auto" />
		</div>
	);
}
