import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef } from "react";
import type { ResolvedAudioTrack } from "@/lib/exporter/audioRoutingEngine";
import { resolveMediaElementSource } from "@/lib/exporter/localMediaSource";
import {
	getAudioResourceVersionKey,
	getVersionedAudioResourceUrl,
	isAudioResourceLoadCurrent,
} from "../waveform/audioResourceVersion";
import { applyPreviewElementGain, releasePreviewElementGain } from "./previewAudioGainStage";

/** The preview audio elements of one kind of track, by id, with what each has loaded. */
export interface AudioElementPool {
	elements: Map<string, HTMLAudioElement>;
	/** Releases the resolved media source an element plays. */
	revokers: Map<string, () => void>;
	/** The resource each element was last pointed at (loaded or still loading). */
	resources: Map<string, string>;
}

/** Where the source and timeline stood at the last companion-track sync; null forces a seek. */
export type SourceSyncPointRef = RefObject<{ source: number; timeline: number } | null>;

/** The settings the companion-track elements take from the preview. */
interface SourceAudioElementOptions {
	previewVolume: number;
	isCurrentClipMuted: boolean;
	sourceAudioResourceVersion: number;
	getSourceTrackPreviewGain: (audioPath: string) => number;
	onSourceFallbackLoadError: (error: unknown) => void;
}

/** A pool that lives as long as the component. */
export function useAudioElementPool(): AudioElementPool {
	const poolRef = useRef<AudioElementPool | null>(null);
	poolRef.current ??= { elements: new Map(), revokers: new Map(), resources: new Map() };
	return poolRef.current;
}

function releaseAudioElement(pool: AudioElementPool, id: string, audio: HTMLAudioElement): void {
	audio.pause();
	releasePreviewElementGain(audio);
	audio.src = "";
	pool.revokers.get(id)?.();
	pool.revokers.delete(id);
	pool.resources.delete(id);
	pool.elements.delete(id);
}

/** Releases the elements whose track is gone. */
function releaseStaleAudioElements(pool: AudioElementPool, currentIds: Set<string>): void {
	for (const [id, audio] of pool.elements) {
		if (!currentIds.has(id)) releaseAudioElement(pool, id, audio);
	}
}

/** Stops every element, releases their sources and empties the pool. */
export function releaseAudioElementPool(pool: AudioElementPool): void {
	for (const audio of pool.elements.values()) {
		audio.pause();
		releasePreviewElementGain(audio);
		audio.src = "";
	}
	for (const revoke of pool.revokers.values()) {
		revoke();
	}
	pool.elements.clear();
	pool.revokers.clear();
	pool.resources.clear();
}

function ensureAudioElement(
	pool: AudioElementPool,
	id: string,
	crossOrigin?: "anonymous",
): HTMLAudioElement {
	let audio = pool.elements.get(id);
	if (!audio) {
		audio = new Audio();
		audio.preload = "auto";
		if (crossOrigin) audio.crossOrigin = crossOrigin;
		pool.elements.set(id, audio);
	}
	return audio;
}

/** Empties an element and marks `resource` as the one it now loads. */
function beginResourceSwap(
	pool: AudioElementPool,
	id: string,
	audio: HTMLAudioElement,
	resource: string,
): void {
	audio.pause();
	audio.src = "";
	pool.revokers.get(id)?.();
	pool.revokers.delete(id);
	pool.resources.set(id, resource);
}

async function loadUserAudioElement(
	pool: AudioElementPool,
	id: string,
	audio: HTMLAudioElement,
	path: string,
	load: { cancelled: boolean },
): Promise<void> {
	const resolved = await resolveMediaElementSource(path);
	const latestAudio = pool.elements.get(id);

	if (load.cancelled || latestAudio !== audio || pool.resources.get(id) !== path) {
		resolved.revoke();
		return;
	}

	pool.revokers.set(id, resolved.revoke);
	latestAudio.src = resolved.src;
}

/** Keeps one element per user audio region, loaded with its file and at its volume. */
export function useUserAudioElements(
	pool: AudioElementPool,
	tracks: ResolvedAudioTrack[],
	previewVolume: number,
): void {
	useEffect(() => {
		const load = { cancelled: false };
		releaseStaleAudioElements(pool, new Set(tracks.map((track) => track.id)));

		for (const track of tracks) {
			const audio = ensureAudioElement(pool, track.id, "anonymous");
			if (pool.resources.get(track.id) !== track.sourceRef.path) {
				beginResourceSwap(pool, track.id, audio, track.sourceRef.path);
				void loadUserAudioElement(pool, track.id, audio, track.sourceRef.path, load);
			}

			if (!track.fadeInMs && !track.fadeOutMs) {
				applyPreviewElementGain(audio, track.gain * previewVolume, false);
			}
		}

		return () => {
			load.cancelled = true;
		};
	}, [pool, previewVolume, tracks]);
}

/** One companion-track load: the resource version it is for and what to do when it ends. */
interface SourceAudioLoad {
	pool: AudioElementPool;
	resourceVersion: number;
	onLoaded: () => void;
	onError: (error: unknown) => void;
}

function isSourceLoadCurrent(
	pool: AudioElementPool,
	audioPath: string,
	audio: HTMLAudioElement,
	resourceKey: string,
): boolean {
	return (
		pool.elements.get(audioPath) === audio &&
		isAudioResourceLoadCurrent(pool.resources, audioPath, resourceKey)
	);
}

/**
 * Resource identity, not effect lifetime, decides staleness. Playback and fallback rerenders
 * must not cancel the only load for the current finalized sidecar version.
 */
async function loadSourceAudioElement(
	load: SourceAudioLoad,
	audioPath: string,
	audio: HTMLAudioElement,
	resourceKey: string,
): Promise<void> {
	const { pool } = load;
	try {
		const resolved = await resolveMediaElementSource(audioPath);
		if (!isSourceLoadCurrent(pool, audioPath, audio, resourceKey)) {
			resolved.revoke();
			return;
		}

		pool.revokers.set(audioPath, resolved.revoke);
		audio.src = getVersionedAudioResourceUrl(resolved.src, load.resourceVersion);
		audio.load();
		load.onLoaded();
	} catch (error) {
		if (!isSourceLoadCurrent(pool, audioPath, audio, resourceKey)) {
			return;
		}

		pool.revokers.get(audioPath)?.();
		pool.revokers.delete(audioPath);
		pool.resources.delete(audioPath);
		audio.pause();
		audio.src = "";
		load.onError(error);
	}
}

/**
 * Keeps one element per companion source track (system, mic, mixed), loaded with the current
 * version of its file and at its preview gain. A finished load forces the next sync to seek.
 */
export function useSourceAudioElements(
	pool: AudioElementPool,
	tracks: ResolvedAudioTrack[],
	options: SourceAudioElementOptions,
	lastSyncRef: SourceSyncPointRef,
	setSourceLoadVersion: Dispatch<SetStateAction<number>>,
): void {
	const {
		previewVolume,
		isCurrentClipMuted,
		sourceAudioResourceVersion,
		getSourceTrackPreviewGain,
		onSourceFallbackLoadError,
	} = options;
	useEffect(() => {
		releaseStaleAudioElements(pool, new Set(tracks.map((track) => track.sourceRef.path)));
		const load: SourceAudioLoad = {
			pool,
			resourceVersion: sourceAudioResourceVersion,
			onLoaded: () => {
				lastSyncRef.current = null;
				setSourceLoadVersion((version) => version + 1);
			},
			onError: onSourceFallbackLoadError,
		};

		for (const track of tracks) {
			const audioPath = track.sourceRef.path;
			const resourceKey = getAudioResourceVersionKey(audioPath, sourceAudioResourceVersion);
			const audio = ensureAudioElement(pool, audioPath, "anonymous");
			audio.volume = 1;
			audio.dataset.sourceAudioPath = audioPath;

			// Web Audio API createMediaElementSource breaks preservesPitch on Chromium.
			// We route directly through the HTMLAudioElement to ensure pitch preservation works
			// during speed changes. Note: this limits maximum preview volume to 1.0 (100%).
			// No AudioContext is needed; an idle one keeps the output device awake.

			if (pool.resources.get(audioPath) !== resourceKey) {
				beginResourceSwap(pool, audioPath, audio, resourceKey);
				void loadSourceAudioElement(load, audioPath, audio, resourceKey);
			}

			applyPreviewElementGain(
				audio,
				getSourceTrackPreviewGain(audioPath) * (isCurrentClipMuted ? 0 : previewVolume),
				false,
			);
		}

		if (tracks.length === 0) {
			lastSyncRef.current = null;
		}
	}, [
		getSourceTrackPreviewGain,
		isCurrentClipMuted,
		lastSyncRef,
		onSourceFallbackLoadError,
		pool,
		previewVolume,
		setSourceLoadVersion,
		sourceAudioResourceVersion,
		tracks,
	]);
}
