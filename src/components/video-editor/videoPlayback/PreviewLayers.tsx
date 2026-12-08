import React, { useCallback } from "react";
import { getLocalMediaCrossOrigin } from "@/lib/localMediaUrl";
import type { CaptionEditTarget } from "@/lib/scene/captions/captionEditing";
import {
	CAPTION_LINE_HEIGHT,
	captionHexToRgba,
	getCaptionScaledRadius,
	getCaptionTextShadowCss,
	getCaptionWordPillMetrics,
	getCaptionWordVisualState,
} from "@/lib/scene/captions/captionStyle";
import {
	type CaptionLayout,
	type CaptionTextMetrics,
	getCaptionTextMetrics,
} from "@/lib/scene/compositor/captionLayer";
import { isWallpaperImageUrl, type WallpaperKind } from "@/lib/scene/compositor/wallpaper";
import type { AutoCaptionSettings } from "@/lib/scene/model/captions";
import type { WebcamSettings } from "@/lib/scene/sceneSettings";
import { isWebcamVisibleAtSourceTime } from "@/lib/scene/webcam/webcamSync";

// DOM layers of the editor preview around the Pixi canvas: the wallpaper behind it and
// the webcam bubble and caption above it.

export type CaptionEditSession = {
	target: CaptionEditTarget;
	draft: string;
};

/** Caption edit box size, measured from the draft text. */
export interface CaptionEditTextMetrics {
	fontSize: number;
	maxTextWidthPx: number;
	widthPx: number;
}

function getWallpaperBackgroundStyle(
	wallpaperUrl: string | null,
	wallpaperKind: WallpaperKind,
): React.CSSProperties {
	if (wallpaperKind === "image" && wallpaperUrl && isWallpaperImageUrl(wallpaperUrl)) {
		return { backgroundImage: `url(${wallpaperUrl})` };
	}
	if (wallpaperKind === "video") {
		return {};
	}
	return { background: wallpaperUrl || "" };
}

/** The scene wallpaper: a looping video, or an image, colour or gradient drawn with CSS. */
export function PreviewBackground({
	wallpaperUrl,
	wallpaperKind,
	blurPx,
	overscanPx,
	videoRef,
}: {
	wallpaperUrl: string | null;
	wallpaperKind: WallpaperKind;
	blurPx: number;
	/** Blurred layers overscan the preview so the blur never samples transparent edges. */
	overscanPx: number;
	videoRef: React.RefObject<HTMLVideoElement | null>;
}) {
	const filter = blurPx > 0 ? `blur(${blurPx}px)` : "none";
	if (wallpaperKind === "video" && wallpaperUrl) {
		return (
			<video
				key={wallpaperUrl}
				ref={videoRef}
				className="absolute object-cover"
				crossOrigin={getLocalMediaCrossOrigin(wallpaperUrl)}
				src={wallpaperUrl}
				muted
				loop
				playsInline
				style={{
					filter,
					inset: -overscanPx,
					width: `calc(100% + ${overscanPx * 2}px)`,
					height: `calc(100% + ${overscanPx * 2}px)`,
				}}
			/>
		);
	}
	return (
		<div
			className="absolute inset-0 bg-cover bg-center"
			style={{
				...getWallpaperBackgroundStyle(wallpaperUrl, wallpaperKind),
				filter,
				inset: -overscanPx,
			}}
		/>
	);
}

/**
 * The webcam bubble. The preview ticker positions and styles the bubble element itself
 * (see webcamBubbleStyle); this only decides whether it shows.
 */
export function PreviewWebcamBubble({
	webcam,
	videoPath,
	sourceTime,
	isGap,
	mediaReady,
	contentStyle,
	bubbleRef,
	bubbleInnerRef,
	videoRef,
	onMediaReady,
}: {
	webcam: WebcamSettings | undefined;
	videoPath: string | null | undefined;
	/** Source time in seconds. */
	sourceTime: number;
	isGap: boolean;
	/** The webcam media has dimensions and is synchronized with the source video. */
	mediaReady: boolean;
	contentStyle: React.CSSProperties;
	bubbleRef: React.RefObject<HTMLDivElement | null>;
	bubbleInnerRef: React.RefObject<HTMLDivElement | null>;
	videoRef: React.RefObject<HTMLVideoElement | null>;
	onMediaReady: (event: React.SyntheticEvent<HTMLVideoElement>) => void;
}) {
	if (!webcam || !videoPath) return null;
	const visible = webcam.enabled && !isGap && isWebcamVisibleAtSourceTime(webcam, sourceTime);
	return (
		<div
			ref={bubbleRef}
			data-webcam-overlay
			className="absolute"
			style={{
				display: visible ? "block" : "none",
				pointerEvents: "none",
			}}
		>
			<div ref={bubbleInnerRef} className="relative h-full w-full overflow-hidden">
				<div
					className="pointer-events-none absolute inset-0 overflow-hidden"
					style={{
						opacity: mediaReady ? 1 : 0,
						transform: webcam.mirror ? "scaleX(-1)" : undefined,
					}}
				>
					<div className="pointer-events-none absolute" style={contentStyle}>
						<video
							ref={videoRef}
							crossOrigin={getLocalMediaCrossOrigin(videoPath)}
							src={videoPath}
							className="pointer-events-none absolute inset-0 block h-full w-full object-fill"
							muted
							playsInline
							preload="auto"
							aria-hidden="true"
							onLoadedMetadata={onMediaReady}
							onLoadedData={onMediaReady}
							onCanPlay={onMediaReady}
							onSeeked={onMediaReady}
						/>
					</div>
				</div>
			</div>
		</div>
	);
}

function stopPropagation(event: React.SyntheticEvent) {
	event.stopPropagation();
}

function getCaptionEditWidthPx(layout: CaptionLayout, editMetrics: CaptionEditTextMetrics | null) {
	return (
		editMetrics?.widthPx ??
		Math.max(
			48,
			layout.visibleLines.reduce((width, line) => Math.max(width, line.width), 0),
		)
	);
}

function getCaptionTextEffectStyle(
	settings: AutoCaptionSettings,
	metrics: CaptionTextMetrics,
): React.CSSProperties {
	return {
		WebkitTextStroke:
			metrics.strokeWidthPx > 0
				? `${metrics.strokeWidthPx * 2}px ${settings.strokeColor}`
				: undefined,
		paintOrder: metrics.strokeWidthPx > 0 ? "stroke fill" : undefined,
		textShadow: settings.textShadow ? getCaptionTextShadowCss(metrics.fontSize) : undefined,
	};
}

function getCaptionPositionStyle(settings: AutoCaptionSettings): React.CSSProperties {
	if (settings.verticalPosition === "top") {
		return { top: `${settings.bottomOffset}%` };
	}
	if (settings.verticalPosition === "middle") {
		return { top: "50%", transform: "translateY(-50%)" };
	}
	return { bottom: `${settings.bottomOffset}%` };
}

function CaptionEditInput({
	layout,
	settings,
	metrics,
	editMetrics,
	draft,
	inputRef,
	onDraftChange,
	onCommit,
	onCancel,
}: {
	layout: CaptionLayout;
	settings: AutoCaptionSettings;
	metrics: CaptionTextMetrics;
	editMetrics: CaptionEditTextMetrics | null;
	draft: string;
	inputRef: React.RefObject<HTMLTextAreaElement | null>;
	onDraftChange: (draft: string) => void;
	onCommit: () => void;
	onCancel: () => void;
}) {
	const lineCount = Math.max(1, layout.visibleLines.length);
	return (
		<textarea
			ref={inputRef}
			value={draft}
			onChange={(event) => onDraftChange(event.target.value)}
			onBlur={onCommit}
			onClick={stopPropagation}
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.preventDefault();
					onCancel();
					return;
				}

				if (event.key === "Enter" && !event.shiftKey) {
					event.preventDefault();
					event.currentTarget.blur();
				}
			}}
			rows={lineCount}
			aria-label="Edit current caption"
			style={{
				display: "block",
				width: `${getCaptionEditWidthPx(layout, editMetrics)}px`,
				maxWidth: `${editMetrics?.maxTextWidthPx ?? metrics.maxTextWidthPx}px`,
				minHeight: `${
					lineCount * (editMetrics?.fontSize ?? metrics.fontSize) * CAPTION_LINE_HEIGHT
				}px`,
				resize: "none",
				border: "0",
				outline: "0",
				padding: "0",
				margin: "0",
				overflow: "hidden",
				background: "transparent",
				color: settings.textColor,
				font: "inherit",
				lineHeight: "inherit",
				textAlign: "center",
				textTransform: settings.uppercase ? "uppercase" : undefined,
				...getCaptionTextEffectStyle(settings, metrics),
			}}
		/>
	);
}

function CaptionLines({
	layout,
	settings,
	metrics,
}: {
	layout: CaptionLayout;
	settings: AutoCaptionSettings;
	metrics: CaptionTextMetrics;
}) {
	const pillMetrics = getCaptionWordPillMetrics(metrics.fontSize);
	const textEffectStyle = getCaptionTextEffectStyle(settings, metrics);

	return layout.visibleLines.map((line) => (
		<div
			key={`${layout.blockKey}-${line.startWordIndex}`}
			style={{
				display: "flex",
				justifyContent: "center",
				flexWrap: "nowrap",
				whiteSpace: "nowrap",
			}}
		>
			{line.words.map((word) => {
				const visualState = getCaptionWordVisualState(settings, word.state);

				return (
					<React.Fragment key={`${layout.blockKey}-${word.index}`}>
						{word.leadingSpace ? <span style={{ whiteSpace: "pre" }}> </span> : null}
						<span
							data-caption-word-state={word.state}
							style={{
								position: "relative",
								display: "inline-block",
								whiteSpace: "pre",
								color: visualState.color,
								opacity: visualState.opacity,
								transform:
									visualState.scale !== 1
										? `scale(${visualState.scale})`
										: undefined,
								transformOrigin: "center center",
								zIndex: visualState.isActive ? 1 : 0,
							}}
						>
							{visualState.pillBackgroundColor ? (
								<span
									aria-hidden="true"
									data-caption-word-pill
									style={{
										position: "absolute",
										inset: `${-pillMetrics.padY}px ${-pillMetrics.padX}px`,
										backgroundColor: visualState.pillBackgroundColor,
										borderRadius: `${pillMetrics.radius}px`,
										zIndex: 0,
										pointerEvents: "none",
									}}
								/>
							) : null}
							<span
								style={{
									position: "relative",
									zIndex: 1,
									...textEffectStyle,
								}}
							>
								{word.text}
							</span>
						</span>
					</React.Fragment>
				);
			})}
		</div>
	));
}

/**
 * The active auto caption, editable in place: double-click it (or press Enter or Space
 * on it) to edit the text.
 */
export function PreviewCaption({
	hidden,
	layout,
	settings,
	overlayWidth,
	editable,
	editSession,
	editMetrics,
	boxRef,
	inputRef,
	onBeginEdit,
	onCommitEdit,
	onCancelEdit,
	onDraftChange,
}: {
	hidden: boolean;
	layout: CaptionLayout | null;
	settings: AutoCaptionSettings | undefined;
	/** Width of the preview overlay, when it is mounted. */
	overlayWidth: number | undefined;
	/** Caption edits are handled (the parent passed an edit callback). */
	editable: boolean;
	editSession: CaptionEditSession | null;
	editMetrics: CaptionEditTextMetrics | null;
	boxRef: React.RefObject<HTMLElement | null>;
	inputRef: React.RefObject<HTMLTextAreaElement | null>;
	onBeginEdit: () => void;
	onCommitEdit: () => void;
	onCancelEdit: () => void;
	onDraftChange: (draft: string) => void;
}) {
	// The box is a <div> or a <button>: one callback ref fills `boxRef` for either.
	const setBox = useCallback(
		(node: HTMLElement | null) => {
			boxRef.current = node;
		},
		[boxRef],
	);
	if (hidden || !layout || !settings) return null;
	// Read at render time like before: the caption follows the overlay width.
	const metrics = getCaptionTextMetrics(settings, overlayWidth || 960);
	const isEditing = editSession !== null;
	const canStartEdit = editable && !isEditing;
	const boxClassName = "focus-visible:outline-2 focus-visible:outline-accent";
	const boxStyle: React.CSSProperties = {
		backgroundColor:
			settings.backgroundOpacity > 0
				? captionHexToRgba(settings.backgroundColor, settings.backgroundOpacity)
				: "transparent",
		fontFamily: metrics.fontFamily,
		fontSize: `${metrics.fontSize}px`,
		lineHeight: CAPTION_LINE_HEIGHT,
		textAlign: "center",
		fontWeight: metrics.fontWeight,
		textTransform: settings.uppercase ? "uppercase" : undefined,
		padding: `${metrics.padding.y}px ${metrics.padding.x}px`,
		borderRadius: `${getCaptionScaledRadius(settings.boxRadius, metrics.fontSize)}px`,
		boxSizing: "border-box",
		cursor: canStartEdit ? "text" : undefined,
		pointerEvents: editable ? "auto" : undefined,
	};
	const content = editSession ? (
		<CaptionEditInput
			layout={layout}
			settings={settings}
			metrics={metrics}
			editMetrics={editMetrics}
			draft={editSession.draft}
			inputRef={inputRef}
			onDraftChange={onDraftChange}
			onCommit={onCommitEdit}
			onCancel={onCancelEdit}
		/>
	) : (
		<CaptionLines layout={layout} settings={settings} metrics={metrics} />
	);

	// Clicks and presses stay off the overlay below (zoom focus drag). The editable box is a
	// <button>, so starting or ending an edit swaps the element (the parent re-clips it).
	let box: React.ReactNode;
	if (isEditing) {
		box = (
			<div
				ref={setBox}
				className={boxClassName}
				role="presentation"
				onClick={stopPropagation}
				onDoubleClick={stopPropagation}
				onPointerDown={stopPropagation}
				style={boxStyle}
			>
				{content}
			</div>
		);
	} else if (editable) {
		box = (
			<button
				ref={setBox}
				type="button"
				// Laid out like the <div> boxes: a full-width block, not an inline-block.
				className={`block w-full ${boxClassName}`}
				aria-label="Edit current caption"
				onClick={stopPropagation}
				onDoubleClick={(event) => {
					event.stopPropagation();
					onBeginEdit();
				}}
				onPointerDown={stopPropagation}
				onKeyDown={(event) => {
					if (event.key === "Enter" || event.key === " ") {
						event.preventDefault();
						onBeginEdit();
					}
				}}
				style={boxStyle}
			>
				{content}
			</button>
		);
	} else {
		// Without an edit callback the caption takes no pointer events (see the wrapper).
		box = (
			<div ref={setBox} className={boxClassName} style={boxStyle}>
				{content}
			</div>
		);
	}

	return (
		<div
			data-caption-position={settings.verticalPosition}
			className="absolute inset-x-0 flex justify-center"
			style={{
				...getCaptionPositionStyle(settings),
				pointerEvents: editable ? "auto" : "none",
			}}
		>
			<div
				style={{
					maxWidth: `${settings.maxWidth}%`,
					opacity: layout.opacity,
					transform: `translateY(${layout.translateY}px) scale(${layout.scale})`,
					transformOrigin: "center center",
				}}
			>
				{box}
			</div>
		</div>
	);
}
