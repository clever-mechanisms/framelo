import { describe, expect, it, vi } from "vitest";
import { notifyToastError, registerToastErrorHandler } from "./toastBus";

describe("toastBus", () => {
	it("forwards error notifications to the registered handler and supports unregistering", () => {
		const handler = vi.fn();
		const unregister = registerToastErrorHandler(handler);

		notifyToastError("Recording failed", { id: "rec-err", duration: 10000 });
		expect(handler).toHaveBeenCalledWith("Recording failed", {
			id: "rec-err",
			duration: 10000,
		});

		unregister();
		handler.mockClear();
		notifyToastError("After unregister");
		expect(handler).not.toHaveBeenCalled();
	});

	it("does not clear a newer handler when an older unregister runs", () => {
		const first = vi.fn();
		const second = vi.fn();
		const unregisterFirst = registerToastErrorHandler(first);
		const unregisterSecond = registerToastErrorHandler(second);

		unregisterFirst();
		notifyToastError("Still routed");
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledWith("Still routed", undefined);

		unregisterSecond();
	});
});
