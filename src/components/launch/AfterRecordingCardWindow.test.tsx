import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AfterRecordingCardPayload } from "@/lib/afterRecording";
import AfterRecordingCardWindow from "./AfterRecordingCardWindow";

vi.mock("@/contexts/I18nContext", () => ({
	useScopedT:
		() =>
		(_key: string, fallback = "") =>
			fallback,
}));

const payload: AfterRecordingCardPayload = {
	id: 1,
	fileName: "recording-1700000000000.mp4",
	mediaUrl: "framelo-media://local/video?path=%2Ftmp%2Frecording-1700000000000.mp4",
	bytes: 12.34 * 1024 * 1024,
};

describe("AfterRecordingCardWindow", () => {
	it("shows the recording with every card action", () => {
		const html = renderToStaticMarkup(<AfterRecordingCardWindow payload={payload} />);
		expect(html).toContain("Recording saved");
		expect(html).toContain("recording-1700000000000.mp4");
		expect(html).toContain("12.3 MB");
		expect(html).toContain(`src="${payload.mediaUrl.replace(/&/g, "&amp;")}"`);
		for (const label of [
			"Quick GIF",
			"Collapse to edge",
			"Drag to share",
			'draggable="true"',
			"⌘E",
			"⌘R",
			"⌘C",
			"Close",
			"Edit",
			"Open",
			"Copy to clipboard",
			"Show in folder",
			"Delete",
		]) {
			expect(html).toContain(label);
		}
		expect(html).not.toContain("Export");
	});

	it("falls back without a preview URL", () => {
		const html = renderToStaticMarkup(
			<AfterRecordingCardWindow payload={{ ...payload, mediaUrl: null }} />,
		);
		expect(html).not.toContain("<video");
		expect(html).toContain("Preview unavailable");
	});
});

it("resumes auto-dismiss from the remaining fraction after a long hover", async () => {
	const { startDismissCountdown } = await import("../after-recording/useAutoDismissTimer");
	let frame = () => {};
	let now = 0;
	const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
	vi.stubGlobal("requestAnimationFrame", (next: () => void) => {
		frame = next;
		return 1;
	});
	const cancel = vi.fn();
	vi.stubGlobal("cancelAnimationFrame", cancel);
	try {
		const draw = vi.fn(),
			dismiss = vi.fn();
		const pause = startDismissCountdown(10_000, draw, dismiss);
		now = 3000;
		frame();
		expect(draw).toHaveBeenLastCalledWith(0.7);
		const remaining = pause();
		expect(remaining).toBe(7000);
		expect(cancel).toHaveBeenCalledOnce();
		now = 60_000;
		startDismissCountdown(remaining, draw, dismiss);
		now = 66_999;
		frame();
		expect(dismiss).not.toHaveBeenCalled();
		now = 67_000;
		frame();
		expect(draw).toHaveBeenLastCalledWith(0);
		expect(dismiss).toHaveBeenCalledOnce();
	} finally {
		clock.mockRestore();
		vi.unstubAllGlobals();
	}
});
