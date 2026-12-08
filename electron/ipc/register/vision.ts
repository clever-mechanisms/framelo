import * as ipc from "../../ipcCore/typedIpc";
import { resolveApprovedLocalMediaPath } from "../project/manager";
import { analyzeVisionFrames, cancelVisionAnalysis } from "../zoom/visionAnalyze";

export function registerVisionHandlers() {
	ipc.handle("analyze-vision-frames", (_, request) =>
		analyzeVisionFrames(request, { resolveFile: resolveApprovedLocalMediaPath }),
	);
	ipc.handle("cancel-vision-analysis", (_, requestId) => cancelVisionAnalysis(requestId));
}
