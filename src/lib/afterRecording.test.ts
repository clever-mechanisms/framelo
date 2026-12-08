import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
	AFTER_RECORDING_CARD_ACTIONS,
	AFTER_RECORDING_CARD_HEIGHT,
	AFTER_RECORDING_CARD_MARGIN,
	AFTER_RECORDING_CARD_WIDTH,
	type AfterRecordingCardError,
	afterRecordingCardErrorMessage,
	DEFAULT_AFTER_RECORDING_BEHAVIOUR,
	formatCardDuration,
	formatCardSize,
	getAfterRecordingCardBounds,
	getAfterRecordingCollapsedBounds,
	isAfterRecordingCardAction,
	parseAfterRecordingBehaviour,
} from "./afterRecording";

describe("parseAfterRecordingBehaviour", () => {
	it("keeps Cap's default: open the editor", () => {
		expect(DEFAULT_AFTER_RECORDING_BEHAVIOUR).toBe("openEditor");
		// Settings files written before this feature have no value at all.
		expect(parseAfterRecordingBehaviour(null)).toBe("openEditor");
		expect(parseAfterRecordingBehaviour(undefined)).toBe("openEditor");
	});

	it("opts into the card only for the exact stored value", () => {
		expect(parseAfterRecordingBehaviour("showCard")).toBe("showCard");
		expect(parseAfterRecordingBehaviour("openEditor")).toBe("openEditor");
		for (const junk of ["showOverlay", "ShowCard", "", 1, true, {}, ["showCard"]]) {
			expect(parseAfterRecordingBehaviour(junk)).toBe("openEditor");
		}
	});
});

describe("isAfterRecordingCardAction", () => {
	it("accepts the card's actions and nothing else", () => {
		for (const action of ["edit", "open", "copy", "quickGif", "reveal", "delete", "close"]) {
			expect(isAfterRecordingCardAction(action)).toBe(true);
		}
		for (const junk of ["export", "upload", "", "Edit", null, 3, { action: "edit" }]) {
			expect(isAfterRecordingCardAction(junk)).toBe(false);
		}
	});
});

describe("formatCardDuration", () => {
	it("prints m:ss like Cap's card, flooring partial seconds", () => {
		expect(formatCardDuration(0)).toBe("0:00");
		expect(formatCardDuration(5.99)).toBe("0:05");
		expect(formatCardDuration(59.999)).toBe("0:59");
		expect(formatCardDuration(60)).toBe("1:00");
		expect(formatCardDuration(61.5)).toBe("1:01");
		expect(formatCardDuration(3725)).toBe("62:05");
	});

	it("hides unknown durations (WebM without duration metadata reports Infinity)", () => {
		for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
			expect(formatCardDuration(value)).toBeNull();
		}
	});
});

describe("formatCardSize", () => {
	it("prints MB below a gigabyte and GB above", () => {
		expect(formatCardSize(1024 * 1024)).toBe("1.0 MB");
		expect(formatCardSize(12.34 * 1024 * 1024)).toBe("12.3 MB");
		expect(formatCardSize(250 * 1024 * 1024)).toBe("250 MB");
		expect(formatCardSize(1536 * 1024 * 1024)).toBe("1.50 GB");
	});

	it("hides empty or invalid sizes", () => {
		for (const value of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(formatCardSize(value)).toBeNull();
		}
	});
});

describe("getAfterRecordingCardBounds", () => {
	it("places the card in the bottom-left corner of the work area", () => {
		const workArea = { x: 0, y: 25, width: 1512, height: 920 };
		expect(getAfterRecordingCardBounds(workArea)).toEqual({
			x: AFTER_RECORDING_CARD_MARGIN,
			y: 25 + 920 - AFTER_RECORDING_CARD_HEIGHT - AFTER_RECORDING_CARD_MARGIN,
			width: AFTER_RECORDING_CARD_WIDTH,
			height: AFTER_RECORDING_CARD_HEIGHT,
		});
	});

	it("follows a secondary display's offset, including negative origins", () => {
		const bounds = getAfterRecordingCardBounds({
			x: -1920,
			y: -200,
			width: 1920,
			height: 1080,
		});
		expect(bounds.x).toBe(-1920 + AFTER_RECORDING_CARD_MARGIN);
		expect(bounds.y + bounds.height + AFTER_RECORDING_CARD_MARGIN).toBe(-200 + 1080);
	});

	it("shrinks to fit a work area smaller than the card and stays inside it", () => {
		const workArea = { x: 10, y: 10, width: 300, height: 200 };
		const bounds = getAfterRecordingCardBounds(workArea);
		expect(bounds).toEqual({ x: 10, y: 10, width: 300, height: 200 });
	});

	it("is deterministic and integral for fractional work areas", () => {
		const workArea = { x: 0.5, y: 0.25, width: 1440.5, height: 899.75 };
		const first = getAfterRecordingCardBounds(workArea);
		expect(getAfterRecordingCardBounds(workArea)).toEqual(first);
		for (const value of Object.values(first)) expect(Number.isInteger(value)).toBe(true);
	});
});

describe("afterRecordingCardErrorMessage", () => {
	const errors: AfterRecordingCardError[] = [
		"unavailable",
		"missing",
		"outsideRecordings",
		"failed",
	];
	const localesDir = path.resolve(__dirname, "../i18n/locales");
	const locales = fs.readdirSync(localesDir);

	it("names the action that failed", () => {
		expect(afterRecordingCardErrorMessage("delete", "failed").fallback).toBe(
			"Couldn’t move the recording to the Trash.",
		);
		expect(afterRecordingCardErrorMessage("copy", "failed").fallback).toBe(
			"Couldn’t copy the recording.",
		);
		expect(afterRecordingCardErrorMessage("open", "missing").key).toBe(
			"afterRecordingCard.errors.missing",
		);
	});

	it("has a translation for every action and code in all 18 locales", () => {
		expect(locales).toHaveLength(18);
		const english = JSON.parse(
			fs.readFileSync(path.join(localesDir, "en/launch.json"), "utf8"),
		);
		for (const locale of locales) {
			const strings = JSON.parse(
				fs.readFileSync(path.join(localesDir, locale, "launch.json"), "utf8"),
			);
			for (const action of AFTER_RECORDING_CARD_ACTIONS) {
				for (const error of errors) {
					const { key, fallback } = afterRecordingCardErrorMessage(action, error);
					const value = key.split(".").reduce((node, part) => node?.[part], strings);
					expect(typeof value, `${locale} ${key}`).toBe("string");
					if (locale === "en") expect(value).toBe(fallback);
					else
						expect(value, `${locale} ${key} is translated`).not.toBe(
							key.split(".").reduce((node, part) => node?.[part], english),
						);
				}
			}
		}
	});
});

it("centres the peek tab on the same vertical band and hugs the left display edge", () => {
	const area = { x: -1800, y: -100, width: 1800, height: 1000 };
	const card = getAfterRecordingCardBounds(area);
	expect(getAfterRecordingCollapsedBounds(area)).toEqual({
		x: -1800,
		y: card.y + (card.height - 96) / 2,
		width: 36,
		height: 96,
	});
	expect(getAfterRecordingCollapsedBounds({ x: 4, y: 3, width: 16, height: 64 })).toEqual({
		x: 4,
		y: 3,
		width: 16,
		height: 64,
	});
});
