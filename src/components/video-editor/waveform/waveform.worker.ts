import { computeChannelPeaks } from "./peakBlocks";

type WaveformWorkerRequest = {
	requestId: number;
	channels: Float32Array[];
	samples: number;
};

interface WorkerContext {
	onmessage: (e: MessageEvent<WaveformWorkerRequest>) => void;
	postMessage: (message: unknown, transfer?: Transferable[]) => void;
}

const workerScope = self as unknown as WorkerContext;

workerScope.onmessage = (e: MessageEvent<WaveformWorkerRequest>) => {
	const { requestId, channels, samples } = e.data;
	try {
		const peaks = computeChannelPeaks(channels ?? [], samples);
		workerScope.postMessage({ requestId, peaks }, [peaks.buffer]);
	} catch (err) {
		workerScope.postMessage({
			requestId,
			error: err instanceof Error ? err.message : "Unknown worker error",
		});
	}
};
