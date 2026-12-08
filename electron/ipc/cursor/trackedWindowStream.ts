import type { WindowBounds } from "../../ipcCore/types";
import { cursorCaptureSession } from "./captureSession";
import { numericFields } from "./semanticTelemetry";

type RecorderOutput = { stream: NodeJS.ReadableStream; initialOutput: string };
let recorderOutput: (() => RecorderOutput | null) | undefined;
let detach: (() => void) | undefined;
let lastUpdate = -Infinity;

export function configureTrackedWindowStream(source: () => RecorderOutput | null) {
	recorderOutput = source;
}

export function parseWindowBoundsLine(line: string): WindowBounds | null {
	if (!line.startsWith("WINDOW_BOUNDS:")) return null;
	const values = numericFields(line.slice("WINDOW_BOUNDS:".length), 4);
	if (!values) return null;
	const [x, y, width, height] = values;
	return width > 0 && height > 0 ? { x, y, width, height } : null;
}

export function applyTrackedWindowBounds(bounds: WindowBounds, nowMs = Date.now()) {
	cursorCaptureSession.setWindowBounds(bounds);
	lastUpdate = nowMs;
}

export function streamedBoundsFresh() {
	return Date.now() - lastUpdate < 2000;
}

export function stopTrackedWindowStream() {
	detach?.();
	lastUpdate = -Infinity;
}

export function attachTrackedWindowBoundsStream(stream: NodeJS.ReadableStream, initialOutput = "") {
	stopTrackedWindowStream();
	let pending = "";
	function read(chunk: Buffer | string) {
		const lines = (pending + chunk.toString()).split(/\r?\n/);
		pending = lines.pop() ?? "";
		for (const line of lines) {
			const bounds = parseWindowBoundsLine(line);
			if (bounds) applyTrackedWindowBounds(bounds);
		}
	}
	function disconnect() {
		stream.off("data", read);
		stream.off("end", disconnect);
		stream.off("close", disconnect);
		if (detach === disconnect) {
			detach = undefined;
			lastUpdate = -Infinity;
		}
	}
	detach = disconnect;
	read(initialOutput);
	stream.on("data", read);
	stream.once("end", disconnect);
	stream.once("close", disconnect);
	return disconnect;
}

export function startTrackedWindowStream() {
	const output = recorderOutput?.();
	if (output) attachTrackedWindowBoundsStream(output.stream, output.initialOutput);
}
