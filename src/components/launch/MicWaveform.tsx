import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/contexts/ThemeContext";
import {
	drawMicWaveform,
	idleMicWaveformBars,
	MIC_WAVEFORM_HEIGHT,
	MIC_WAVEFORM_WIDTH,
	type MicWaveformBar,
	type MicWaveformColors,
	MicWaveformSession,
} from "./micWaveformSession";

/** Resolves color tokens to values a canvas accepts (tokens can be color-mix()). */
function resolveWaveformColors(canvas: HTMLCanvasElement): MicWaveformColors {
	const read = (token: string) => {
		canvas.style.color = `var(${token})`;
		return getComputedStyle(canvas).color;
	};
	const colors = {
		idle: read("--muted"),
		accent: read("--accent"),
		warning: read("--warning"),
		danger: read("--danger"),
	};
	canvas.style.color = "";
	return colors;
}

/**
 * The microphone's live waveform in the recording bar. `live` is false while
 * paused (a flat row of dots, mic released). It renders nothing when the mic
 * cannot be read, so the bar shows just the mic icon.
 */
export function MicWaveform({ deviceId, live }: { deviceId?: string; live: boolean }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const colorsRef = useRef<MicWaveformColors | null>(null);
	const barsRef = useRef<MicWaveformBar[]>(idleMicWaveformBars());
	// A different device may open, so a failure only sticks to the device that failed.
	const [failedDevice, setFailedDevice] = useState<string | null>(null);
	const deviceKey = deviceId ?? "";
	const unavailable = failedDevice === deviceKey;
	const reducedMotion = useReducedMotion() ?? false;
	const { theme } = useTheme();

	// Redraw the last frame in the new theme's colors (also the paused row).
	// biome-ignore lint/correctness/useExhaustiveDependencies: The theme changes the tokens; the canvas returns after a failure clears.
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		colorsRef.current = resolveWaveformColors(canvas);
		drawMicWaveform(canvas, barsRef.current, colorsRef.current);
	}, [theme, unavailable]);

	useEffect(() => {
		if (unavailable) return;
		const render = (bars: MicWaveformBar[]) => {
			barsRef.current = bars;
			const canvas = canvasRef.current;
			if (canvas && colorsRef.current) drawMicWaveform(canvas, bars, colorsRef.current);
		};
		render(idleMicWaveformBars());
		if (!live) return;
		const session = new MicWaveformSession({
			deviceId,
			reducedMotion,
			render,
			onUnavailable: () => setFailedDevice(deviceKey),
		});
		void session.start();
		return () => {
			session.stop();
			render(idleMicWaveformBars());
		};
	}, [deviceId, deviceKey, live, reducedMotion, unavailable]);

	if (unavailable) return null;
	// Decorative: the wrapper hides it from assistive tech (a canvas counts as focusable).
	return (
		<span aria-hidden="true" className="flex shrink-0">
			<canvas
				ref={canvasRef}
				data-mic-waveform={live ? "live" : "paused"}
				width={MIC_WAVEFORM_WIDTH}
				height={MIC_WAVEFORM_HEIGHT}
				style={{ width: MIC_WAVEFORM_WIDTH, height: MIC_WAVEFORM_HEIGHT }}
				// No transition: the reduced-motion clamp would otherwise turn every color read
				// above into a 0.01ms transition that still reports the previous color.
				className="shrink-0 transition-none"
			/>
		</span>
	);
}
