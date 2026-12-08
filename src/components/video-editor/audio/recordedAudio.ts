import type { SourceAudioTrackMeta, SourceAudioTrackSettings } from "@/lib/scene/model/audioTypes";

const NEUTRAL = { volume: 1, normalize: false };

const RECORDED_TRACK_RANK: ReadonlyMap<string, number> = new Map([
	["mic", 0],
	["system", 1],
	["mixed", 2],
]);

/**
 * The recording's own tracks in a stable order for the Audio tab: microphone, system audio,
 * then the mixed track (videos without separate mic/system files only have that one).
 */
export function orderRecordedAudioTracks(tracks: SourceAudioTrackMeta): SourceAudioTrackMeta {
	const rank = (id: string) => RECORDED_TRACK_RANK.get(id) ?? RECORDED_TRACK_RANK.size;
	return [...tracks].sort((left, right) => rank(left.id) - rank(right.id));
}

/** Project-wide volume of one recorded track (0–1), keeping its loudness setting. */
export function setRecordedTrackVolume(
	settings: SourceAudioTrackSettings,
	trackId: string,
	volume: number,
): SourceAudioTrackSettings {
	if (!Number.isFinite(volume)) return settings;
	const current = settings[trackId] ?? NEUTRAL;
	const nextVolume = Math.max(0, Math.min(1, volume));
	if (current.volume === nextVolume && settings[trackId]) return settings;
	return { ...settings, [trackId]: { ...current, volume: nextVolume } };
}

/** "Even out loudness" applies to every recorded track at once. */
export function setRecordedTracksNormalize(
	settings: SourceAudioTrackSettings,
	trackIds: string[],
	normalize: boolean,
): SourceAudioTrackSettings {
	let next = settings;
	for (const trackId of trackIds) {
		const current = next[trackId] ?? NEUTRAL;
		if (current.normalize === normalize && next[trackId]) continue;
		next = { ...next, [trackId]: { ...current, normalize } };
	}
	return next;
}

/** On when every listed track is evened out (and there is at least one). */
export function areRecordedTracksNormalized(
	settings: SourceAudioTrackSettings,
	trackIds: string[],
): boolean {
	return (
		trackIds.length > 0 && trackIds.every((trackId) => settings[trackId]?.normalize === true)
	);
}
