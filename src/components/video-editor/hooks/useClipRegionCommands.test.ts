import { describe, expect, it, vi } from "vitest";
import { EditorIds } from "@/lib/scene/editorIds";
import { EMPTY_EDIT_TIMELINE_STATE } from "@/lib/scene/editTimeline";
import {
	type ClipSplit,
	type EditTimelineAction,
	editTimelineReducer,
} from "@/lib/scene/editTimelineReducer";
import type { ClipRegion } from "@/lib/scene/model/clips";
import { useClipRegionCommands } from "./useClipRegionCommands";

vi.mock("react", async (importOriginal) => ({
	...(await importOriginal<typeof import("react")>()),
	useCallback: (callback: unknown) => callback,
	useMemo: (factory: () => unknown) => factory(),
}));

describe("clip split selection", () => {
	it("selects the middle section after two cuts so Delete removes it", () => {
		let state = {
			...EMPTY_EDIT_TIMELINE_STATE,
			edit: {
				...EMPTY_EDIT_TIMELINE_STATE.edit,
				clipRegions: [{ id: "original", startMs: 0, endMs: 3_000, speed: 1 }],
			},
		};
		let selectedClipId: string | null = null;
		const ids = new EditorIds();
		const dispatch = (action: EditTimelineAction) => {
			state = editTimelineReducer(state, action);
		};
		const timeline = {
			update: () => {},
			resequenceClips: (clips: ClipRegion[]) => dispatch({ type: "resequenceClips", clips }),
			splitClip: (split: ClipSplit) => dispatch({ type: "splitClip", split }),
			select: (kind: string, value: string | null) => {
				if (kind === "clip") selectedClipId = value;
			},
		};
		const commands = () =>
			useClipRegionCommands({
				timeline,
				clipRegions: state.edit.clipRegions,
				selectedClipId,
				sourceDurationMs: 3_000,
				ids,
				t: (key) => key,
			});

		commands().handleClipSplit(1_000);
		expect(selectedClipId).toBe(state.edit.clipRegions[0].id);
		selectedClipId = null;
		commands().handleClipSplit(2_000);
		expect(selectedClipId).toBe(state.edit.clipRegions[1].id);
		commands().handleClipDelete(selectedClipId!);
		expect(state.edit.clipRegions).toMatchObject([
			{ startMs: 0, endMs: 1_000 },
			{ startMs: 1_000, endMs: 2_000, sourceStartMs: 2_000 },
		]);
	});
});
