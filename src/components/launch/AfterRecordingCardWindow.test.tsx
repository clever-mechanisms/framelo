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
