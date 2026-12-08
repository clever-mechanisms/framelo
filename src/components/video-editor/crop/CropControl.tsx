import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface CropRegion {
	x: number; // 0-1 normalized
	y: number; // 0-1 normalized
	width: number; // 0-1 normalized
	height: number; // 0-1 normalized
}

interface CropControlProps {
	videoElement: HTMLVideoElement | null;
	cropRegion: CropRegion;
	onCropChange: (region: CropRegion) => void;
	/** Tallest the frame may be (CSS length); it shrinks to keep the recording's aspect ratio. */
	maxHeight?: string;
}

type DragHandle = "top" | "right" | "bottom" | "left" | null;

export function CropControl({
	videoElement,
	cropRegion,
	onCropChange,
	maxHeight = "75vh",
}: CropControlProps) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const containerRef = useRef<HTMLDivElement>(null);
	const [isDragging, setIsDragging] = useState<DragHandle>(null);
	const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
	const [initialCrop, setInitialCrop] = useState<CropRegion>(cropRegion);

	// Draw only when the frame can change: media data, seeks, playback frames and
	// resizes. The canvas matches its displayed size, not the source resolution.
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!videoElement || !canvas) return;

		const ctx = canvas.getContext("2d", { alpha: false });
		if (!ctx) return;

		let isCancelled = false;
		let animationFrameId: number | null = null;
		let videoFrameCallbackId: number | null = null;

		const draw = () => {
			if (isCancelled) return;
			const dpr = window.devicePixelRatio || 1;
			const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
			const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
			if (canvas.width !== width || canvas.height !== height) {
				canvas.width = width;
				canvas.height = height;
			}
			if (videoElement.readyState >= 2) {
				ctx.drawImage(videoElement, 0, 0, width, height);
			}
		};

		const cancelPlaybackLoop = () => {
			if (animationFrameId !== null) {
				cancelAnimationFrame(animationFrameId);
				animationFrameId = null;
			}
			if (videoFrameCallbackId !== null) {
				videoElement.cancelVideoFrameCallback?.(videoFrameCallbackId);
				videoFrameCallbackId = null;
			}
		};

		const schedulePlaybackFrame = () => {
			if (isCancelled || videoElement.paused || videoElement.ended) {
				cancelPlaybackLoop();
				return;
			}
			if (typeof videoElement.requestVideoFrameCallback === "function") {
				if (videoFrameCallbackId !== null) return;
				videoFrameCallbackId = videoElement.requestVideoFrameCallback(() => {
					videoFrameCallbackId = null;
					draw();
					schedulePlaybackFrame();
				});
				return;
			}
			if (animationFrameId !== null) return;
			animationFrameId = requestAnimationFrame(() => {
				animationFrameId = null;
				draw();
				schedulePlaybackFrame();
			});
		};

		const handlePlay = () => {
			draw();
			schedulePlaybackFrame();
		};

		const frameEvents = ["loadeddata", "seeked", "timeupdate"] as const;
		for (const event of frameEvents) videoElement.addEventListener(event, draw);
		videoElement.addEventListener("play", handlePlay);
		videoElement.addEventListener("playing", handlePlay);
		videoElement.addEventListener("pause", cancelPlaybackLoop);

		const resizeObserver =
			typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => draw());
		resizeObserver?.observe(canvas);

		draw();
		schedulePlaybackFrame();

		return () => {
			isCancelled = true;
			cancelPlaybackLoop();
			for (const event of frameEvents) videoElement.removeEventListener(event, draw);
			videoElement.removeEventListener("play", handlePlay);
			videoElement.removeEventListener("playing", handlePlay);
			videoElement.removeEventListener("pause", cancelPlaybackLoop);
			resizeObserver?.disconnect();
		};
	}, [videoElement]);

	const getContainerRect = () => {
		return (
			containerRef.current?.getBoundingClientRect() || {
				width: 0,
				height: 0,
				left: 0,
				top: 0,
			}
		);
	};

	const handlePointerDown = (e: React.PointerEvent, handle: DragHandle) => {
		e.stopPropagation();
		e.preventDefault();
		const rect = getContainerRect();
		if (rect.width <= 0 || rect.height <= 0) {
			return;
		}

		setIsDragging(handle);
		setDragStart({
			x: (e.clientX - rect.left) / rect.width,
			y: (e.clientY - rect.top) / rect.height,
		});
		setInitialCrop(cropRegion);

		e.currentTarget.setPointerCapture(e.pointerId);
	};

	const handlePointerMove = (e: React.PointerEvent) => {
		if (!isDragging) return;

		const rect = getContainerRect();
		if (rect.width <= 0 || rect.height <= 0) {
			return;
		}

		const currentX = (e.clientX - rect.left) / rect.width;
		const currentY = (e.clientY - rect.top) / rect.height;
		const deltaX = currentX - dragStart.x;
		const deltaY = currentY - dragStart.y;

		let newCrop = { ...initialCrop };

		switch (isDragging) {
			case "top": {
				const newY = Math.max(0, initialCrop.y + deltaY);
				const bottom = initialCrop.y + initialCrop.height;
				newCrop.y = Math.min(newY, bottom - 0.1);
				newCrop.height = bottom - newCrop.y;
				break;
			}
			case "bottom":
				newCrop.height = Math.max(
					0.1,
					Math.min(initialCrop.height + deltaY, 1 - initialCrop.y),
				);
				break;
			case "left": {
				const newX = Math.max(0, initialCrop.x + deltaX);
				const right = initialCrop.x + initialCrop.width;
				newCrop.x = Math.min(newX, right - 0.1);
				newCrop.width = right - newCrop.x;
				break;
			}
			case "right":
				newCrop.width = Math.max(
					0.1,
					Math.min(initialCrop.width + deltaX, 1 - initialCrop.x),
				);
				break;
		}

		onCropChange(newCrop);
	};

	const handlePointerUp = (e: React.PointerEvent) => {
		if (isDragging) {
			try {
				e.currentTarget.releasePointerCapture(e.pointerId);
			} catch {
				/* Pointer capture may already be released while ending the drag. */
			}
		}
		setIsDragging(null);
	};

	const cropPixelX = cropRegion.x * 100;
	const cropPixelY = cropRegion.y * 100;
	const cropPixelWidth = cropRegion.width * 100;
	const cropPixelHeight = cropRegion.height * 100;
	const videoAspectRatio =
		videoElement?.videoWidth && videoElement.videoHeight
			? videoElement.videoWidth / videoElement.videoHeight
			: 16 / 9;
	const isVideoPortrait = videoAspectRatio < 1;
	const maxContainerWidth = isVideoPortrait ? "40vw" : "75vw";

	return (
		<div className="w-full px-2 py-1">
			<div
				ref={containerRef}
				// Square corners: the crop edges meet the frame's corners exactly.
				className="relative bg-black overflow-visible cursor-default select-none"
				style={{
					aspectRatio: videoAspectRatio,
					// Width follows from the height limit, so the frame never stretches.
					width: `min(100%, ${maxContainerWidth}, calc(${maxHeight} * ${videoAspectRatio}))`,
					margin: "0 auto",
				}}
				onPointerMove={handlePointerMove}
				onPointerUp={handlePointerUp}
				onPointerLeave={handlePointerUp}
			>
				<canvas
					ref={canvasRef}
					className="w-full h-full"
					style={{ imageRendering: "auto" }}
				/>

				<div
					className="absolute inset-0 pointer-events-none"
					style={{ transition: "none" }}
				>
					<svg
						width="100%"
						height="100%"
						className="absolute inset-0"
						style={{ transition: "none" }}
					>
						<defs>
							<mask id="cropMask">
								<rect width="100%" height="100%" fill="white" />
								<rect
									x={`${cropPixelX}%`}
									y={`${cropPixelY}%`}
									width={`${cropPixelWidth}%`}
									height={`${cropPixelHeight}%`}
									fill="black"
									style={{ transition: "none" }}
								/>
							</mask>
						</defs>
						<rect
							width="100%"
							height="100%"
							fill="black"
							fillOpacity="0.6"
							mask="url(#cropMask)"
							style={{ transition: "none" }}
						/>
					</svg>
				</div>

				{(
					[
						["top", { left: cropPixelX, top: cropPixelY, width: cropPixelWidth }],
						[
							"bottom",
							{
								left: cropPixelX,
								top: cropPixelY + cropPixelHeight,
								width: cropPixelWidth,
							},
						],
						["left", { left: cropPixelX, top: cropPixelY, height: cropPixelHeight }],
						[
							"right",
							{
								left: cropPixelX + cropPixelWidth,
								top: cropPixelY,
								height: cropPixelHeight,
							},
						],
					] as const
				).map(([edge, box]) => (
					<CropEdge
						key={edge}
						edge={edge}
						box={box}
						active={isDragging === edge}
						onPointerDown={(e) => handlePointerDown(e, edge)}
					/>
				))}
			</div>
		</div>
	);
}

/**
 * One draggable side of the crop: a 2px accent line with a white pill grip at its middle, inside
 * a 12px invisible hit area so the edge is easy to catch.
 */
function CropEdge({
	edge,
	box,
	active,
	onPointerDown,
}: {
	edge: Exclude<DragHandle, null>;
	/** Position in percent of the frame. */
	box: { left: number; top: number; width?: number; height?: number };
	active: boolean;
	onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
}) {
	const horizontal = edge === "top" || edge === "bottom";
	return (
		<div
			data-crop-edge={edge}
			className={cn(
				"group/edge pointer-events-auto absolute z-20 flex touch-none items-center justify-center",
				horizontal ? "h-3 cursor-ns-resize" : "w-3 cursor-ew-resize",
			)}
			style={{
				left: `${box.left}%`,
				top: `${box.top}%`,
				width: box.width === undefined ? undefined : `${box.width}%`,
				height: box.height === undefined ? undefined : `${box.height}%`,
				transform: horizontal ? "translateY(-50%)" : "translateX(-50%)",
				willChange: "transform",
				transition: "none",
			}}
			onPointerDown={onPointerDown}
		>
			<span
				className={cn(
					"pointer-events-none absolute bg-accent",
					horizontal ? "inset-x-0 h-0.5" : "inset-y-0 w-0.5",
				)}
			/>
			<span
				className={cn(
					// White with an accent outline: it reads on the frame and on the dialog
					// surface around it, in both themes.
					"pointer-events-none relative rounded-full bg-white shadow-[0_0_0_1.5px_var(--accent),0_1px_3px_rgb(0_0_0/0.3)] transition-transform duration-150 ease-out group-hover/edge:scale-125",
					horizontal ? "h-1.5 w-7" : "h-7 w-1.5",
					active && "scale-125",
				)}
			/>
		</div>
	);
}
