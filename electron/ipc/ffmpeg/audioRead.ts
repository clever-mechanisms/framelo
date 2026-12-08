import type { ChildProcess } from "node:child_process";

/** What ffmpeg prints when `-map 0:a:0` finds no audio stream in the input. */
const NO_AUDIO_STREAM_PATTERN = /matches no streams|does not contain any stream/i;

/**
 * Settles an ffmpeg run that reads a file's first audio track: kills it after `timeoutMs`,
 * rejects on a spawn error or a failed exit (with ffmpeg's stderr, its last `stderrTail`
 * characters when set), resolves null when the file has no audio track, and otherwise
 * resolves with `onSuccess()`.
 */
export function settleFfmpegAudioRead<T>(
	child: ChildProcess,
	settle: {
		timeoutMs: number;
		timeoutMessage: string;
		readStderr: () => string;
		stderrTail?: number;
		onSuccess: () => T;
		resolve: (value: T | null) => void;
		reject: (error: Error) => void;
	},
): void {
	const timer = setTimeout(() => {
		child.kill("SIGKILL");
		settle.reject(new Error(settle.timeoutMessage));
	}, settle.timeoutMs);

	child.on("error", (error) => {
		clearTimeout(timer);
		settle.reject(error);
	});
	child.on("close", (code) => {
		clearTimeout(timer);
		if (code !== 0) {
			const stderr = settle.readStderr();
			// No audio stream is a normal outcome for silent recordings.
			if (NO_AUDIO_STREAM_PATTERN.test(stderr)) {
				settle.resolve(null);
				return;
			}
			const message = settle.stderrTail
				? stderr.trim().slice(-settle.stderrTail)
				: stderr.trim();
			settle.reject(new Error(message || `ffmpeg exited with code ${code}`));
			return;
		}
		settle.resolve(settle.onSuccess());
	});
}
