import type { ChildProcessWithoutNullStreams } from "node:child_process";

/** The files one native capture writes. */
export type NativeCaptureOutputs = {
	outputPath: string;
	systemAudioOutputPath: string | null;
	microphoneOutputPath: string | null;
	webcamOutputPath: string | null;
};

/** What code that reads a native capture sees of it. */
export type NativeCaptureView = {
	/** The helper reported "Recording started" and has not stopped since. */
	readonly active: boolean;
	readonly process: ChildProcessWithoutNullStreams | null;
	/** Everything the helper printed on stdout and stderr since the capture began. */
	readonly output: string;
	readonly targetPath: string | null;
	readonly systemAudioPath: string | null;
	readonly microphonePath: string | null;
};

/** Control handle passed to native capture start/stop lifecycle helpers. */
export interface NativeCaptureSessionControl extends NativeCaptureView {
	dropMicrophone(): void;
	requestStop(): void;
	reset(): void;
}
