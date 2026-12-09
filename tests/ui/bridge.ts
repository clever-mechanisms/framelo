import type { Page } from "@playwright/test";
export async function installDesktopBridge(page: Page, videoFixture = "preview.mp4") {
	await page.addInitScript((videoFixture) => {
		const success = async () => ({ success: true });
		const subscribe = () => () => undefined;
		const ignore = () => undefined;
		let appShellPrefs = {
			menuBarIconEnabled: true,
			hideDockWhenIdle: false,
			launchAtLogin: false,
		};
		const source = {
			id: "screen:1:0",
			name: "Screen 1 (Primary)",
			thumbnail: "",
			display_id: "1",
		};
		Object.assign(window, {
			electronAPI: {
				getAppShellPreferences: async () => ({ success: true, ...appShellPrefs }),
				setAppShellPreferences: async (patch: Partial<typeof appShellPrefs>) => {
					appShellPrefs = { ...appShellPrefs, ...patch };
					return { success: true, ...appShellPrefs };
				},
				getLastCaptureArea: async () => null,
				selectLastCaptureArea: async () => ({ success: false }),
				onLastCaptureAreaChanged: subscribe,
				onTrayRecorderCommand: subscribe,
				startAfterRecordingCardDrag: ignore,
				setAfterRecordingCardCollapsed: success,
				onAfterRecordingCardGifProgress: subscribe,
				analyzeVisionFrames: async () => ({
					success: false,
					available: false,
					frames: [],
					reason: "unsupported-platform",
				}),
				cancelVisionAnalysis: async () => ({ success: true, canceled: true }),
				getAppSetting: (key: string) =>
					key === "framelo.onboarding.v1.seen" ? true : null,
				finishRecordingStartup: async () => undefined,
				showProjectDashboard: async () => {
					document.documentElement.dataset.dashboardOpened = "true";
				},
				chooseRecordingsDirectory: async () => ({
					success: true,
					path: "/new-recordings",
					canceled: false,
				}),
				setHudOverlayCaptureProtection: async (enabled: boolean) => {
					document.documentElement.dataset.hideHud = String(enabled);
					return { success: true, enabled };
				},
				previewUpdateToast: async () => ({ success: true }),
				setRecordingsRemoved: async () => ({ success: true, value: null }),
				getRecordingThumbnail: async () => ({ success: false, error: "Unavailable" }),
				setAppSetting: () => true,
				getExperimentalUpdatesEnabled: async () => false,
				showRecordingPermissions: async () => {
					document.documentElement.dataset.permissionsOpened = "true";
				},
				onRecordingPermissionsRequested: subscribe,
				openScreenRecordingPreferences: success,
				openAccessibilityPreferences: success,
				requestAccessibilityPermission: async () => ({
					success: true,
					trusted: false,
					prompted: true,
				}),
				getScreenRecordingPermissionStatus: async () => ({
					success: true,
					status: "granted",
				}),
				getAccessibilityPermissionStatus: async () => ({ success: true, trusted: true }),
				getMediaAccessStatus: async () => ({ success: true, status: "granted" }),
				requestMediaAccess: async () => ({ success: true, granted: true }),
				getWindowChrome: async () => ({ trafficLightsVisible: true }),
				onWindowChromeChanged: (
					callback: (chrome: { trafficLightsVisible: boolean }) => void,
				) => {
					const listener = (event: Event) => callback((event as CustomEvent).detail);
					window.addEventListener("test-window-chrome", listener);
					return () => window.removeEventListener("test-window-chrome", listener);
				},
				getAppVersion: async () => "0.1.0",
				getProjectPreview: async () => ({ success: false, error: "Preview unavailable" }),
				getAnnouncements: async () => ({ success: true, announcements: [] }),
				loadCurrentProjectFile: async () => ({ success: false }),
				createProjectFile: async (
					_data: unknown,
					_thumbnail?: string | null,
					untitledName?: string,
				) => {
					document.documentElement.dataset.projectCreates = String(
						Number(document.documentElement.dataset.projectCreates || 0) + 1,
					);
					return {
						success: true,
						path: `/projects/${untitledName || "Untitled Project"}.frame`,
						projectId: "test-project",
					};
				},
				saveProjectFile: async (
					_data: unknown,
					_name: string,
					projectPath: string,
					thumbnail?: string,
				) => {
					document.documentElement.dataset.projectSaves = String(
						Number(document.documentElement.dataset.projectSaves || 0) + 1,
					);
					if (thumbnail)
						document.documentElement.dataset.savedThumbnail = thumbnail.slice(0, 22);
					return { success: true, path: projectPath, projectId: "test-project" };
				},
				showRecordingHud: async () => {
					document.documentElement.dataset.hudOpened = "true";
				},
				trashProjectFiles: async (paths: string[]) => ({
					success: true,
					deleted: paths,
					errors: [],
				}),
				getCurrentRecordingSession: async () => ({ success: true, session: null }),
				getCurrentVideoPath: async () => ({
					success: true,
					path: `${location.origin}/tests/ui/fixtures/${videoFixture}`,
				}),
				getCursorTelemetry: async () => ({ success: true, samples: [] }),
				getKeystrokeTelemetry: async () => ({ success: true, events: [] }),
				getVideoAudioFallbackPaths: async () => ({ success: true, paths: [] }),
				getWhisperSmallModelStatus: async () => ({ success: true, exists: false }),
				listProjectFiles: async () => ({ success: true, projects: [], entries: [] }),
				setCurrentVideoPath: success,
				finishRecordingImport: success,
				setCurrentRecordingSession: success,
				setHasUnsavedChanges: success,
				onProjectThumbnailReady: subscribe,
				onMenuSaveProject: subscribe,
				onMenuSaveProjectAs: subscribe,
				onMenuLoadProject: subscribe,
				onOpenProjectFileRequest: subscribe,
				onRequestSaveBeforeClose: subscribe,
				onRecordingSessionChanged: subscribe,
				onWhisperSmallModelDownloadProgress: subscribe,
				getSelectedSource: async () => source,
				getSources: async () => [source],
				selectSource: success,
				onSelectedSourceChanged: subscribe,
				getRecordingsDirectory: async () => ({ success: true, path: "/recordings" }),
				openRecordingsFolder: async () => {
					document.documentElement.dataset.recordingsFolderOpened = "true";
					return { success: true };
				},
				getProjectsDirectory: async () => ({ success: true, path: "/projects" }),
				getHudOverlayCaptureProtection: async () => ({
					success: true,
					enabled: false,
					supported: true,
				}),
				getRecordingAudioLabConfig: async () => ({ success: true, enabled: false }),
				getCountdownDelay: async () => ({ success: true, delay: 3 }),
				setCountdownDelay: success,
				getRecordingPreferences: async () => ({
					success: true,
					microphoneEnabled: false,
					webcamEnabled: false,
					systemAudioEnabled: true,
				}),
				setRecordingPreferences: success,
				onRecordingStateChanged: subscribe,
				onRecordingInterrupted: subscribe,
				hudOverlayRendererReady: success,
				hudOverlaySetIgnoreMouse: success,
				hudOverlaySetWebcamPreviewVisible: success,
				hudOverlayDrag: ignore,
				hudOverlayReportBarOffset: ignore,
				hudOverlayHide: ignore,
				hudOverlayClose: ignore,
				onHudOverlayBarLayoutChanged: subscribe,
				onHudOverlayVisibilityChanged: subscribe,
				onGlobalHotkey: subscribe,
				onMenuOpenPreferences: subscribe,
				onRecordingLibraryChanged: subscribe,
				getShortcuts: async () => null,
				saveShortcuts: success,
				markAfterRecordingReady: success,
				discardExportedTemp: success,
				nativeVideoExportCancel: success,
				getEditorMode: async () => false,
				onEditorModeChanged: subscribe,
				getActiveCountdown: async () => ({ success: true, seconds: 3 }),
				onCountdownTick: subscribe,
				cancelCountdown: async () => {
					document.documentElement.dataset.countdownCancelled = "true";
					return { success: true };
				},
				getCurrentUpdateToastPayload: async () => ({
					version: "1.4.1",
					detail: "A new version of Framelo is available.",
					phase: "available",
					delayMs: 60000,
					isPreview: true,
				}),
				onUpdateToastStateChanged: subscribe,
				dismissUpdateToast: async () => {
					document.documentElement.dataset.updateDismissed = "true";
					return { success: true };
				},
				...window.electronAPI,
			},
		});
	}, videoFixture);
}

/** Overrides can run before or after bridge defaults; Playwright does not order init scripts. */
export async function installDesktopBridgeOverrides<T = undefined>(
	page: Page,
	setup: (arg: T) => void,
	arg?: T,
) {
	await page.addInitScript({
		content: `window.electronAPI ??= {}; (${setup.toString()})(${JSON.stringify(arg) ?? "undefined"});`,
	});
}
