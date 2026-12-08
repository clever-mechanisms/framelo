import type { CapacityWaiters } from "../capacityWaiters";
import { withFinalizationTimeout } from "../finalizationTimeout";
import type { ExportMetricsRecorder } from "./exportMetricsRecorder";
import type { ExportRunState } from "./videoExporterConfig";

const NATIVE_WRITE_BATCH_MAX_CHUNKS = 12;
const NATIVE_WRITE_BATCH_MAX_BYTES = 2 * 1024 * 1024;

function toError(error: unknown): Error {
	return error instanceof Error ? error : new Error(String(error));
}

/** What the writer asks of the native sink it writes for. */
export interface NativeChunkWriterOwner {
	/** The session writes currently go to; failures of older sessions are ignored. */
	readonly activeSessionId: string | null;
	/** Records a failed write as the native path's failure. */
	recordWriteFailure(error: Error): void;
}

/**
 * Batches encoded chunks into IPC writes to the native session and bounds how many writes are
 * in flight. A failed (or never answered) write fails the native export.
 */
export class NativeChunkWriter {
	private readonly writePromises = new Set<Promise<void>>();
	private writeError: Error | null = null;
	private pendingChunks: Uint8Array[] = [];
	private pendingBytes = 0;
	private maxWritesInFlight = 1;

	constructor(
		private readonly owner: NativeChunkWriterOwner,
		private readonly run: ExportRunState,
		private readonly metrics: ExportMetricsRecorder,
		private readonly capacity: CapacityWaiters,
	) {}

	get inFlight(): number {
		return this.writePromises.size;
	}

	get hasPendingChunks(): boolean {
		return this.pendingChunks.length > 0;
	}

	/** Whether the in-flight write limit is reached, so the next frame must wait. */
	get isFull(): boolean {
		return this.writePromises.size >= this.maxWritesInFlight;
	}

	setMaxWritesInFlight(maxWritesInFlight: number): void {
		this.maxWritesInFlight = maxWritesInFlight;
	}

	/** Drops chunks left over from an earlier session. */
	clearPending(): void {
		this.pendingChunks = [];
		this.pendingBytes = 0;
	}

	queue(sessionId: string, chunk: Uint8Array): void {
		this.pendingChunks.push(chunk);
		this.pendingBytes += chunk.byteLength;

		if (
			this.pendingChunks.length >= NATIVE_WRITE_BATCH_MAX_CHUNKS ||
			this.pendingBytes >= NATIVE_WRITE_BATCH_MAX_BYTES
		) {
			this.flush(sessionId);
		}
	}

	flush(sessionId: string): void {
		if (this.pendingChunks.length === 0) {
			return;
		}

		const chunks = this.pendingChunks;
		this.pendingChunks = [];
		this.pendingBytes = 0;
		const writePromise = window.electronAPI
			.nativeVideoExportWriteFrames(sessionId, chunks)
			.then((writeResult) => {
				if (!writeResult.success && !this.run.cancelled) {
					throw new Error(
						writeResult.error || "Failed to write H.264 chunks to native encoder",
					);
				}
			})
			.catch((error) => {
				if (!this.run.cancelled && this.owner.activeSessionId === sessionId) {
					this.recordFailure(toError(error));
				}
				throw error;
			});

		this.track(writePromise);
		this.capacity.notify();
	}

	/** Waits for the oldest write in flight; throws when it (or any write) failed. */
	async awaitOldest(): Promise<void> {
		const oldestWritePromise = this.writePromises.values().next().value;
		if (!oldestWritePromise) {
			return;
		}

		// Only reached when the in-flight write limit is hit (or while draining), so frames
		// that don't wait pay nothing. A write the helper never answers fails like any other
		// native write, which restarts the export with WebCodecs instead of hanging it.
		try {
			await withFinalizationTimeout({
				promise: oldestWritePromise,
				stage: "native frame write",
				effectiveDurationSec: this.metrics.effectiveDurationSec,
			});
		} catch (error) {
			if (!this.run.cancelled) {
				this.recordFailure(toError(error));
			}
			throw error;
		}

		if (this.writeError) {
			throw this.writeError;
		}
	}

	/** Waits for every write in flight. */
	async awaitAll(): Promise<void> {
		while (this.writePromises.size > 0) {
			await this.awaitOldest();
		}

		if (this.writeError) {
			throw this.writeError;
		}
	}

	private track(writePromise: Promise<void>): void {
		this.writePromises.add(writePromise);
		this.metrics.peakNativeWriteInFlight = Math.max(
			this.metrics.peakNativeWriteInFlight,
			this.writePromises.size,
		);

		const removeWrite = () => {
			this.writePromises.delete(writePromise);
		};
		void writePromise.then(removeWrite, removeWrite);
	}

	private recordFailure(error: Error): void {
		this.owner.recordWriteFailure(error);
		this.writeError ??= error;
	}
}
