import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UpdateToastPayload } from "../shared/ipc/types";
import {
	clearDeferredReminderTimer,
	clearVisibleUpdateToast,
	dismissUpdateDownloadToast,
	emitUpdateToastState,
	failUpdateDownload,
	getCurrentUpdateToastPayload,
	getUpdaterState,
	getUpdaterStateVersion,
	isPreviewToastVisible,
	isUpdateDownloadToastDismissed,
	markUpdateDownloading,
	resetUpdateDownloadChoices,
	resetUpdaterState,
	scheduleDeferredReminder,
	setUpdaterState,
	startUpdateDownload,
	type UpdaterState,
} from "./updaterState";

const NOT_DOWNLOADING: UpdaterState[] = [
	{ kind: "idle" },
	{ kind: "available", version: "2.0.0" },
	{ kind: "ready", version: "2.0.0" },
];

function toast(overrides: Partial<UpdateToastPayload> = {}): UpdateToastPayload {
	return {
		version: "2.0.0",
		phase: "available",
		detail: "Install now",
		delayMs: 1000,
		primaryAction: "install-and-restart",
		...overrides,
	};
}

beforeEach(() => {
	resetUpdaterState();
	emitUpdateToastState(undefined, null);
});

describe("updater state", () => {
	it("starts idle, without a version", () => {
		expect(getUpdaterState()).toEqual({ kind: "idle" });
		expect(getUpdaterStateVersion()).toBeNull();
	});

	it.each<[UpdaterState, string]>([
		[{ kind: "available", version: "2.0.0" }, "2.0.0"],
		[
			{
				kind: "downloading",
				version: "2.1.0",
				toastDismissed: false,
				installWhenDownloaded: false,
			},
			"2.1.0",
		],
		[{ kind: "ready", version: "2.2.0" }, "2.2.0"],
	])("reports the version of a %o update", (state, version) => {
		setUpdaterState(state);
		expect(getUpdaterStateVersion()).toBe(version);
		expect(getUpdaterStateVersion({ kind: "idle" })).toBeNull();
	});

	it("goes back to idle on reset", () => {
		setUpdaterState({ kind: "ready", version: "2.0.0" });
		resetUpdaterState();
		expect(getUpdaterState()).toEqual({ kind: "idle" });
	});

	it("starts a download with the toast shown and the install choice given", () => {
		startUpdateDownload("2.0.0", true);
		expect(getUpdaterState()).toEqual({
			kind: "downloading",
			version: "2.0.0",
			toastDismissed: false,
			installWhenDownloaded: true,
		});
	});

	it.each(
		NOT_DOWNLOADING,
	)("progress from %o starts a download that does not install", (state) => {
		setUpdaterState(state);
		markUpdateDownloading("2.1.0");
		expect(getUpdaterState()).toEqual({
			kind: "downloading",
			version: "2.1.0",
			toastDismissed: false,
			installWhenDownloaded: false,
		});
	});

	it("progress keeps the choices made for the running download", () => {
		startUpdateDownload("2.0.0", true);
		markUpdateDownloading("2.0.0");
		expect(getUpdaterState()).toMatchObject({ installWhenDownloaded: true });

		dismissUpdateDownloadToast();
		markUpdateDownloading("2.0.0");
		expect(isUpdateDownloadToastDismissed()).toBe(true);
	});

	it("a failed download falls back to the same update, available to retry", () => {
		startUpdateDownload("2.0.0", true);
		failUpdateDownload();
		expect(getUpdaterState()).toEqual({ kind: "available", version: "2.0.0" });
	});

	it("dismissing the progress toast also cancels install-on-finish", () => {
		startUpdateDownload("2.0.0", true);
		expect(isUpdateDownloadToastDismissed()).toBe(false);

		dismissUpdateDownloadToast();
		expect(getUpdaterState()).toEqual({
			kind: "downloading",
			version: "2.0.0",
			toastDismissed: true,
			installWhenDownloaded: false,
		});
		expect(isUpdateDownloadToastDismissed()).toBe(true);
	});

	it("resetting the download choices shows the toast again without installing", () => {
		startUpdateDownload("2.0.0", true);
		dismissUpdateDownloadToast();
		resetUpdateDownloadChoices();
		expect(getUpdaterState()).toEqual({
			kind: "downloading",
			version: "2.0.0",
			toastDismissed: false,
			installWhenDownloaded: false,
		});
	});

	it.each(NOT_DOWNLOADING)("download-only transitions leave %o unchanged", (state) => {
		setUpdaterState(state);
		failUpdateDownload();
		dismissUpdateDownloadToast();
		resetUpdateDownloadChoices();
		expect(getUpdaterState()).toEqual(state);
		expect(isUpdateDownloadToastDismissed()).toBe(false);
	});
});

describe("update toast state", () => {
	it("records the payload and forwards it to the renderer", () => {
		const send = vi.fn();
		const payload = toast();
		expect(emitUpdateToastState(send, payload)).toBe(true);
		expect(send).toHaveBeenCalledWith("update-toast-state", payload);
		expect(getCurrentUpdateToastPayload()).toBe(payload);
	});

	it("records the payload even when no renderer can receive it", () => {
		const payload = toast();
		expect(emitUpdateToastState(undefined, payload)).toBe(false);
		expect(getCurrentUpdateToastPayload()).toBe(payload);
	});

	it("clearing the toast sends and records null", () => {
		const send = vi.fn();
		emitUpdateToastState(send, toast());
		clearVisibleUpdateToast(send);
		expect(send).toHaveBeenLastCalledWith("update-toast-state", null);
		expect(getCurrentUpdateToastPayload()).toBeNull();
	});

	it.each([
		[null, false],
		[toast(), false],
		[toast({ isPreview: true }), true],
	])("a preview toast is visible only while one is shown (%o)", (payload, visible) => {
		emitUpdateToastState(undefined, payload);
		expect(isPreviewToastVisible()).toBe(visible);
	});
});

describe("deferred reminder", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		clearDeferredReminderTimer();
		vi.useRealTimers();
	});

	it("fires after the delay", () => {
		const remind = vi.fn();
		scheduleDeferredReminder(remind, 1000);
		vi.advanceTimersByTime(999);
		expect(remind).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(remind).toHaveBeenCalledOnce();
	});

	it("rescheduling replaces the pending reminder", () => {
		const first = vi.fn();
		const second = vi.fn();
		scheduleDeferredReminder(first, 1000);
		scheduleDeferredReminder(second, 2000);
		vi.advanceTimersByTime(2000);
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledOnce();
	});

	it("a cleared reminder never fires, and clearing twice is harmless", () => {
		const remind = vi.fn();
		scheduleDeferredReminder(remind, 1000);
		clearDeferredReminderTimer();
		clearDeferredReminderTimer();
		vi.advanceTimersByTime(5000);
		expect(remind).not.toHaveBeenCalled();
	});
});
