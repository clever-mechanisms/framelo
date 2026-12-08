import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMinimalDom } from "../testing/minimalDom";
import { useRawLibrary } from "./useRawLibrary";

let dom: ReturnType<typeof installMinimalDom>;
let root: Root;
let listeners: Array<() => void>;
let files: string[];
const listRecordings = vi.fn(async () => ({
	success: true,
	value: files.map((name) => ({
		path: `/rec/${name}`,
		name,
		bytes: 1,
		createdAt: 1,
		url: `framelo-media://local/video?path=${name}`,
	})),
}));
let result: ReturnType<typeof useRawLibrary>;

function Probe({ enabled }: { enabled: boolean }) {
	result = useRawLibrary(enabled);
	return null;
}

const render = (enabled: boolean) =>
	act(async () => {
		root.render(<Probe enabled={enabled} />);
	});

beforeEach(() => {
	dom = installMinimalDom();
	listeners = [];
	files = ["recording-1.mp4", "recording-2.mp4"];
	listRecordings.mockClear();
	(window as unknown as { electronAPI: unknown }).electronAPI = {
		listRecordings,
		onRecordingLibraryChanged: (callback: () => void) => {
			listeners.push(callback);
			return () => {
				listeners = listeners.filter((entry) => entry !== callback);
			};
		},
	};
	root = createRoot(dom.container as unknown as HTMLElement);
});

afterEach(() => {
	act(() => root.unmount());
	dom.cleanup();
});

describe("useRawLibrary", () => {
	it("lists the folder again when main reports a change (a card Delete while Home is hidden)", async () => {
		await render(true);
		expect(result.entries.map((entry) => entry.name)).toEqual([
			"recording-1.mp4",
			"recording-2.mp4",
		]);
		files = ["recording-2.mp4"];
		await act(async () => {
			for (const listener of listeners) listener();
		});
		expect(listRecordings).toHaveBeenCalledTimes(2);
		expect(result.entries.map((entry) => entry.name)).toEqual(["recording-2.mp4"]);
	});

	it("only listens while the Videos library is shown", async () => {
		await render(false);
		expect(listeners).toHaveLength(0);
		await render(true);
		expect(listeners).toHaveLength(1);
		await render(false);
		expect(listeners).toHaveLength(0);
		expect(listRecordings).toHaveBeenCalledTimes(1);
	});
});
