import { Button } from "@/components/ui/button";
import {
	Pause,
	Play,
	SkipBack,
	SkipForward,
	SpeakerHigh,
	SpeakerLow,
	SpeakerX,
} from "@/components/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { useI18n } from "@/contexts/I18nContext";
import { getAspectRatioValue } from "@/utils/aspectRatioUtils";
import {
	useEditingController,
	useExportController,
	useProjectController,
} from "../controllers/editorControllers";
import {
	useEditorAppearance,
	useEditorPlayback,
	useEditorPreview,
	useEditorProject,
	useEditorRefs,
	useEditorTimeline,
	useEffectiveShowCursor,
} from "../state/editorStore";
import { PlayheadTimeLabel } from "../videoPlayback/playheadBound";
import { EditorVideoPreview } from "./EditorVideoPreview";

/** Muted, low or high speaker for the preview volume button. */
function PreviewVolumeIcon({ volume }: { volume: number }) {
	if (volume <= 0.001) return <SpeakerX className="size-4" />;
	if (volume < 0.5) return <SpeakerLow className="size-4" />;
	return <SpeakerHigh className="size-4" />;
}

function formatTime(seconds: number) {
	if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
	const mins = Math.floor(seconds / 60);
	const secs = Math.floor(seconds % 60);
	return `${mins}:${secs.toString().padStart(2, "0")}`;
}

/** The previewed recording's width over its height (16:9 until the preview has it). */
function previewSourceAspect(video: HTMLVideoElement | null | undefined): number {
	return video && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 16 / 9;
}

/**
 * The preview and its transport bar, over the editor store. `onPreviewError` takes the
 * preview's load errors (the editor retries a stale media URL once before showing one).
 */
export function EditorPreviewPanel({
	onPreviewError,
}: {
	onPreviewError: (message: string | null) => void;
}) {
	const { t } = useI18n();
	const { videoPath } = useEditorProject();
	const appearance = useEditorAppearance();
	const { aspectRatio } = appearance;
	const timeline = useEditorTimeline();
	const { isPlaying, previewVolume } = useEditorPlayback();
	const { previewVersion, duration, isPreviewReady } = useEditorPreview();
	const {
		history,
		videoPlaybackRef,
		setPreviewVolume,
		setDuration,
		setIsPreviewReady,
		setIsPlaying,
	} = useEditorRefs();
	const effectiveShowCursor = useEffectiveShowCursor();
	const projectController = useProjectController();
	const editing = useEditingController();
	const exporting = useExportController();
	const { audio, projection, playback, zoomCommands, annotationCommands, renderTimeline } =
		editing;
	const { handleSelectAnnotation } = editing;
	const { handleSaveAutoCaptionEdit } = projectController.autoCaption;
	const suspendRendering = exporting.status.shouldSuspendPreviewRendering;
	const previewAspectRatioValue = getAspectRatioValue(
		aspectRatio,
		previewSourceAspect(videoPlaybackRef.current?.video),
	);

	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col">
			<div className="flex min-h-0 flex-1 flex-col">
				<div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
					<div
						className="flex min-h-0 w-full flex-1 items-stretch px-4 py-3"
						style={{ flex: "1 1 auto", margin: 0 }}
					>
						<div
							className="editor-preview-stage flex min-h-0 min-w-0 flex-1 items-center justify-center"
							style={{ containerType: "size" }}
						>
							<div
								className="editor-preview-frame relative"
								style={{
									width: `min(100cqw, calc(100cqh * ${previewAspectRatioValue}))`,
									height: `min(100cqh, calc(100cqw / ${previewAspectRatioValue}))`,
									aspectRatio: previewAspectRatioValue,
									maxWidth: "100%",
									margin: "0 auto",
									boxSizing: "border-box",
								}}
							>
								{videoPath && !isPreviewReady && (
									<Skeleton
										aria-label="Loading preview"
										className="pointer-events-none absolute inset-0 z-20 h-full w-full rounded-xl"
									/>
								)}
								<EditorVideoPreview
									videoPath={videoPath}
									previewVersion={previewVersion}
									aspectRatio={aspectRatio}
									playbackRef={videoPlaybackRef}
									isPlaying={isPlaying}
									duration={duration}
									previewVolume={previewVolume}
									suspendRendering={suspendRendering}
									appearance={appearance}
									timeline={timeline}
									audio={audio}
									renderTimeline={renderTimeline}
									effectiveShowCursor={effectiveShowCursor}
									setDuration={setDuration}
									setIsPreviewReady={setIsPreviewReady}
									setIsPlaying={setIsPlaying}
									setError={onPreviewError}
									handlers={{
										onSelectZoom: zoomCommands.handleSelectZoom,
										onZoomFocusChange: zoomCommands.handleZoomFocusChange,
										onZoomScaleChange: zoomCommands.handleZoomScaleForId,
										onBeginZoomEditBatch: () => history.beginBatch(),
										onEditAutoCaption: handleSaveAutoCaptionEdit,
										onSelectAnnotation: handleSelectAnnotation,
										onAnnotationPositionChange:
											annotationCommands.handleAnnotationPositionChange,
										onAnnotationSizeChange:
											annotationCommands.handleAnnotationSizeChange,
									}}
								/>
							</div>
						</div>
					</div>
				</div>
			</div>

			<div className="editor-playback relative grid min-h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 px-4">
				{/* Timeline tools live in the timeline toolbar; this keeps the transport centered. */}
				<div className="editor-playback-tools" aria-hidden="true" />

				<div className="editor-playback-center z-10 flex items-center justify-center">
					<div className="pointer-events-auto flex items-center gap-1">
						{/* Both times share one size, color and m:ss format; a fixed width keeps the
						    buttons still while the current time ticks. */}
						<PlayheadTimeLabel
							className="me-1.5 min-w-9 text-right text-2xs font-medium tabular-nums text-muted"
							format={formatTime}
						/>
						<Button
							variant="ghost"
							size="icon-sm"
							title={t("editor.playback.skipBack")}
							onClick={playback.handlePreviewSkipBack}
						>
							<SkipBack className="size-4" />
						</Button>
						{/* One filled circle in both states; only the glyph changes. */}
						<Button
							variant="ghost"
							size="icon"
							className="bg-foreground text-background hover:bg-foreground/85 data-[hovered=true]:bg-foreground/85 data-[pressed=true]:bg-foreground/80"
							onClick={playback.togglePlayPause}
							title={
								isPlaying
									? t("editor.playback.pause", "Pause")
									: t("editor.playback.play", "Play")
							}
						>
							{isPlaying ? (
								<Pause className="size-4" weight="fill" />
							) : (
								<Play className="size-4 translate-x-px" weight="fill" />
							)}
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							title={t("editor.playback.skipForward")}
							onClick={playback.handlePreviewSkipForward}
						>
							<SkipForward className="size-4" />
						</Button>
						<span className="ms-1.5 min-w-9 text-2xs font-medium tabular-nums text-muted">
							{formatTime(projection.timelineDuration)}
						</span>
					</div>
				</div>

				<div className="editor-playback-volume z-10 ml-auto flex items-center">
					<Popover>
						<PopoverTrigger>
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label={t("editor.playback.volume", "Preview volume")}
								title={t("editor.playback.volume", "Preview volume")}
							>
								<PreviewVolumeIcon volume={previewVolume} />
							</Button>
						</PopoverTrigger>
						<PopoverContent
							side="top"
							sideOffset={10}
							aria-label="Preview volume"
							className="flex w-14 flex-col items-center gap-3 p-3"
						>
							<span className="text-2xs tabular-nums text-muted">
								{Math.round(previewVolume * 100)}%
							</span>
							<Slider
								aria-label={t("editor.playback.volume", "Preview volume")}
								orientation="vertical"
								min={0}
								max={1}
								step={0.01}
								value={[previewVolume]}
								onValueChange={([value]) => setPreviewVolume(value)}
								className="h-28"
							/>
						</PopoverContent>
					</Popover>
				</div>
			</div>
		</div>
	);
}
