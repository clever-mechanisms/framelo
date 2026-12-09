import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type {
	EditorialAiZoomRunSummary,
	UseEditorialAiZoomParams,
} from "../hooks/useEditorialAiZoom";
import { ConnectedZoomTab } from "./ConnectedZoomTab";

const mocks = vi.hoisted(() => ({
	update: vi.fn(),
	toastSuccess: vi.fn(),
	toastWarning: vi.fn(),
	toastInfo: vi.fn(),
	editorialParams: null as UseEditorialAiZoomParams | null,
}));

vi.mock("@/components/ui/toast", () => ({
	toast: {
		success: mocks.toastSuccess,
		warning: mocks.toastWarning,
		info: mocks.toastInfo,
	},
}));
vi.mock("@/contexts/I18nContext", () => ({
	useScopedT:
		() =>
		(_key: string, fallback = "") =>
			fallback,
}));
vi.mock("../state/editorStore", () => ({
	useEditorTimeline: () => ({ edit: { clipRegions: [], zoomRegions: [] }, update: mocks.update }),
	useEditorProject: () => ({ videoPath: "/demo.mp4", videoSourcePath: "/demo.mp4" }),
	useEditorRefs: () => ({ timelineRef: { current: null }, videoPlaybackRef: { current: null } }),
}));
vi.mock("../controllers/editorControllers", () => ({
	useEditingController: () => ({
		cursor: { normalizedCursorTelemetry: [] },
		projection: {
			timelineDuration: 10,
			effectiveCaptionRegions: [],
			mapTimelineTimeToSourceTime: (ms: number) => ms,
		},
	}),
}));
vi.mock("../hooks/useEditorialAiZoom", () => ({
	useEditorialAiZoom: (params: UseEditorialAiZoomParams) => {
		mocks.editorialParams = params;
		return { runEditorialAiZoom: vi.fn(), isAnalyzing: false };
	},
}));
vi.mock("./ZoomTab", () => ({
	ZoomTab: () => null,
}));

beforeEach(() => {
	vi.clearAllMocks();
	mocks.editorialParams = null;
});

function summaryWith(visionAvailable: boolean, visionReason?: string): EditorialAiZoomRunSummary {
	return {
		totalRegions: 1,
		speechPacedCount: 1,
		deicticBoostedCount: 0,
		ocrMatchedCount: 0,
		edgeSnappedCount: 0,
		createdFromSpeechCount: 0,
		visionFramesUsed: 0,
		regions: [],
		visionAvailable,
		visionReason,
	};
}

it("surfaces a warning toast on Vision timeout or failure even when visionAvailable is true", () => {
	renderToStaticMarkup(<ConnectedZoomTab />);
	const onApply = mocks.editorialParams?.onApplyZoomRegions;
	expect(onApply).toBeTypeOf("function");

	onApply?.([], summaryWith(true, "timeout"));
	expect(mocks.toastWarning).toHaveBeenCalledTimes(1);
	expect(mocks.toastInfo).not.toHaveBeenCalled();

	onApply?.([], summaryWith(true, "failed"));
	expect(mocks.toastWarning).toHaveBeenCalledTimes(2);

	onApply?.([], summaryWith(false, "unsupported-platform"));
	expect(mocks.toastInfo).toHaveBeenCalledTimes(1);

	mocks.toastWarning.mockClear();
	mocks.toastInfo.mockClear();
	onApply?.([], summaryWith(true));
	expect(mocks.toastWarning).not.toHaveBeenCalled();
	expect(mocks.toastInfo).not.toHaveBeenCalled();
});
