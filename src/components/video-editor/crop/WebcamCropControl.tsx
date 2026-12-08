import { useId } from "react";
import { getLocalMediaCrossOrigin } from "@/lib/localMediaUrl";
import type { CropRegion } from "@/lib/scene/model/framing";
import { normalizeWebcamCropRegion } from "@/lib/scene/webcam/webcamOverlay";
import { cn } from "@/lib/utils";
import { useWebcamCropDrag } from "./useWebcamCropDrag";
import { type PreviewFrame, useWebcamCropPreview } from "./useWebcamCropPreview";
import { type CropHandle, flipCropHorizontally, MIN_CROP_SIZE } from "./webcamCropGeometry";

const HANDLE_LABELS: Record<CropHandle, string> = {
	move: "Move webcam crop",
	nw: "Resize webcam crop from top left",
	ne: "Resize webcam crop from top right",
	sw: "Resize webcam crop from bottom left",
	se: "Resize webcam crop from bottom right",
};

interface WebcamCropControlProps {
	cropRegion: CropRegion;
	mirrored?: boolean;
	previewSrc?: string | null;
	previewCurrentTime?: number;
	previewPlaying?: boolean;
	previewTimeOffsetMs?: number | null;
	onCropChange: (cropRegion: CropRegion, previewFrame?: PreviewFrame | null) => void;
}

const RESIZE_HANDLES: Array<{
	handle: Exclude<CropHandle, "move">;
	className: string;
	cursorClassName: string;
}> = [
	{
		handle: "nw",
		className: "left-0 top-0 -translate-x-1/2 -translate-y-1/2",
		cursorClassName: "cursor-nwse-resize",
	},
	{
		handle: "ne",
		className: "right-0 top-0 translate-x-1/2 -translate-y-1/2",
		cursorClassName: "cursor-nesw-resize",
	},
	{
		handle: "se",
		className: "bottom-0 right-0 translate-x-1/2 translate-y-1/2",
		cursorClassName: "cursor-nwse-resize",
	},
	{
		handle: "sw",
		className: "bottom-0 left-0 -translate-x-1/2 translate-y-1/2",
		cursorClassName: "cursor-nesw-resize",
	},
];

export function WebcamCropControl({
	cropRegion,
	mirrored = false,
	previewSrc = null,
	previewCurrentTime = 0,
	previewPlaying = false,
	previewTimeOffsetMs = 0,
	onCropChange,
}: WebcamCropControlProps) {
	const maskId = `webcam-crop-mask-${useId().replaceAll(":", "")}`;
	const {
		previewVideoRef,
		previewFrame,
		hasPreviewFrame,
		previewSynchronized,
		previewAspectRatio,
		handlePreviewFrameReady,
	} = useWebcamCropPreview({
		previewSrc,
		previewCurrentTime,
		previewPlaying,
		previewTimeOffsetMs,
	});
	const sourceCrop = normalizeWebcamCropRegion(cropRegion);
	const {
		containerRef,
		crop,
		activeHandle,
		setActiveHandle,
		handlePointerDown,
		handlePointerMove,
		endDrag,
		handleKeyboardAdjust,
	} = useWebcamCropDrag({
		visualCrop: mirrored ? flipCropHorizontally(sourceCrop) : sourceCrop,
		mirrored,
		previewFrame,
		onCropChange,
	});
	const cropLeft = crop.x * 100;
	const cropTop = crop.y * 100;
	const cropWidth = crop.width * 100;
	const cropHeight = crop.height * 100;
	return (
		<div
			ref={containerRef}
			className="relative w-full touch-none select-none overflow-hidden rounded-lg border border-separator bg-editor-dialog-alt"
			style={{ aspectRatio: previewAspectRatio }}
			onPointerMove={handlePointerMove}
			onPointerUp={endDrag}
			onPointerCancel={endDrag}
		>
			{previewSrc ? (
				<video
					ref={previewVideoRef}
					crossOrigin={getLocalMediaCrossOrigin(previewSrc)}
					src={previewSrc}
					className="pointer-events-none absolute inset-0 block h-full w-full object-fill"
					style={{
						opacity: hasPreviewFrame && previewSynchronized ? 1 : 0,
						transform: mirrored ? "scaleX(-1)" : undefined,
					}}
					muted
					playsInline
					preload="auto"
					tabIndex={-1}
					aria-hidden="true"
					onLoadedMetadata={handlePreviewFrameReady}
					onLoadedData={handlePreviewFrameReady}
					onCanPlay={handlePreviewFrameReady}
					onSeeked={handlePreviewFrameReady}
				/>
			) : null}
			<div
				className={cn(
					"absolute inset-0 bg-editor-dialog-alt transition-opacity",
					previewSrc && hasPreviewFrame ? "opacity-0" : "opacity-100",
				)}
			/>

			<svg className="pointer-events-none absolute inset-0 h-full w-full">
				<defs>
					<mask id={maskId}>
						<rect width="100%" height="100%" fill="white" />
						<rect
							x={`${cropLeft}%`}
							y={`${cropTop}%`}
							width={`${cropWidth}%`}
							height={`${cropHeight}%`}
							fill="black"
						/>
					</mask>
				</defs>
				<rect
					width="100%"
					height="100%"
					fill="black"
					fillOpacity="0.58"
					mask={`url(#${maskId})`}
				/>
			</svg>

			<div
				className="absolute border border-white shadow-[0_0_0_1px_var(--accent),0_8px_24px_rgba(0,0,0,0.25)]"
				style={{
					left: `${cropLeft}%`,
					top: `${cropTop}%`,
					width: `${cropWidth}%`,
					height: `${cropHeight}%`,
				}}
			>
				{/* The whole crop area is the move handle; the corner handles sit above it. */}
				<button
					type="button"
					className={cn(
						"absolute inset-0 block appearance-none border-0 bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2",
						activeHandle === "move" ? "cursor-grabbing" : "cursor-move",
					)}
					aria-label={HANDLE_LABELS.move}
					onPointerDown={(event) => handlePointerDown(event, "move")}
					onFocus={() => setActiveHandle("move")}
					onBlur={() => setActiveHandle(null)}
					onKeyDown={(event) => handleKeyboardAdjust(event, "move")}
				/>
				<div className="pointer-events-none absolute left-1/3 top-0 h-full w-px bg-white/45" />
				<div className="pointer-events-none absolute left-2/3 top-0 h-full w-px bg-white/45" />
				<div className="pointer-events-none absolute left-0 top-1/3 h-px w-full bg-white/45" />
				<div className="pointer-events-none absolute left-0 top-2/3 h-px w-full bg-white/45" />

				{RESIZE_HANDLES.map((handle) => (
					<div
						key={handle.handle}
						role="slider"
						tabIndex={0}
						aria-label={HANDLE_LABELS[handle.handle]}
						aria-valuemin={Math.round(MIN_CROP_SIZE * 100)}
						aria-valuemax={100}
						aria-valuenow={Math.round(crop.width * 100)}
						aria-valuetext={`${Math.round(crop.width * 100)}%`}
						className={cn(
							"absolute z-10 size-3.5 rounded-sm border-2 border-white bg-accent shadow-[0_0_0_0.5px_rgb(0_0_0/0.25),0_1px_3px_rgb(0_0_0/0.35)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2",
							handle.className,
							handle.cursorClassName,
							activeHandle === handle.handle && "scale-110",
						)}
						onPointerDown={(event) => handlePointerDown(event, handle.handle)}
						onFocus={() => setActiveHandle(handle.handle)}
						onBlur={() => setActiveHandle(null)}
						onKeyDown={(event) => handleKeyboardAdjust(event, handle.handle)}
					/>
				))}
			</div>
		</div>
	);
}
