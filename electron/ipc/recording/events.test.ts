import { describe, expect, it, vi } from "vitest";

const windows = vi.hoisted(
	() => [] as Array<{ destroyed: boolean; send: ReturnType<typeof vi.fn> }>,
);

vi.mock("electron", () => ({
	BrowserWindow: {
		getAllWindows: () =>
			windows.map((window) => ({
				isDestroyed: () => window.destroyed,
				webContents: { send: window.send },
			})),
	},
}));

import { emitRecordingLibraryChanged } from "./events";

describe("emitRecordingLibraryChanged", () => {
	it("reaches every live window, hidden ones included", () => {
		// getAllWindows lists hidden windows too (a hidden Home keeps its library open).
		windows.push(
			{ destroyed: false, send: vi.fn() },
			{ destroyed: false, send: vi.fn() },
			{ destroyed: true, send: vi.fn() },
		);
		emitRecordingLibraryChanged();
		expect(windows[0].send).toHaveBeenCalledWith("recording-library-changed");
		expect(windows[1].send).toHaveBeenCalledWith("recording-library-changed");
		expect(windows[2].send).not.toHaveBeenCalled();
	});
});
