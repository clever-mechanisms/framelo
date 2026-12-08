import type { Span } from "dnd-timeline";
import { SpeakerX } from "@/components/ui/icons";
import type { AudioPeaksData } from "@/lib/scene/model/audioTypes";
import { cn } from "@/lib/utils";
import blockStyles from "../ItemGlass.module.css";
import { ClipFilmstrip } from "./filmstrip/ClipFilmstrip";
import AudioWaveform from "./waveform/AudioWaveform";

/** A clip's filmstrip, faded like the block at a cut, with the selection ring above it. */
export function ClipFilmstripLayer({
	fade,
	videoPath,
	span,
	sourceSpan,
	isSelected,
}: {
	fade: React.CSSProperties | undefined;
	videoPath?: string | null;
	span: Span;
	sourceSpan?: Span;
	isSelected: boolean;
}) {
	return (
		<div className="pointer-events-none absolute inset-0 rounded-[inherit]" style={fade}>
			{videoPath && (
				<ClipFilmstrip path={videoPath} span={span} sourceSpan={sourceSpan ?? span} />
			)}
			{/* The filmstrip covers the block, so the selection ring sits above it. */}
			{isSelected && <div className={blockStyles.clipSelectionRing} />}
		</div>
	);
}

/**
 * A resize grip; a clip's grips only show the handle, two clips meeting share one, and a cut
 * side has none.
 */
export function ResizeGrip({
	side,
	isClip,
	shared = false,
	cut,
}: {
	side: "left" | "right";
	isClip: boolean;
	shared?: boolean;
	cut: boolean;
}) {
	const hidden = (isClip && shared) || cut;
	return (
		<div
			className={cn(blockStyles.grip, blockStyles[side], isClip && blockStyles.clipHandle)}
			style={{
				pointerEvents: isClip ? "none" : "auto",
				display: hidden ? "none" : undefined,
			}}
			title={side === "left" ? "Resize left" : "Resize right"}
		/>
	);
}

/** An audio block's waveform and, for a muted source track, the muted overlay. */
export function AudioLayers({
	peaks = null,
	segmentSpan,
	displaySpan,
	gain = 1,
	normalize = false,
	muted = false,
}: {
	peaks?: AudioPeaksData | null;
	segmentSpan: Span;
	displaySpan: Span;
	gain?: number;
	normalize?: boolean;
	muted?: boolean;
}) {
	return (
		<>
			{peaks && (
				<AudioWaveform
					peaks={peaks}
					segmentStartMs={segmentSpan.start}
					segmentEndMs={segmentSpan.end}
					timelineStartMs={displaySpan.start}
					timelineEndMs={displaySpan.end}
					gain={gain}
					normalize={normalize}
					className="pointer-events-none absolute inset-0 size-full opacity-45"
				/>
			)}
			{/* Muted overlay for source audio track items */}
			{muted && (
				<div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-danger-soft">
					<SpeakerX className="size-3 shrink-0 text-danger" />
				</div>
			)}
		</>
	);
}
