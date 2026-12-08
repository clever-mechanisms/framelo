import type { ExportRenderBackend } from "./types";

export function getDefaultExportRenderBackend(): ExportRenderBackend {
	return "webgl";
}
