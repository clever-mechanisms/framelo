import { describe, expect, it } from "vitest";
import { DEFAULT_SCENE_SETTINGS, normalizeSceneSettings } from "./sceneSettings";
import { sceneSettingsReducer } from "./sceneSettingsReducer";

const base = DEFAULT_SCENE_SETTINGS;

describe("sceneSettingsReducer", () => {
	it("patches one group and keeps the identity of the others", () => {
		const next = sceneSettingsReducer(base, {
			type: "patch",
			group: "cursor",
			patch: { clickBounceDuration: 200 },
		});
		expect(next.cursor.clickBounceDuration).toBe(200);
		expect(next.cursor).not.toBe(base.cursor);
		expect(next.frame).toBe(base.frame);
		expect(next.camera).toBe(base.camera);
		expect(next.webcam).toBe(base.webcam);
	});

	it("returns the same state for a patch that changes nothing", () => {
		expect(
			sceneSettingsReducer(base, {
				type: "patch",
				group: "frame",
				patch: { wallpaper: base.frame.wallpaper },
			}),
		).toBe(base);
	});

	it("accepts updater functions", () => {
		const patched = sceneSettingsReducer(base, {
			type: "patch",
			group: "camera",
			patch: (camera) => ({ zoomInDurationMs: camera.zoomInDurationMs + 100 }),
		});
		expect(patched.camera.zoomInDurationMs).toBe(base.camera.zoomInDurationMs + 100);
		const replaced = sceneSettingsReducer(base, {
			type: "replace",
			group: "webcam",
			value: (webcam) => ({ ...webcam, enabled: true }),
		});
		expect(replaced.webcam.enabled).toBe(true);
		expect(
			sceneSettingsReducer(base, {
				type: "replace",
				group: "webcam",
				value: (webcam) => webcam,
			}),
		).toBe(base);
	});

	it("applies a snapshot in one step and keeps structurally unchanged groups", () => {
		const loaded = normalizeSceneSettings({
			zoomEngine: "timeline",
			cursorSize: 4,
			wallpaper: "#000000",
		});
		const next = sceneSettingsReducer(base, { type: "applySnapshot", settings: loaded });
		expect(next).toEqual(loaded);
		expect(next.cursor).toBe(loaded.cursor);
		expect(next.frame).toBe(loaded.frame);
		// Equal content keeps the current object, so effects keyed on it do not re-run.
		expect(next.camera).toBe(base.camera);
		expect(next.webcam).toBe(base.webcam);
		expect(next.zoomMotionBlur).toBe(base.zoomMotionBlur);
	});

	it("returns the same state for a snapshot equal to it", () => {
		const copy = structuredClone(base);
		expect(sceneSettingsReducer(base, { type: "applySnapshot", settings: copy })).toBe(base);
		expect(
			sceneSettingsReducer(base, {
				type: "applySnapshot",
				settings: (current) => ({ ...current }),
			}),
		).toBe(base);
	});
});
