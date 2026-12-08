import { Card } from "@heroui/react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { CaretDown } from "@/components/ui/icons";
import { type Translator, useI18n } from "@/contexts/I18nContext";
import type { EditorEffectSection } from "@/lib/editorSections";
import { formatInspectorSpan, getAudioFileName, type InspectorItem } from "./inspectorItem";
import { getInspectorTabLabel } from "./inspectorTabs";

const HEADER_CLASS = "flex min-h-14 shrink-0 items-center gap-3 px-5 py-3";

/** Tab header: the tab title plus its Reset button or on/off switch. */
export function InspectorHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
	return (
		<header className={`${HEADER_CLASS} justify-between`}>
			{/* One line in every language: the actions give way first (e.g. French "Sous-titres"). */}
			<Card.Title className="whitespace-nowrap text-md font-semibold">{title}</Card.Title>
			{actions}
		</header>
	);
}

function getInspectorItemLabel(t: Translator, item: InspectorItem): string {
	const index = item.index;
	switch (item.kind) {
		case "zoom":
			return t("settings.inspector.itemZoom", "Zoom {{index}}", { index });
		case "clip":
			return t("settings.inspector.itemClip", "Clip {{index}}", { index });
		case "caption":
			return t("settings.inspector.itemCaption", "Caption {{index}}", { index });
		case "audio":
			return (
				getAudioFileName(item.region) ??
				t("settings.inspector.itemAudio", "Audio {{index}}", { index })
			);
		case "annotation":
			switch (item.region.type) {
				case "image":
					return t("settings.inspector.itemImage", "Image {{index}}", { index });
				case "figure":
					return t("settings.inspector.itemArrow", "Arrow {{index}}", { index });
				case "blur":
					return t("settings.inspector.itemBlur", "Blur {{index}}", { index });
				default:
					return t("settings.inspector.itemText", "Text {{index}}", { index });
			}
	}
}

/**
 * Header of a selected timeline item: `‹ Parent tab / Item name` and the item's time range.
 * Clicking the parent tab clears the selection and returns to that tab.
 */
export function InspectorBreadcrumb({
	item,
	onBack,
	actions,
}: {
	item: InspectorItem;
	onBack: (tab: EditorEffectSection) => void;
	actions?: ReactNode;
}) {
	const { t } = useI18n();
	const parentLabel = getInspectorTabLabel(t, item.parentTab);
	return (
		<header className={HEADER_CLASS}>
			<nav
				aria-label={t("settings.inspector.breadcrumb", "Inspector breadcrumb")}
				className="flex min-w-0 flex-1 items-center gap-1.5"
			>
				<Button
					variant="ghost"
					size="xs"
					type="button"
					className="-ms-2 shrink-0 gap-1 ps-2 pe-1.5 text-sm text-accent"
					aria-label={t("settings.inspector.backTo", "Back to {{tab}}", {
						tab: parentLabel,
					})}
					onClick={() => onBack(item.parentTab)}
				>
					<CaretDown className="size-3.5 rotate-90" aria-hidden="true" />
					{parentLabel}
				</Button>
				<span aria-hidden="true" className="text-muted">
					/
				</span>
				<Card.Title
					className="min-w-0 truncate ps-0.5 text-md font-semibold"
					aria-current="page"
					title={getInspectorItemLabel(t, item)}
				>
					{getInspectorItemLabel(t, item)}
				</Card.Title>
			</nav>
			<span className="shrink-0 text-xs tabular-nums text-muted" data-inspector-item-range>
				{formatInspectorSpan(item.span)}
			</span>
			{actions}
		</header>
	);
}
