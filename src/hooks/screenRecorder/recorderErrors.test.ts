import { describe, expect, it } from "vitest";
import { getErrorMessage } from "./recorderErrors";

// The recorder's toasts name whatever a capture step threw. IPC and media errors are Error
// instances (the recorder-bar flows cover those); these are the other shapes a failure can take.
describe("getErrorMessage", () => {
	it("uses an error's message, or a non-empty string as is", () => {
		expect(getErrorMessage(new Error("Helper exited"))).toBe("Helper exited");
		expect(getErrorMessage("Disk full")).toBe("Disk full");
	});

	it("describes a plain error object by its fields", () => {
		expect(getErrorMessage({ code: "EPERM", path: "/recordings" })).toBe(
			'{"code":"EPERM","path":"/recordings"}',
		);
	});

	it("uses an object's own description when its fields say nothing", () => {
		class CaptureFailure {
			toString() {
				return "Capture helper crashed";
			}
		}
		expect(getErrorMessage(new CaptureFailure())).toBe("Capture helper crashed");
	});

	it("falls back to a generic message when nothing describes the error", () => {
		const circular: Record<string, unknown> = {};
		circular.self = circular;
		for (const error of ["  ", {}, circular, null, undefined, 42]) {
			expect(getErrorMessage(error)).toBe("An unexpected error occurred");
		}
	});
});
