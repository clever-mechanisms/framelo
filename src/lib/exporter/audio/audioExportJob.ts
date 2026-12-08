/**
 * One audio export run: its cancellation and progress (0..1), shared by the parts that do the
 * work (decode source, offline mixer, AAC transcoder).
 */
export class AudioExportJob {
	cancelled = false;

	constructor(readonly onProgress?: (progress: number) => void) {}

	cancel(): void {
		this.cancelled = true;
	}
}
