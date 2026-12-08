import { useEffect, useMemo } from "react";
import { useI18n } from "@/contexts/I18nContext";
import {
	fromFileUrl,
	type ProjectEditorState,
	stripPersistedDevMotionBlurSettings,
} from "@/lib/project/projectPersistence";
import { stripProjectFileExtension } from "@/lib/projectFileExtension";
import type { EditTimeline } from "@/lib/scene/editTimeline";
import { sceneSettingsToProjectFields } from "@/lib/scene/sceneProjectFields";
import type { SceneSettings } from "@/lib/scene/sceneSettings";
import type { AspectRatio } from "@/utils/aspectRatioUtils";
import {
	useEditorAppearance,
	useEditorProject,
	useEditorRefs,
	useEditorTimeline,
} from "../state/editorStore";

/**
 * The editor state a project file stores: the look (scene settings and aspect ratio) and the
 * edit, in file key order (scene fields first).
 */
export function buildProjectEditorState(
	{ settings, aspectRatio }: { settings: SceneSettings; aspectRatio: AspectRatio },
	edit: EditTimeline,
): Partial<ProjectEditorState> {
	return stripPersistedDevMotionBlurSettings({
		...sceneSettingsToProjectFields(settings),
		zoomRegions: edit.zoomRegions,
		trimRegions: edit.trimRegions,
		clipRegions: edit.clipRegions,
		speedRegions: edit.speedRegions,
		annotationRegions: edit.annotationRegions,
		audioRegions: edit.audioRegions,
		autoCaptions: edit.autoCaptions,
		autoCaptionSettings: edit.autoCaptionSettings,
		aspectRatio,
		sourceAudioTrackSettingsByClip: edit.sourceAudioTrackSettingsByClip,
		defaultSourceAudioTrackSettings: edit.defaultSourceAudioTrackSettings,
		micNoiseRemoval: edit.micNoiseRemoval,
	});
}

/** The open project's source, display name and the editor state its file stores. */
export function useProjectSnapshotModel() {
	const { t } = useI18n();
	const project = useEditorProject();
	const { settings, aspectRatio } = useEditorAppearance();
	const { edit } = useEditorTimeline();
	const { projectNameInputRef } = useEditorRefs();
	const currentSourcePath = useMemo(
		() =>
			project.videoSourcePath ?? (project.videoPath ? fromFileUrl(project.videoPath) : null),
		[project.videoPath, project.videoSourcePath],
	);
	const projectDisplayName = useMemo(() => {
		const fileName = project.currentProjectPath?.split("/").pop() ?? "";
		const projectName = stripProjectFileExtension(fileName);
		return (
			(projectName === fileName ? fileName.replace(/\.[^.]+$/, "") : projectName) ||
			t("editor.project.untitled", "Untitled Project")
		);
	}, [project.currentProjectPath, t]);

	useEffect(() => {
		if (!project.isEditingProjectName) project.setProjectNameDraft(projectDisplayName);
	}, [project.isEditingProjectName, project.setProjectNameDraft, projectDisplayName]);
	useEffect(() => {
		if (!project.isEditingProjectName) return;
		const frameId = window.requestAnimationFrame(() => {
			projectNameInputRef.current?.focus();
			projectNameInputRef.current?.select();
		});
		return () => window.cancelAnimationFrame(frameId);
	}, [project.isEditingProjectName, projectNameInputRef]);

	const currentPersistedEditorState = useMemo(
		() => buildProjectEditorState({ settings, aspectRatio }, edit),
		[settings, aspectRatio, edit],
	);

	return useMemo(
		() => ({
			currentSourcePath,
			projectDisplayName,
			currentPersistedEditorState,
		}),
		[currentSourcePath, projectDisplayName, currentPersistedEditorState],
	);
}
