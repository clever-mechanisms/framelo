import type { MouseEvent } from "react";
import type { useScopedT } from "../../contexts/I18nContext";
import {
	getWebcamPreviewBorderRadius,
	WEBCAM_PREVIEW_RESIZE_HANDLES,
} from "./floatingWebcamPreview";
import type { useWebcamPreviewOverlay } from "./hooks/useWebcamPreviewOverlay";
import styles from "./LaunchWindow.module.css";

const MIRRORED_VIDEO_STYLE = { transform: "scaleX(-1)" };

/** The floating webcam preview shown while recording: dragged, and resized from its corners. */
export function RecordingWebcamPreview({
	preview,
	onPointerEnter,
	onPointerLeave,
	t,
}: {
	preview: ReturnType<typeof useWebcamPreviewOverlay>;
	onPointerEnter: () => void;
	onPointerLeave: (event: MouseEvent<HTMLDivElement>) => void;
	t: ReturnType<typeof useScopedT>;
}) {
	const { webcamPreviewAppearance, webcamPreviewSize, webcamPreviewOffset } = preview;
	return (
		<div
			ref={preview.recordingWebcamPreviewContainerRef}
			className={`${styles.recordingWebcamPreview} ${styles.electronNoDrag} launch-theme pointer-events-auto`}
			data-hud-interactive
			data-shape={webcamPreviewAppearance.shape}
			title={t("recording.camera")}
			style={{
				transform: `translate(${webcamPreviewOffset.x}px, ${webcamPreviewOffset.y}px)`,
				width: webcamPreviewSize.width,
				height: webcamPreviewSize.height,
				borderRadius: getWebcamPreviewBorderRadius(
					webcamPreviewAppearance.shape,
					webcamPreviewSize,
				),
			}}
			onPointerEnter={onPointerEnter}
			onPointerLeave={onPointerLeave}
			onPointerDown={preview.handleWebcamPreviewPointerDown}
			onPointerMove={preview.handleWebcamPreviewPointerMove}
			onPointerUp={preview.handleWebcamPreviewPointerUp}
			onPointerCancel={preview.handleWebcamPreviewPointerUp}
		>
			<video
				ref={preview.setRecordingWebcamPreviewNode}
				className={styles.recordingWebcamPreviewVideo}
				muted
				playsInline
				style={webcamPreviewAppearance.mirrored ? MIRRORED_VIDEO_STYLE : undefined}
			/>
			{WEBCAM_PREVIEW_RESIZE_HANDLES.map((handle) => (
				<div
					key={handle}
					data-resize-handle={handle}
					className={styles.recordingWebcamPreviewResizeHandle}
					onPointerDown={preview.handleWebcamPreviewResizePointerDown}
					onPointerMove={preview.handleWebcamPreviewResizePointerMove}
					onPointerUp={preview.handleWebcamPreviewResizePointerUp}
					onPointerCancel={preview.handleWebcamPreviewResizePointerUp}
				/>
			))}
		</div>
	);
}
