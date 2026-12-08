import { useEffect, useRef } from "react";
import {
	fromFileUrl,
	resolveVideoUrl,
	resolveWebcamVideoUrl,
} from "@/lib/project/projectPersistence";
import { loadAutoGenerateCaptionsPreference } from "@/lib/recordingPreferences";
import { DEFAULT_WEBCAM_TIME_OFFSET_MS } from "@/lib/scene/model/webcam";
import type { BenchExportRecording, BenchExportSource } from "../benchExport/benchExportLaunch";
import type { DialogRequest } from "../state/dialogRequest";
import {
	useEditorAppearance,
	useEditorProject,
	useEditorRefs,
	useEditorTimeline,
} from "../state/editorStore";
import { type OpenSourceRequest, webcamFootage } from "../state/openSource";
import type { AppearanceState } from "../state/useAppearanceState";
import type { ProjectState } from "../state/useProjectState";
import type { DevOpenRecordingConfig } from "./devOpenRecordingConfig";

/** What the launch-time loaders read and update. */
type LoadContext = {
	project: ProjectState;
	appearance: AppearanceState;
	/** The project library (the dashboard), shown when there is nothing to open. */
	projectBrowser: DialogRequest;
	openSource: (request: OpenSourceRequest) => void;
	applyLoadedProject: (candidate: unknown, path?: string | null) => Promise<boolean>;
	/** Applies the default look (if one is set) to a new recording, before its webcam is attached. */
	applyDefaultLookForNewRecording?: () => void;
};

type Input = Pick<LoadContext, "applyLoadedProject" | "applyDefaultLookForNewRecording"> & {
	/** The bench launch's project or recording; null for every other launch. */
	benchExportSource: BenchExportSource | null;
	devConfig: DevOpenRecordingConfig;
};

/** Bench launches that name a project open that project file. */
async function loadBenchProject(ctx: LoadContext, projectPath: string): Promise<void> {
	const { project } = ctx;
	const result = await window.electronAPI.openProjectFileAtPath(projectPath);
	if (!result.success || !result.project) {
		project.setError(
			`Bench export failed to load project ${projectPath}: ${result.error || result.message || "unknown error"}`,
		);
		return;
	}
	if (!(await ctx.applyLoadedProject(result.project, result.path ?? projectPath))) {
		project.setError(`Bench export could not apply project ${projectPath}`);
		return;
	}
	project.setError(null);
}

/** Makes a launch-configured recording (and its webcam, if any) the current one. */
async function registerLaunchRecording(sourcePath: string, webcamPath: string | null) {
	if (webcamPath) {
		await window.electronAPI.setCurrentRecordingSession({
			videoPath: sourcePath,
			webcamPath,
			timeOffsetMs: DEFAULT_WEBCAM_TIME_OFFSET_MS,
		});
	} else {
		await window.electronAPI.setCurrentVideoPath(sourcePath);
	}
}

/** A recording that is not a saved project: a fresh edit, waiting for auto zooms/captions if they apply. */
function unsavedRecording(ctx: LoadContext, sourcePath: string, sourceUrl: string, fresh: boolean) {
	const autoZooms = fresh && ctx.appearance.autoApplyFreshRecordingAutoZooms;
	const autoCaptions = fresh && loadAutoGenerateCaptionsPreference();
	return {
		sourcePath,
		videoUrl: sourceUrl,
		edit: { kind: "fresh" },
		awaitAutoZooms: autoZooms ? sourceUrl : null,
		awaitAutoCaptions: autoCaptions ? sourceUrl : null,
	} satisfies OpenSourceRequest;
}

/** The dev launch option opens a recording (and webcam) as if it was just recorded. */
async function loadDevRecording(
	ctx: LoadContext,
	devConfig: DevOpenRecordingConfig,
	inputPath: string,
): Promise<void> {
	const sourcePath = fromFileUrl(inputPath);
	const webcamPath = devConfig.webcamInputPath ? fromFileUrl(devConfig.webcamInputPath) : null;
	await registerLaunchRecording(sourcePath, webcamPath);
	const sourceUrl = await resolveVideoUrl(sourcePath);
	ctx.openSource({
		...unsavedRecording(ctx, sourcePath, sourceUrl, true),
		applyLook: ctx.applyDefaultLookForNewRecording,
		webcam: webcamFootage(webcamPath, DEFAULT_WEBCAM_TIME_OFFSET_MS),
		clearError: true,
	});
}

/** Bench launches without a project open their input recording with the configured webcam look. */
async function loadBenchRecording(
	ctx: LoadContext,
	recording: BenchExportRecording,
): Promise<void> {
	if (!recording.inputPath) {
		ctx.project.setError("Bench export input path is missing.");
		return;
	}
	const sourcePath = fromFileUrl(recording.inputPath);
	const webcamPath = recording.webcamInputPath ? fromFileUrl(recording.webcamInputPath) : null;
	await registerLaunchRecording(sourcePath, webcamPath);
	const sourceUrl = await resolveVideoUrl(sourcePath);
	ctx.openSource({
		...unsavedRecording(ctx, sourcePath, sourceUrl, false),
		webcam: webcamFootage(webcamPath, DEFAULT_WEBCAM_TIME_OFFSET_MS),
		clearError: true,
	});
	const { webcamSize } = recording;
	ctx.appearance.setWebcam((previous) => ({
		...previous,
		shadow: recording.webcamShadow ?? previous.shadow,
		size: webcamSize ?? previous.size,
		width: webcamSize ?? previous.width ?? previous.size,
		height: webcamSize ?? previous.height ?? previous.size,
	}));
}

/** The project file the app was opened with, if it loads. */
async function loadCurrentProjectFile(ctx: LoadContext): Promise<boolean> {
	const currentProject = await window.electronAPI.loadCurrentProjectFile();
	if (!currentProject.success || !currentProject.project) return false;
	return ctx.applyLoadedProject(currentProject.project, currentProject.path ?? null);
}

/** The recording session just finished (video, webcam and how to present it), if any. */
async function loadRecordingSession(ctx: LoadContext): Promise<boolean> {
	const sessionResult = await window.electronAPI.getCurrentRecordingSession();
	const session = sessionResult?.success ? sessionResult.session : null;
	if (!session?.videoPath) return false;
	const sourcePath = fromFileUrl(session.videoPath);
	const sourceUrl = await resolveVideoUrl(sourcePath);
	ctx.openSource({
		...unsavedRecording(ctx, sourcePath, sourceUrl, true),
		presentation: session,
		applyLook: ctx.applyDefaultLookForNewRecording,
		webcam: webcamFootage(
			session.webcamPath ?? null,
			session.timeOffsetMs ?? DEFAULT_WEBCAM_TIME_OFFSET_MS,
		),
	});
	return true;
}

/** A plain current video without a session; none opens the dashboard. */
async function loadCurrentVideo(ctx: LoadContext): Promise<void> {
	const currentVideo = await window.electronAPI.getCurrentVideoPath();
	if (!currentVideo.success || !currentVideo.path) {
		// An empty session is the normal dashboard launch, not a load failure.
		ctx.projectBrowser.open(undefined);
		return;
	}
	const sourcePath = fromFileUrl(currentVideo.path);
	ctx.openSource({
		...unsavedRecording(ctx, sourcePath, await resolveVideoUrl(sourcePath), false),
		presentation: null,
		webcam: webcamFootage(null, DEFAULT_WEBCAM_TIME_OFFSET_MS),
	});
}

/**
 * What the editor opens at launch, first match wins: a bench launch's project or input, the
 * dev recording, the current project file, the recording session, then the current video.
 */
async function loadInitialEditorSource(
	ctx: LoadContext,
	{ benchExportSource, devConfig }: Pick<Input, "benchExportSource" | "devConfig">,
): Promise<void> {
	if (benchExportSource) {
		await ("projectPath" in benchExportSource
			? loadBenchProject(ctx, benchExportSource.projectPath)
			: loadBenchRecording(ctx, benchExportSource));
		return;
	}
	if (devConfig.inputPath) {
		await loadDevRecording(ctx, devConfig, devConfig.inputPath);
		return;
	}
	if (await loadCurrentProjectFile(ctx)) return;
	if (await loadRecordingSession(ctx)) return;
	await loadCurrentVideo(ctx);
}

/**
 * Opens what the launch names (once), and keeps the webcam in step with the recording session
 * and its media URL resolved.
 */
export function useInitialEditorSource({
	benchExportSource,
	devConfig,
	applyLoadedProject,
	applyDefaultLookForNewRecording,
}: Input) {
	const project = useEditorProject();
	const appearance = useEditorAppearance();
	const { setSourceAudioFallbackRefreshKey } = useEditorTimeline();
	const { freshZoom, projectBrowser, openSource } = useEditorRefs();
	const { videoSourcePath } = project;
	const initialLoadStartedRef = useRef(false);

	useEffect(() => {
		// This effect owns launch-time hydration, once: it reads the store as it is when the
		// editor mounts. Later changes to what it reads never reload the source.
		if (initialLoadStartedRef.current) return;
		initialLoadStartedRef.current = true;

		async function loadInitialData() {
			try {
				await loadInitialEditorSource(
					{
						project,
						appearance,
						projectBrowser,
						openSource,
						applyLoadedProject,
						applyDefaultLookForNewRecording,
					},
					{ benchExportSource, devConfig },
				);
			} catch (error) {
				project.setError(`Error loading video: ${String(error)}`);
			} finally {
				project.setLoading(false);
			}
		}
		void loadInitialData();
	}, [
		project,
		appearance,
		projectBrowser,
		openSource,
		applyLoadedProject,
		applyDefaultLookForNewRecording,
		benchExportSource,
		devConfig,
	]);

	useEffect(() => {
		if (!window.electronAPI.onRecordingSessionChanged) return;
		return window.electronAPI.onRecordingSessionChanged((session) => {
			const sessionSourcePath = session?.videoPath ? fromFileUrl(session.videoPath) : null;
			const webcamPath = session?.webcamPath ? fromFileUrl(session.webcamPath) : null;
			if (!session || sessionSourcePath !== videoSourcePath) return;
			appearance.setWebcam((previous) => ({
				...previous,
				...webcamFootage(
					webcamPath,
					webcamPath
						? (session.timeOffsetMs ?? previous.timeOffsetMs)
						: DEFAULT_WEBCAM_TIME_OFFSET_MS,
				),
			}));
			setSourceAudioFallbackRefreshKey((key) => key + 1);
		});
	}, [videoSourcePath, appearance.setWebcam, setSourceAudioFallbackRefreshKey]);

	useEffect(() => {
		const sourcePath = appearance.settings.webcam.sourcePath;
		if (!sourcePath) return;
		let cancelled = false;
		void resolveWebcamVideoUrl(sourcePath).then((url) => {
			if (!cancelled && url) appearance.setResolvedWebcamVideoUrl(sourcePath, url);
		});
		return () => {
			cancelled = true;
		};
	}, [appearance.settings.webcam.sourcePath, appearance.setResolvedWebcamVideoUrl]);

	useEffect(() => {
		if (!appearance.autoApplyFreshRecordingAutoZooms) {
			freshZoom.awaitRecording(null);
		}
	}, [appearance.autoApplyFreshRecordingAutoZooms, freshZoom]);
}
