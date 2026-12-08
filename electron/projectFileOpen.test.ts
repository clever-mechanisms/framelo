import { describe, expect, it, vi } from "vitest";
import { PROJECT_FILE_EXTENSIONS } from "../src/lib/projectFileExtension";
import {
	createProjectFileOpenQueue,
	findProjectFileArg,
	isProjectFileArg,
} from "./projectFileOpen";

const EXTENSIONS = PROJECT_FILE_EXTENSIONS;

describe("isProjectFileArg", () => {
	it("matches project extensions case-insensitively", () => {
		expect(isProjectFileArg("/p/demo.framelo", EXTENSIONS)).toBe(true);
		expect(isProjectFileArg("/p/OLD.Framelo", EXTENSIONS)).toBe(true);
		expect(isProjectFileArg("/p/demo.mp4", EXTENSIONS)).toBe(false);
		expect(isProjectFileArg("/p/framelo", EXTENSIONS)).toBe(false);
		expect(isProjectFileArg("/p/demo.framelo.json", EXTENSIONS)).toBe(false);
	});

	it("matches .frame projects without matching the files written next to them", () => {
		expect(isProjectFileArg("/p/demo.frame", EXTENSIONS)).toBe(true);
		expect(isProjectFileArg("/p/NEW.Frame", EXTENSIONS)).toBe(true);
		expect(isProjectFileArg("/p/demo.frames", EXTENSIONS)).toBe(false);
		expect(isProjectFileArg("/p/demo.frame.preview.png", EXTENSIONS)).toBe(false);
		expect(isProjectFileArg("/p/rec.framelo-capture.json", EXTENSIONS)).toBe(false);
		expect(isProjectFileArg("/p/.frame", EXTENSIONS)).toBe(false);
	});
});

describe("findProjectFileArg", () => {
	it("finds .frame and legacy .framelo projects alike", () => {
		expect(findProjectFileArg(["/Apps/Framelo", "/Users/me/demo.frame"], EXTENSIONS, "/")).toBe(
			"/Users/me/demo.frame",
		);
		expect(
			findProjectFileArg(["framelo", "file:///Users/me/My%20Demo.frame"], EXTENSIONS, "/"),
		).toBe("/Users/me/My Demo.frame");
		expect(findProjectFileArg(["framelo", "demo.frame"], EXTENSIONS, "/Users/me")).toBe(
			"/Users/me/demo.frame",
		);
		expect(
			findProjectFileArg(["framelo", "/p/old.framelo", "/p/new.frame"], EXTENSIONS, "/"),
		).toBe("/p/new.frame");
		expect(
			findProjectFileArg(["framelo", "/p/new.frame", "/p/old.framelo"], EXTENSIONS, "/"),
		).toBe("/p/old.framelo");
		expect(
			findProjectFileArg(
				["framelo", "--open=x.frame", "/p/demo.frame.preview.png"],
				EXTENSIONS,
				"/",
			),
		).toBeNull();
	});

	it("finds the project passed after the executable", () => {
		expect(
			findProjectFileArg(["/Apps/Framelo", "/Users/me/demo.framelo"], EXTENSIONS, "/"),
		).toBe("/Users/me/demo.framelo");
	});

	it("returns null without a project argument", () => {
		expect(findProjectFileArg(["/Apps/Framelo"], EXTENSIONS, "/")).toBeNull();
		expect(
			findProjectFileArg(["/Apps/Framelo", ".", "/v/clip.mp4"], EXTENSIONS, "/"),
		).toBeNull();
		expect(findProjectFileArg([], EXTENSIONS, "/")).toBeNull();
	});

	it("skips Chromium and app flags, including ones that end like a project", () => {
		expect(
			findProjectFileArg(
				[
					"/Apps/Framelo",
					"--allow-file-access-from-files",
					"/p/demo.framelo",
					"--original-process-start-time=1",
					"--flag=x.framelo",
				],
				EXTENSIONS,
				"/",
			),
		).toBe("/p/demo.framelo");
	});

	it("resolves relative paths against the second instance's working directory", () => {
		expect(
			findProjectFileArg(["framelo", "demo.framelo"], EXTENSIONS, "/Users/me/videos"),
		).toBe("/Users/me/videos/demo.framelo");
	});

	it("converts file URLs to paths", () => {
		expect(
			findProjectFileArg(
				["/Apps/Framelo", "file:///Users/me/My%20Demo.framelo"],
				EXTENSIONS,
				"/",
			),
		).toBe("/Users/me/My Demo.framelo");
	});

	it("ignores file URLs that are not local paths", () => {
		expect(
			findProjectFileArg(["framelo", "file://server/share/demo.framelo"], EXTENSIONS, "/"),
		).toBeNull();
	});

	it("prefers the last project argument", () => {
		expect(
			findProjectFileArg(["framelo", "/p/a.framelo", "/p/b.framelo"], EXTENSIONS, "/"),
		).toBe("/p/b.framelo");
	});
});

describe("createProjectFileOpenQueue", () => {
	it("holds requests until ready and opens only the latest one", async () => {
		const open = vi.fn();
		const queue = createProjectFileOpenQueue(open);

		await queue.request("/p/a.framelo");
		await queue.request("/p/b.framelo");
		expect(open).not.toHaveBeenCalled();
		expect(queue.hasPending()).toBe(true);
		expect(queue.isBusy()).toBe(true);

		await queue.markReady();
		expect(open).toHaveBeenCalledTimes(1);
		expect(open).toHaveBeenCalledWith("/p/b.framelo");
		expect(queue.hasPending()).toBe(false);
		expect(queue.isBusy()).toBe(false);
	});

	it("does nothing on ready without a request", async () => {
		const open = vi.fn();
		const queue = createProjectFileOpenQueue(open);
		await queue.markReady();
		expect(open).not.toHaveBeenCalled();
		expect(queue.isBusy()).toBe(false);
	});

	it("opens immediately once ready", async () => {
		const open = vi.fn();
		const queue = createProjectFileOpenQueue(open);
		await queue.markReady();
		await queue.request("/p/a.framelo");
		await queue.request("/p/b.framelo");
		expect(open.mock.calls).toEqual([["/p/a.framelo"], ["/p/b.framelo"]]);
	});

	it("opens one project at a time and keeps only the newest request made meanwhile", async () => {
		let finishFirst!: () => void;
		const open = vi.fn((filePath: string) =>
			filePath === "/p/a.framelo"
				? new Promise<void>((resolve) => {
						finishFirst = resolve;
					})
				: undefined,
		);
		const queue = createProjectFileOpenQueue(open);
		await queue.markReady();

		const first = queue.request("/p/a.framelo");
		void queue.request("/p/b.framelo");
		void queue.request("/p/c.framelo");
		expect(open.mock.calls).toEqual([["/p/a.framelo"]]);
		expect(queue.isBusy()).toBe(true);

		finishFirst();
		await first;
		expect(open.mock.calls).toEqual([["/p/a.framelo"], ["/p/c.framelo"]]);
		expect(queue.isBusy()).toBe(false);
	});

	it("reports a failed open and keeps serving later requests", async () => {
		const onError = vi.fn();
		const open = vi.fn((filePath: string) => {
			if (filePath === "/p/bad.framelo") throw new Error("unreadable");
		});
		const queue = createProjectFileOpenQueue(open, onError);
		await queue.markReady();

		await queue.request("/p/bad.framelo");
		await queue.request("/p/good.framelo");
		expect(onError).toHaveBeenCalledWith(expect.any(Error), "/p/bad.framelo");
		expect(open).toHaveBeenLastCalledWith("/p/good.framelo");
	});
});
