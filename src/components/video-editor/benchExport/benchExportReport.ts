import type { ExportSettings } from "@/lib/exporter/types";
import type { ExportRunEnd, ExportRunListener, RenderedExport } from "../export/exportRun";
import { createBenchExportProgressSampler } from "./benchExportProgress";

/** Writes `<outputPath>.report.json`, which the bench harness reads once the app quits. */
export async function writeBenchExportReport(
	outputPath: string | null,
	report: Record<string, unknown>,
): Promise<void> {
	if (!outputPath || typeof window === "undefined") return;

	try {
		const reportBytes = new TextEncoder().encode(JSON.stringify(report, null, 2));
		const reportBuffer = reportBytes.buffer.slice(
			reportBytes.byteOffset,
			reportBytes.byteOffset + reportBytes.byteLength,
		);
		await window.electronAPI.writeExportedVideoToPath(
			reportBuffer,
			`${outputPath}.report.json`,
		);
	} catch (error) {
		console.error("[bench-export] Failed to write report", error);
	}
}

/** The report's `phase` and `success` for each way a run ends. */
function describeEnd(end: ExportRunEnd) {
	switch (end.outcome) {
		case "saved":
			return { success: true, phase: "saved", detail: { outputPath: end.outputPath } };
		case "save-canceled":
			return { success: false, phase: "save", detail: { error: "Save canceled" } };
		case "save-failed":
			return { success: false, phase: "save", detail: { error: end.error } };
		case "render-failed":
			return { success: false, phase: "export", detail: { error: end.error } };
		case "exception":
			return { success: false, phase: "exception", detail: { error: end.error } };
	}
}

function elapsedSince(startedAt: number): number {
	return Math.round(performance.now() - startedAt);
}

/**
 * Follows the bench's export run: samples its progress, writes the report when it ends and
 * closes the window (which quits the app), except after a dismissed save dialog.
 */
export function createBenchExportReporter(outputPath: string | null): ExportRunListener {
	let startedAt = performance.now();
	let format: ExportSettings["format"] | undefined;
	let sampler = createBenchExportProgressSampler({ startedAtMs: startedAt });
	let render: { elapsedMs: number; render: RenderedExport } | null = null;

	const reportOf = (end: ExportRunEnd) => {
		const { success, phase, detail } = describeEnd(end);
		if (end.outcome === "exception" || !render) {
			return { success, phase, format, elapsedMs: elapsedSince(startedAt), ...detail };
		}
		const { metrics, ...used } = render.render;
		return {
			success,
			phase,
			format,
			...used,
			elapsedMs: render.elapsedMs,
			...detail,
			progressSamples: sampler.samples,
			metrics,
		};
	};

	return {
		started: (settings) => {
			startedAt = performance.now();
			format = settings.format;
			sampler = createBenchExportProgressSampler({ startedAtMs: startedAt });
		},
		progress: (update) => sampler.record(update),
		rendered: (rendered) => {
			render = { elapsedMs: elapsedSince(startedAt), render: rendered };
		},
		finished: async (end) => {
			await writeBenchExportReport(outputPath, reportOf(end));
			if (end.outcome === "saved") {
				console.log(
					`[bench-export] Completed in ${elapsedSince(startedAt)}ms (${end.outputPath})`,
				);
			}
			if (end.outcome !== "save-canceled") window.close();
		},
	};
}
