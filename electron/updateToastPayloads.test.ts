import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXPERIMENTAL_UPDATE_DESCRIPTION } from "./updateChannel";
import { emitUpdateToastState } from "./updaterState";
import {
	createAvailableUpdateToastPayload,
	createDownloadedUpdateToastPayload,
	createDownloadingUpdateToastPayload,
	createUpdateErrorToastPayload,
	getReminderPayload,
	ONE_MEGABYTE,
	UPDATE_REMINDER_DELAY_MS,
} from "./updateToastPayloads";

const mocks = vi.hoisted(() => ({ experimental: false }));

vi.mock("./updaterFeed", () => ({
	getExperimentalUpdatesEnabled: () => mocks.experimental,
}));

const AVAILABLE_DETAIL =
	"Install the latest version now, or remind yourself to come back to it later.";
const READY_DETAIL = "The update is ready. Install and restart now, or remind yourself later.";

beforeEach(() => {
	mocks.experimental = false;
	emitUpdateToastState(undefined, null);
});

describe("available update toast", () => {
	it("offers install-and-restart with a three hour reminder", () => {
		expect(createAvailableUpdateToastPayload("2.0.0")).toEqual({
			version: "2.0.0",
			phase: "available",
			detail: AVAILABLE_DETAIL,
			delayMs: 3 * 60 * 60 * 1000,
			isExperimental: false,
			primaryAction: "install-and-restart",
		});
	});

	it("explains the experimental channel to users who opted in", () => {
		mocks.experimental = true;
		expect(createAvailableUpdateToastPayload("2.0.0-beta.1")).toMatchObject({
			detail: EXPERIMENTAL_UPDATE_DESCRIPTION,
			isExperimental: true,
		});
	});

	it("follows an explicit experimental flag over the setting", () => {
		mocks.experimental = true;
		expect(createAvailableUpdateToastPayload("2.0.0", false)).toMatchObject({
			detail: AVAILABLE_DETAIL,
			isExperimental: false,
		});
	});
});

describe("downloading update toast", () => {
	it.each([
		[
			"remaining megabytes",
			{
				progressPercent: 40,
				transferredBytes: 2 * ONE_MEGABYTE,
				totalBytes: 5 * ONE_MEGABYTE,
			},
			"3.0 MB left before Framelo restarts.",
		],
		[
			"a generic message when the size is unknown",
			{ progressPercent: 40 },
			"Downloading the update now. Framelo will restart when it finishes.",
		],
		[
			"a generic message when the size is not a number",
			{ progressPercent: 40, transferredBytes: Number.NaN, totalBytes: 5 * ONE_MEGABYTE },
			"Downloading the update now. Framelo will restart when it finishes.",
		],
		[
			"the finishing message at 100%",
			{
				progressPercent: 100,
				transferredBytes: 5 * ONE_MEGABYTE,
				totalBytes: 5 * ONE_MEGABYTE,
			},
			"Finishing the update download. Framelo will restart as soon as the installer is ready.",
		],
		[
			"the finishing message when progress rounds up to 100%",
			{ progressPercent: 99.6 },
			"Finishing the update download. Framelo will restart as soon as the installer is ready.",
		],
	])("shows %s", (_label, progress, detail) => {
		expect(createDownloadingUpdateToastPayload("2.0.0", progress).detail).toBe(detail);
	});

	it("reports rounded, clamped progress and the byte counts", () => {
		expect(
			createDownloadingUpdateToastPayload("2.0.0", {
				progressPercent: 41.4,
				transferredBytes: 2_000,
				totalBytes: 10_000,
				bytesPerSecond: 500,
			}),
		).toEqual({
			version: "2.0.0",
			phase: "downloading",
			detail: "0.0 MB left before Framelo restarts.",
			delayMs: UPDATE_REMINDER_DELAY_MS,
			isExperimental: false,
			progressPercent: 41,
			transferredBytes: 2_000,
			totalBytes: 10_000,
			remainingBytes: 8_000,
			bytesPerSecond: 500,
			primaryAction: "install-and-restart",
		});
	});

	it.each([
		[undefined, 0],
		[-5, 0],
		[140, 100],
	])("clamps progress %s to %s", (progressPercent, expected) => {
		expect(
			createDownloadingUpdateToastPayload("2.0.0", { progressPercent }).progressPercent,
		).toBe(expected);
	});

	it("drops non-finite byte counts and floors negative ones at zero", () => {
		const payload = createDownloadingUpdateToastPayload("2.0.0", {
			transferredBytes: -10,
			totalBytes: Number.POSITIVE_INFINITY,
			bytesPerSecond: -1,
		});
		expect(payload).toMatchObject({
			transferredBytes: 0,
			totalBytes: undefined,
			remainingBytes: undefined,
			bytesPerSecond: 0,
		});
	});

	it("never reports negative remaining bytes when more arrived than expected", () => {
		const payload = createDownloadingUpdateToastPayload("2.0.0", {
			progressPercent: 50,
			transferredBytes: 6 * ONE_MEGABYTE,
			totalBytes: 5 * ONE_MEGABYTE,
		});
		expect(payload.remainingBytes).toBe(0);
		expect(payload.detail).toBe("0.0 MB left before Framelo restarts.");
	});
});

describe("experimental flag of follow-up toasts", () => {
	it.each([
		["downloading", () => createDownloadingUpdateToastPayload("2.0.0")],
		["ready", () => createDownloadedUpdateToastPayload("2.0.0")],
		["error", () => createUpdateErrorToastPayload("2.0.0", "boom")],
	])("the %s toast keeps the flag of the toast on screen", (_phase, create) => {
		mocks.experimental = false;
		emitUpdateToastState(undefined, createAvailableUpdateToastPayload("2.0.0", true));
		expect(create().isExperimental).toBe(true);

		emitUpdateToastState(undefined, createAvailableUpdateToastPayload("2.0.0", false));
		mocks.experimental = true;
		expect(create().isExperimental).toBe(false);
	});

	it("falls back to the setting when no toast is on screen", () => {
		mocks.experimental = true;
		expect(createDownloadedUpdateToastPayload("2.0.0").isExperimental).toBe(true);
	});
});

describe("ready and error toasts", () => {
	it("a downloaded update offers install-and-restart", () => {
		expect(createDownloadedUpdateToastPayload("2.0.0", false)).toEqual({
			version: "2.0.0",
			phase: "ready",
			detail: READY_DETAIL,
			delayMs: UPDATE_REMINDER_DELAY_MS,
			isExperimental: false,
			primaryAction: "install-and-restart",
		});
	});

	it("a failed download shows the error after the explanation", () => {
		expect(
			createUpdateErrorToastPayload("2.0.0", new Error("net::ERR_TIMED_OUT"), false),
		).toEqual({
			version: "2.0.0",
			phase: "error",
			detail: "The update could not be downloaded. Error: net::ERR_TIMED_OUT",
			delayMs: UPDATE_REMINDER_DELAY_MS,
			isExperimental: false,
			primaryAction: "install-and-restart",
		});
	});
});

describe("getReminderPayload", () => {
	it("brings back the ready toast for a downloaded update", () => {
		expect(getReminderPayload({ kind: "ready", version: "2.0.0" })).toMatchObject({
			phase: "ready",
			version: "2.0.0",
			detail: READY_DETAIL,
		});
	});

	it("brings back the available toast for an update not yet downloaded", () => {
		expect(getReminderPayload({ kind: "available", version: "2.0.0" })).toMatchObject({
			phase: "available",
			version: "2.0.0",
			detail: AVAILABLE_DETAIL,
		});
	});

	it.each([
		{ kind: "idle" as const },
		{
			kind: "downloading" as const,
			version: "2.0.0",
			toastDismissed: true,
			installWhenDownloaded: false,
		},
	])("has nothing to remind about while %o", (state) => {
		expect(getReminderPayload(state)).toBeNull();
	});
});
