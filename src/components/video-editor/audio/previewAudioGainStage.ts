import { softLimitSample } from "@/lib/exporter/audioProcessorShared";
import {
	AUDIO_NORMALIZE_MAX_GAIN,
	AUDIO_NORMALIZE_PEAK_CEILING_LINEAR,
} from "@/lib/scene/model/audioTypes";

const PREVIEW_BOOST_THRESHOLD = 1.001;
const PREVIEW_LIMITER_THRESHOLD = 0.75;
const PREVIEW_GAIN_SMOOTHING_TIME_SEC = 0.015;
const LIMITER_CURVE_SAMPLES = 4096;

interface ElementGainStage {
	context: AudioContext;
	sourceNode: MediaElementAudioSourceNode;
	gainNode: GainNode;
	limiterNode: WaveShaperNode;
}

let sharedAudioContext: AudioContext | null = null;
let sharedLimiterCurve: Float32Array<ArrayBuffer> | null = null;
const attachedStages = new WeakMap<HTMLAudioElement, ElementGainStage>();
const activeElements = new Set<HTMLAudioElement>();

function getAudioContextConstructor(): (new () => AudioContext) | null {
	if (typeof window === "undefined") return null;
	const win = window as typeof window & { webkitAudioContext?: typeof AudioContext };
	return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function getSharedAudioContext(): AudioContext | null {
	if (sharedAudioContext && sharedAudioContext.state !== "closed") {
		return sharedAudioContext;
	}
	const AudioCtx = getAudioContextConstructor();
	if (!AudioCtx) return null;
	try {
		sharedAudioContext = new AudioCtx();
		return sharedAudioContext;
	} catch {
		return null;
	}
}

function getSoftLimiterCurve(): Float32Array<ArrayBuffer> {
	if (sharedLimiterCurve) return sharedLimiterCurve;
	const curve = new Float32Array(new ArrayBuffer(LIMITER_CURVE_SAMPLES * 4));
	for (let i = 0; i < LIMITER_CURVE_SAMPLES; i += 1) {
		const x = (i * 2) / (LIMITER_CURVE_SAMPLES - 1) - 1;
		curve[i] = softLimitSample(
			x,
			PREVIEW_LIMITER_THRESHOLD,
			AUDIO_NORMALIZE_PEAK_CEILING_LINEAR,
		);
	}
	sharedLimiterCurve = curve;
	return curve;
}

function ensureBoostStage(audio: HTMLAudioElement): ElementGainStage | null {
	const existing = attachedStages.get(audio);
	if (existing) return existing;

	const context = getSharedAudioContext();
	if (
		!context ||
		typeof context.createMediaElementSource !== "function" ||
		typeof context.createGain !== "function" ||
		typeof context.createWaveShaper !== "function"
	) {
		return null;
	}

	try {
		const sourceNode = context.createMediaElementSource(audio);
		const gainNode = context.createGain();
		const limiterNode = context.createWaveShaper();
		limiterNode.curve = getSoftLimiterCurve();
		limiterNode.oversample = "2x";

		sourceNode.connect(gainNode);
		gainNode.connect(limiterNode);
		limiterNode.connect(context.destination);

		const stage: ElementGainStage = { context, sourceNode, gainNode, limiterNode };
		attachedStages.set(audio, stage);
		activeElements.add(audio);
		return stage;
	} catch {
		return null;
	}
}

function setGainParamValue(gainNode: GainNode, value: number, smooth: boolean): void {
	const param = gainNode.gain;
	const now = gainNode.context.currentTime;
	if (smooth && typeof param.setTargetAtTime === "function") {
		param.setTargetAtTime(value, now, PREVIEW_GAIN_SMOOTHING_TIME_SEC);
		return;
	}
	if (typeof param.setValueAtTime === "function") {
		param.setValueAtTime(value, now);
		return;
	}
	param.value = value;
}

/**
 * Applies `gain` (potentially > 1.0 when loudness normalization boosts a quiet track)
 * to a preview `HTMLAudioElement`. Stays on direct `audio.volume` while `gain <= 1.0`
 * (avoiding AudioContext wakeups and Chromium `preservesPitch` issues), and lazily attaches
 * a `GainNode -> WaveShaperNode (-1 dBFS soft limiter)` only when boost > 1.0 is needed.
 */
export function applyPreviewElementGain(
	audio: HTMLAudioElement,
	gain: number,
	isActivePlayback = false,
): void {
	const safeGain = Number.isFinite(gain)
		? Math.max(0, Math.min(AUDIO_NORMALIZE_MAX_GAIN, gain))
		: 1;
	const existingStage = attachedStages.get(audio);

	if (existingStage) {
		audio.volume = 1;
		setGainParamValue(existingStage.gainNode, safeGain, isActivePlayback);
		if (isActivePlayback && existingStage.context.state === "suspended") {
			void existingStage.context.resume().catch(() => undefined);
		}
		return;
	}

	if (safeGain > PREVIEW_BOOST_THRESHOLD) {
		const stage = ensureBoostStage(audio);
		if (stage) {
			audio.volume = 1;
			setGainParamValue(stage.gainNode, safeGain, false);
			if (isActivePlayback && stage.context.state === "suspended") {
				void stage.context.resume().catch(() => undefined);
			}
			return;
		}
	}

	audio.volume = Math.max(0, Math.min(1, safeGain));
}

/** Releases any WebAudio boost stage attached to `audio` and suspends an idle context. */
export function releasePreviewElementGain(audio: HTMLAudioElement): void {
	const stage = attachedStages.get(audio);
	if (!stage) return;

	try {
		stage.sourceNode.disconnect();
		stage.gainNode.disconnect();
		stage.limiterNode.disconnect();
	} catch {
		// Already disconnected
	}
	attachedStages.delete(audio);
	activeElements.delete(audio);

	if (activeElements.size === 0 && sharedAudioContext?.state === "running") {
		void sharedAudioContext.suspend().catch(() => undefined);
	}
}
