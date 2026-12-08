import { openMicrophoneAnalyser } from "@/hooks/useAudioLevelMeter";

/**
 * The recorder bar's live microphone waveform: a short row of rounded bars
 * beside the mic icon. Each bar is one 125 ms slice of the input; the row steps
 * left as slices arrive. With reduced motion the bars stay put and light up
 * from the left like a level meter instead.
 *
 * Cost: every frame the HUD shows costs about 1 ms of renderer and 1 ms of GPU
 * time (it is a large transparent window), so the bar draws at most 8 frames a
 * second and none while the picture does not change (silence, pause).
 */

/** CSS px. Bars are 2 px wide with 2 px gaps: eight fit, like the icon's stroke. */
export const MIC_WAVEFORM_WIDTH = 30;
export const MIC_WAVEFORM_HEIGHT = 16;
const BAR_WIDTH = 2;
const BAR_GAP = 2;
const BAR_PITCH = BAR_WIDTH + BAR_GAP;
const MIN_BAR_HEIGHT = BAR_WIDTH;
const VISIBLE_BARS = Math.floor((MIC_WAVEFORM_WIDTH + BAR_GAP) / BAR_PITCH);
/** Bars fade out over this many px at the left edge. */
const EDGE_FADE = 8;

export const MIC_WAVEFORM_BAR_MS = 125;
/**
 * Samples per read: about 170 ms at 48 kHz, so each read covers its whole
 * slice (and a little of the one before).
 */
const ANALYSER_FFT_SIZE = 8192;

/** `latency` is a Chromium track constraint the DOM types do not list yet. */
const WAVEFORM_INPUT: MediaTrackConstraints & { latency: number } = {
	// Raw input: Chromium's gain control would change the input volume the
	// recording uses, and echo cancellation can duck other apps' audio.
	echoCancellation: false,
	noiseSuppression: false,
	autoGainControl: false,
	// Larger capture buffers (~85 ms) mean far fewer wakeups; a slice is 125 ms
	// anyway. Chromium keeps the smallest buffer any stream on the device asked
	// for, so this never slows another capture down.
	latency: 0.1,
};

/**
 * dBFS mapped onto a bar: room noise stays a still dot (no redraws), speech
 * fills most of it.
 */
const DB_FLOOR = -50;
const DB_CEILING = -12;
/** Sample peaks this close to full scale tint the bar (like the picker's meter). */
const WARNING_PEAK = 0.708; // -3 dBFS
const DANGER_PEAK = 0.99; // clipping
/** Level the reduced-motion meter drops per second after a peak. */
const METER_RELEASE_PER_SECOND = 1.5;

export type MicWaveformTone = "accent" | "warning" | "danger";

export interface MicWaveformColors {
	idle: string;
	accent: string;
	warning: string;
	danger: string;
}

export interface MicLevelReading {
	/** 0-1 on the dB scale above. */
	level: number;
	/** Largest absolute sample, 0-1. */
	peak: number;
}

export function readMicLevel(samples: Float32Array): MicLevelReading {
	let sum = 0;
	let peak = 0;
	for (const sample of samples) {
		sum += sample * sample;
		const magnitude = Math.abs(sample);
		if (magnitude > peak) peak = magnitude;
	}
	const rms = samples.length > 0 ? Math.sqrt(sum / samples.length) : 0;
	return { level: micLevelFromRms(rms), peak: Math.min(1, peak) };
}

export function micLevelFromRms(rms: number): number {
	// NaN (from a NaN sample) reads as silence too.
	if (Number.isNaN(rms) || rms <= 0) return 0;
	const db = 20 * Math.log10(rms);
	return Math.min(1, Math.max(0, (db - DB_FLOOR) / (DB_CEILING - DB_FLOOR)));
}

export function micWaveformTone(peak: number): MicWaveformTone {
	if (peak >= DANGER_PEAK) return "danger";
	if (peak >= WARNING_PEAK) return "warning";
	return "accent";
}

/** Whole px: crisp, and a quiet room does not redraw for sub-pixel changes. */
export function micBarHeight(level: number): number {
	const clamped = Math.min(1, Math.max(0, level));
	return Math.round(MIN_BAR_HEIGHT + clamped * (MIC_WAVEFORM_HEIGHT - MIN_BAR_HEIGHT));
}

interface WaveformSlice {
	level: number;
	tone: MicWaveformTone;
}

export interface MicWaveformBar {
	x: number;
	height: number;
	tone: MicWaveformTone | "idle";
	alpha: number;
}

/** The last few slices, newest first. */
export class MicWaveformHistory {
	private readonly slices: WaveformSlice[] = [];
	private lastSliceAt: number | null = null;

	add(reading: MicLevelReading, now: number) {
		if (this.lastSliceAt !== null) {
			// Slices skipped while timers did not run (a hidden window) read as silence.
			const skipped = Math.round((now - this.lastSliceAt) / MIC_WAVEFORM_BAR_MS) - 1;
			for (let index = 0; index < Math.min(skipped, VISIBLE_BARS); index++) {
				this.slices.unshift({ level: 0, tone: "accent" });
			}
		}
		this.slices.unshift({ level: reading.level, tone: micWaveformTone(reading.peak) });
		this.slices.length = Math.min(this.slices.length, VISIBLE_BARS);
		this.lastSliceAt = now;
	}

	/** The newest slice at the right edge, older ones further left. */
	bars(): MicWaveformBar[] {
		return Array.from({ length: VISIBLE_BARS }, (_, slot) => {
			const slice = this.slices[VISIBLE_BARS - 1 - slot];
			return {
				x: slotX(slot),
				height: micBarHeight(slice?.level ?? 0),
				tone: slice?.tone ?? "accent",
				alpha: edgeAlpha(slotX(slot)),
			};
		});
	}
}

/** Same picture: nothing to draw. */
export function sameMicWaveformBars(a: MicWaveformBar[] | null, b: MicWaveformBar[]): boolean {
	return (
		a !== null &&
		a.length === b.length &&
		a.every(
			(bar, index) =>
				bar.x === b[index].x &&
				bar.height === b[index].height &&
				bar.tone === b[index].tone &&
				bar.alpha === b[index].alpha,
		)
	);
}

function edgeAlpha(x: number): number {
	return Math.min(1, Math.max(0, (x + BAR_WIDTH) / EDGE_FADE));
}

/** Fixed slots, left to right. */
function slotX(slot: number): number {
	return MIC_WAVEFORM_WIDTH - BAR_WIDTH - (VISIBLE_BARS - 1 - slot) * BAR_PITCH;
}

/** The flat row of dots shown while paused or starting. */
export function idleMicWaveformBars(): MicWaveformBar[] {
	return Array.from({ length: VISIBLE_BARS }, (_, slot) => ({
		x: slotX(slot),
		height: MIN_BAR_HEIGHT,
		tone: "idle" as const,
		alpha: edgeAlpha(slotX(slot)),
	}));
}

/** Reduced motion: bars light up from the left, rising like a signal meter. */
export function micLevelMeterBars(level: number, tone: MicWaveformTone): MicWaveformBar[] {
	const lit = Math.round(Math.min(1, Math.max(0, level)) * VISIBLE_BARS);
	return Array.from({ length: VISIBLE_BARS }, (_, slot) =>
		slot < lit
			? {
					x: slotX(slot),
					height: micBarHeight((slot + 1) / VISIBLE_BARS),
					tone,
					alpha: 1,
				}
			: { x: slotX(slot), height: MIN_BAR_HEIGHT, tone: "idle" as const, alpha: 1 },
	);
}

/** Peak-hold level for the reduced-motion meter: jumps up, falls back slowly. */
export function releaseMicMeterLevel(previous: number, next: number, elapsedMs: number): number {
	return Math.max(next, previous - (METER_RELEASE_PER_SECOND * elapsedMs) / 1000);
}

export function drawMicWaveform(
	canvas: HTMLCanvasElement,
	bars: MicWaveformBar[],
	colors: MicWaveformColors,
) {
	const scale = window.devicePixelRatio || 1;
	const width = Math.round(MIC_WAVEFORM_WIDTH * scale);
	const height = Math.round(MIC_WAVEFORM_HEIGHT * scale);
	// The HUD can move to a display with another scale while recording.
	if (canvas.width !== width || canvas.height !== height) {
		canvas.width = width;
		canvas.height = height;
	}
	// A software canvas: for 30x16 px it is cheaper than a GPU one, which costs the
	// GPU process a flush on every draw.
	const context = canvas.getContext("2d", { willReadFrequently: true });
	if (!context) return;
	context.setTransform(scale, 0, 0, scale, 0, 0);
	context.clearRect(0, 0, MIC_WAVEFORM_WIDTH, MIC_WAVEFORM_HEIGHT);
	for (const bar of bars) {
		if (bar.alpha <= 0) continue;
		context.globalAlpha = bar.alpha;
		context.fillStyle = colors[bar.tone];
		context.beginPath();
		context.roundRect(
			bar.x,
			(MIC_WAVEFORM_HEIGHT - bar.height) / 2,
			BAR_WIDTH,
			bar.height,
			BAR_WIDTH / 2,
		);
		context.fill();
	}
	context.globalAlpha = 1;
}

/**
 * One live run of the waveform: opens the recording's microphone, reads a
 * slice every 125 ms and hands the bars to `render` on an animation frame, only
 * when they changed. `stop()` releases the
 * stream and AudioContext, also when it is still opening. `onUnavailable` runs
 * when the mic cannot be read (no permission, device missing or unplugged), so
 * the bar can fall back to the plain mic icon.
 */
export class MicWaveformSession {
	private stopped = false;
	private release: (() => void) | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private frame: number | null = null;

	constructor(
		private readonly options: {
			deviceId?: string;
			reducedMotion: boolean;
			render: (bars: MicWaveformBar[]) => void;
			onUnavailable: () => void;
		},
	) {}

	async start() {
		const { deviceId, onUnavailable } = this.options;
		try {
			// Recording with the mic already asked macOS for access; never prompt from here.
			const access = await window.electronAPI.getMediaAccessStatus("microphone");
			if (this.stopped) return;
			if (access && access.success && access.status !== "granted") {
				onUnavailable();
				return;
			}
			const microphone = await openMicrophoneAnalyser({
				deviceId,
				audio: WAVEFORM_INPUT,
				fftSize: ANALYSER_FFT_SIZE,
				smoothingTimeConstant: 0,
				isCancelled: () => this.stopped,
			});
			if (!microphone) return;
			this.release = microphone.release;
			const track = microphone.stream.getAudioTracks()[0];
			track?.addEventListener("ended", () => {
				if (this.stopped) return;
				this.stop();
				onUnavailable();
			});
			this.run(microphone.analyser);
		} catch (error) {
			if (this.stopped) return;
			console.warn("Microphone waveform unavailable:", error);
			onUnavailable();
		}
	}

	stop() {
		this.stopped = true;
		if (this.timer !== null) clearTimeout(this.timer);
		if (this.frame !== null) cancelAnimationFrame(this.frame);
		this.timer = null;
		this.frame = null;
		this.release?.();
		this.release = null;
	}

	private run(analyser: AnalyserNode) {
		const { reducedMotion, render } = this.options;
		const samples = new Float32Array(analyser.fftSize);
		const history = new MicWaveformHistory();
		let meterLevel = 0;
		let lastSliceAt: number | null = null;
		let shown: MicWaveformBar[] | null = null;
		// A timer, not an animation frame loop: a pending frame request alone keeps
		// the HUD producing frames.
		const slice = () => {
			this.timer = setTimeout(slice, MIC_WAVEFORM_BAR_MS);
			const now = performance.now();
			analyser.getFloatTimeDomainData(samples);
			const reading = readMicLevel(samples);
			let bars: MicWaveformBar[];
			if (reducedMotion) {
				meterLevel = releaseMicMeterLevel(
					meterLevel,
					reading.level,
					now - (lastSliceAt ?? now),
				);
				bars = micLevelMeterBars(meterLevel, micWaveformTone(reading.peak));
			} else {
				history.add(reading, now);
				bars = history.bars();
			}
			lastSliceAt = now;
			if (sameMicWaveformBars(shown, bars)) return;
			shown = bars;
			if (this.frame !== null) cancelAnimationFrame(this.frame);
			this.frame = requestAnimationFrame(() => {
				this.frame = null;
				if (!this.stopped) render(bars);
			});
		};
		slice();
	}
}
