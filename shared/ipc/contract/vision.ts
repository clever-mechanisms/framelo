export interface VisionNormalizedRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface VisionRectangle {
	confidence: number;
	rect: VisionNormalizedRect;
}

export interface VisionTextBlock extends VisionRectangle {
	text: string;
}

export interface VisionFrameAnalysis {
	id?: string;
	timeMs: number;
	width: number;
	height: number;
	textBlocks: VisionTextBlock[];
	rectangles: VisionRectangle[];
	error?: string;
}

export interface VisionFrameInput {
	id?: string;
	timeMs: number;
	filePath?: string;
	imageDataUrl?: string;
	imageBytes?: Uint8Array;
	mimeType?: "image/png" | "image/jpeg";
}

export interface VisionAnalyzeRequest {
	requestId?: string;
	frames: VisionFrameInput[];
	fast?: boolean;
	maxRects?: number;
	maxText?: number;
	minConfidence?: number;
	timeoutMs?: number;
}

export interface VisionAnalyzeResult {
	success: boolean;
	available: boolean;
	frames: VisionFrameAnalysis[];
	canceled?: boolean;
	reason?:
		| "unsupported-platform"
		| "binary-unavailable"
		| "invalid-input"
		| "timeout"
		| "canceled"
		| "failed";
	error?: string;
}

export interface VisionInvokeContract {
	"analyze-vision-frames": { args: [request: VisionAnalyzeRequest]; result: VisionAnalyzeResult };
	"cancel-vision-analysis": {
		args: [requestId: string];
		result: { success: boolean; canceled: boolean };
	};
}
