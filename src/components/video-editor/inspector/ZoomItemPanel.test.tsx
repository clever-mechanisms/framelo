import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ChoiceGroup } from "@/components/ui/choice-group";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import type { SliderControl } from "../controls/SliderControl";
import { ZoomItemPanel } from "./ZoomItemPanel";

const update = vi.fn();
const endBatch = vi.fn();
const beginBatch = vi.fn(() => endBatch);
let slider: Parameters<typeof SliderControl>[0];
let chips: Parameters<typeof ChoiceGroup>[0];
vi.mock("@/contexts/I18nContext", () => {
	const t = (_k: string, fallback: string) => fallback;
	return { useScopedT: () => t, useI18n: () => ({ t }) };
});
vi.mock("../controllers/editorControllers", () => ({
	useEditingController: () => ({ zoomCommands: {} }),
}));
vi.mock("../state/editorStore", () => ({
	useEditorTimeline: () => ({ update }),
	useEditorRefs: () => ({ history: { beginBatch } }),
	useSceneGroup: () => ({ value: { classicMode: false } }),
}));
vi.mock("./CameraMotionPicker", () => ({
	useMotionPreset: () => ({ activePresetId: "smooth" }),
	getCameraMotionLabel: () => "Smooth",
}));
vi.mock("../controls/SliderControl", () => ({
	SliderControl: (props: typeof slider) => {
		slider = props;
		return null;
	},
}));
vi.mock("@/components/ui/choice-group", () => ({
	ChoiceGroup: (props: typeof chips) => {
		if (props["aria-label"] === "Zoom level") chips = props;
		return props.children;
	},
	ChoiceItem: ({ children }: { children: string }) => children,
}));

it("writes continuous scale, compatibility depth and bounded focus in one edit, and clears scale on a chip pick", () => {
	const region: ZoomRegion = {
		id: "z",
		depth: 5,
		scale: 2.75,
		focus: { cx: 0.01, cy: 1 },
		startMs: 0,
		endMs: 2000,
	};
	const html = renderToStaticMarkup(
		<ZoomItemPanel
			item={{ kind: "zoom", region, id: "z", parentTab: "zoom", index: 1, span: region }}
			onBack={vi.fn()}
		/>,
	);
	expect(html).toContain("5×");
	expect(slider).toMatchObject({ value: 2.75, min: 1.1, max: 5, step: 0.05 });
	expect(chips.value).toBe("");
	slider.onChange(2.5);
	slider.onChange(2.6);
	expect(beginBatch).toHaveBeenCalledTimes(1);
	slider.onChangeEnd?.(2.5);
	expect(endBatch).toHaveBeenCalledTimes(1);
	expect(update.mock.lastCall?.[1]([region])[0]).toMatchObject({
		scale: 2.5,
		depth: 4,
		focus: { cx: 0.2, cy: 0.8 },
	});
	chips.onValueChange?.("2");
	expect(update.mock.lastCall?.[1]([region])[0]).toMatchObject({
		scale: undefined,
		depth: 2,
		focus: { cx: 1 / 3, cy: 1 - 1 / 3 },
	});

	// Matching continuous scale selects the corresponding depth chip.
	renderToStaticMarkup(
		<ZoomItemPanel
			item={{
				kind: "zoom",
				region: { ...region, depth: 3, scale: 2.2 },
				id: "z",
				parentTab: "zoom",
				index: 1,
				span: region,
			}}
			onBack={vi.fn()}
		/>,
	);
	expect(chips.value).toBe("4");
});
