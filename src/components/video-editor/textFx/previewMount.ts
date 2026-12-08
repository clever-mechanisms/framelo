import { isAnnotationActiveAtTime } from "@/lib/scene/frame/annotationVisibility";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { usesTextFx } from "@/lib/scene/textFx/textFx";
import { PLAYBACK_TIME_COMMIT_INTERVAL_MS } from "../videoPlayback/playbackTimeThrottle";

/**
 * While the editor plays, React only sees the playhead every ~50 ms, so an
 * annotation mounts up to one commit after its start. Animated text mounts this
 * much early (drawing nothing until its start) so its canvas, which follows the
 * per-frame playhead channel, plays the enter edge from the first frame.
 */
export const ANIMATED_TEXT_PLAYBACK_LEAD_MS = PLAYBACK_TIME_COMMIT_INTERVAL_MS * 2;

/** Whether the preview mounts an annotation's overlay at the committed playhead. */
export function isAnnotationMountedInPreview(
	annotation: Pick<AnnotationRegion, "type" | "textFx" | "startMs" | "endMs">,
	timeMs: number,
	isPlaying: boolean,
): boolean {
	if (isAnnotationActiveAtTime(annotation, timeMs)) return true;
	return (
		isPlaying &&
		usesTextFx(annotation) &&
		annotation.startMs > timeMs &&
		annotation.startMs - timeMs <= ANIMATED_TEXT_PLAYBACK_LEAD_MS
	);
}
