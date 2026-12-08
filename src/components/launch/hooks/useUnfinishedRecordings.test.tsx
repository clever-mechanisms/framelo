import { beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() =>
	Object.assign(vi.fn(), {
		info: vi.fn(),
		warning: vi.fn(),
		error: vi.fn(),
		dismiss: vi.fn(),
	}),
);
vi.mock("@/components/ui/toast", () => ({ toast }));
vi.mock("@/contexts/I18nContext", () => ({ useI18n: vi.fn(), useScopedT: vi.fn() }));

import { formatRecordingSize, offerUnfinishedRecordings } from "./useUnfinishedRecordings";

const t = (key: string, _fallback?: string, vars?: Record<string, string | number>) =>
	vars ? `${key} ${JSON.stringify(vars)}` : key;
const formatDate = (time: number) => `date:${time}`;

function api(recordings: Array<{ videoPath: string; recoverable: boolean }>) {
	return {
		listUnfinishedRecordings: vi.fn(async () => ({
			success: true,
			recordings: recordings.map((entry) => ({
				...entry,
				startedAt: 1000,
				bytes: 5 * 1024 * 1024,
			})),
		})),
		recoverUnfinishedRecording: vi.fn(async (videoPath: string) => ({
			success: true,
			path: videoPath,
		})),
		discardUnfinishedRecording: vi.fn(async () => ({ success: true })),
		setCurrentVideoPath: vi.fn(async () => ({ success: true })),
		switchToEditor: vi.fn(async () => undefined),
	};
}

type Prompt = {
	description: string;
	action: { label: string; onClick: () => void };
	secondaryAction?: { label: string; onClick: () => void };
	actionPlacement?: "below";
	id: string;
	duration: number;
};
const prompt = (call: number) => toast.warning.mock.calls[call][1] as Prompt;

beforeEach(() => {
	vi.clearAllMocks();
});

describe("offerUnfinishedRecordings", () => {
	it("formats sizes like the update toast", () => {
		expect(formatRecordingSize(5 * 1024 * 1024)).toBe("5.0 MB");
		expect(formatRecordingSize(250 * 1024 * 1024)).toBe("250 MB");
		expect(formatRecordingSize(3.5 * 1024 * 1024 * 1024)).toBe("3.5 GB");
	});

	it("offers each recording until it is handled", async () => {
		const electron = api([
			{ videoPath: "/rec/recording-2.mp4", recoverable: true },
			{ videoPath: "/rec/recording-1.mp4", recoverable: false },
		]);
		await offerUnfinishedRecordings(electron, t, formatDate);

		expect(toast.warning).toHaveBeenCalledTimes(2);
		expect(toast.warning.mock.calls[0][0]).toBe("unfinishedRecording.title");
		expect(prompt(0)).toMatchObject({
			id: "unfinished-recording:/rec/recording-2.mp4",
			duration: Infinity,
			description: 'unfinishedRecording.description {"date":"date:1000","size":"5.0 MB"}',
			action: { label: "unfinishedRecording.recover" },
			secondaryAction: { label: "unfinishedRecording.discard" },
		});
		// Nothing to recover: Discard is the only choice.
		expect(prompt(1).action.label).toBe("unfinishedRecording.discard");
		expect(prompt(1).secondaryAction).toBeUndefined();
		// Its lone action sits in the same row under the description as the pair above it.
		expect(prompt(1).actionPlacement).toBe("below");
		expect(prompt(1).description).toContain("unfinishedRecording.unrecoverable");
	});

	it("recovers a recording and opens it in the editor", async () => {
		const electron = api([{ videoPath: "/rec/recording-1.mp4", recoverable: true }]);
		await offerUnfinishedRecordings(electron, t, formatDate);
		prompt(0).action.onClick();

		await vi.waitFor(() => expect(electron.switchToEditor).toHaveBeenCalled());
		expect(electron.recoverUnfinishedRecording).toHaveBeenCalledWith("/rec/recording-1.mp4");
		expect(electron.setCurrentVideoPath).toHaveBeenCalledWith("/rec/recording-1.mp4");
		expect(toast.info).toHaveBeenCalledWith("unfinishedRecording.recovering", {
			id: "unfinished-recording:/rec/recording-1.mp4",
			duration: Infinity,
		});
		expect(toast.dismiss).toHaveBeenCalledWith("unfinished-recording:/rec/recording-1.mp4");
	});

	it("reports a failed recovery in the same prompt and does not open the editor", async () => {
		const electron = api([{ videoPath: "/rec/recording-1.mp4", recoverable: true }]);
		electron.recoverUnfinishedRecording.mockResolvedValueOnce({
			success: false,
			error: "broken",
		} as never);
		await offerUnfinishedRecordings(electron, t, formatDate);
		prompt(0).action.onClick();

		await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
		expect(toast.error).toHaveBeenCalledWith("unfinishedRecording.recoverFailed", {
			id: "unfinished-recording:/rec/recording-1.mp4",
			description: "broken",
		});
		expect(electron.switchToEditor).not.toHaveBeenCalled();
	});

	it("discards a recording from its prompt", async () => {
		const electron = api([{ videoPath: "/rec/recording-1.mp4", recoverable: true }]);
		await offerUnfinishedRecordings(electron, t, formatDate);
		prompt(0).secondaryAction?.onClick();

		await vi.waitFor(() =>
			expect(toast.dismiss).toHaveBeenCalledWith("unfinished-recording:/rec/recording-1.mp4"),
		);
		expect(electron.discardUnfinishedRecording).toHaveBeenCalledWith("/rec/recording-1.mp4");
		expect(electron.recoverUnfinishedRecording).not.toHaveBeenCalled();
	});

	it("shows nothing when the scan fails", async () => {
		const electron = api([]);
		electron.listUnfinishedRecordings.mockResolvedValueOnce({
			success: false,
			recordings: [],
		});
		await offerUnfinishedRecordings(electron, t, formatDate);
		expect(toast.warning).not.toHaveBeenCalled();
	});
});
