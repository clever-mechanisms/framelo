import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Button } from "@/components/ui/button";
import type { ChoiceGroup } from "@/components/ui/choice-group";
import type { ZoomTabProps } from "./ZoomTab";
import { ZoomTab } from "./ZoomTab";

const update = vi.fn(),
	suggestZooms = vi.fn();
let presets: Parameters<typeof ChoiceGroup>[0];
let regenerate: () => void;
let suggestButton: () => void;
const editorial = vi.fn();
const region = {
	id: "a",
	depth: 3,
	scale: 2.75,
	focus: { cx: 0.5, cy: 0.5 },
	startMs: 0,
	endMs: 1000,
};
vi.mock("@/contexts/I18nContext", () => {
	const t = (_key: string, fallback: string) => fallback;
	return { useScopedT: () => t, useI18n: () => ({ t }) };
});
vi.mock("@/contexts/ShortcutsContext", () => ({
	useShortcuts: () => ({ shortcuts: shortcuts }),
}));
const shortcuts = {
	addZoom: { key: "z", ctrl: false, shift: false, alt: false, meta: false },
};
vi.mock("../controllers/editorControllers", () => ({
	useEditingController: () => ({ zoomCommands: {} }),
}));
vi.mock("../state/editorStore", () => ({
	useEditorTimeline: () => ({ edit: { zoomRegions: [region] }, update }),
	useEditorAppearance: () => ({}),
	useEditorRefs: () => ({ timelineRef: { current: { suggestZooms } } }),
	useSceneGroup: () => ({ value: { zoomInDurationMs: 200, zoomOutDurationMs: 200 } }),
}));
vi.mock("./CameraMotionPicker", () => ({
	CameraMotionPicker: () => null,
	useMotionPreset: () => ({ activePresetId: "smooth" }),
}));
vi.mock("@/components/ui/choice-group", () => ({
	ChoiceGroup: (props: typeof presets) => {
		presets = props;
		return props.children;
	},
	ChoiceItem: ({ children }: { children: string }) => children,
}));
vi.mock("@/components/ui/button", () => ({
	Button: (props: Parameters<typeof Button>[0]) => {
		if (
			Array.isArray(props.children) &&
			props.children.includes("Regenerate auto zooms (replace)")
		)
			regenerate = props.onClick as () => void;
		if (
			Array.isArray(props.children) &&
			props.children.some(
				(child) =>
					typeof child === "object" &&
					child !== null &&
					"props" in child &&
					(child as { props?: { children?: unknown } }).props?.children ===
						"Suggest zooms from cursor",
			)
		)
			suggestButton = props.onClick as () => void;
		if (props.children === "Analyzing recording…") editorial(props.disabled);
		return (
			<button type="button" disabled={props.disabled}>
				{props.children}
			</button>
		);
	},
}));

function render(props: ZoomTabProps = {}) {
	return renderToStaticMarkup(<ZoomTab {...props} />);
}

it("defaults to Balanced, lists the actual scale and replaces only automatic zooms before suggesting", () => {
	const html = render();
	expect(html).toContain("2.75×");
	expect(html).not.toContain("Editorial AI zoom");
	expect(presets.value).toBe("balanced");
	regenerate();
	const retained = [{ source: "manual", mode: "auto" }, { mode: "manual" }];
	expect(
		update.mock.lastCall?.[1]([
			...retained,
			{ source: "auto", mode: "manual" },
			{},
			{ mode: "auto" },
		]),
	).toEqual(retained);
	expect(suggestZooms).toHaveBeenCalledOnce();
});
it("passes the controlled preset to regeneration and disables editorial analysis while running", () => {
	const onRegenerateAutoZooms = vi.fn(),
		onAutoZoomPresetChange = vi.fn();
	render({
		autoZoomPreset: "subtle",
		onAutoZoomPresetChange,
		onRegenerateAutoZooms,
		onRunEditorialAiZoom: vi.fn(),
		isRunningEditorialAiZoom: true,
	});
	expect(presets.value).toBe("subtle");
	presets.onValueChange?.("dynamic");
	expect(onAutoZoomPresetChange).toHaveBeenCalledWith("dynamic");
	regenerate();
	expect(onRegenerateAutoZooms).toHaveBeenCalledWith("subtle");
	suggestZooms.mockClear();
	suggestButton();
	expect(suggestZooms).toHaveBeenCalledWith({ preset: "subtle" });
	expect(editorial).toHaveBeenCalledWith(true);
});
