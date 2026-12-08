import { Card, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { memo, type ReactNode, useMemo } from "react";
import type { Translator } from "@/contexts/I18nContext";
import type { EditorEffectSection } from "../../../lib/editorSections";
import { Inspector } from "../inspector/Inspector";
import { useInspectorItem } from "../inspector/inspectorStore";
import { getInspectorTabs } from "../inspector/inspectorTabs";
import { useEditorSession } from "../state/editorStore";

/**
 * Height of the rail in its compact form (shown when the window is short). The timeline
 * leaves at least this much room above it, so every tab stays visible and clickable.
 */
export const INSPECTOR_RAIL_COMPACT_HEIGHT_PX = 321;

type Props = {
	panelContent?: ReactNode;
	t: Translator;
	/** Opens a tab and clears the timeline selection (rail buttons and breadcrumbs). */
	setActiveSection: (section: EditorEffectSection) => void;
};

/** The labeled inspector rail and the panel of the active tab or selected item. */
function EditorSidebarView({ t, setActiveSection, panelContent }: Props) {
	const tabs = useMemo(() => getInspectorTabs(t), [t]);
	const { activeEffectSection } = useEditorSession();
	const item = useInspectorItem();
	// The rail highlights the selected item's parent tab, or the active tab.
	const railTab = item?.parentTab ?? activeEffectSection;
	return (
		<div className="flex min-h-0 shrink-0 pb-3 pr-2">
			{/* A size container, so short windows get the compact rail; it scrolls as a last resort.
			    Its scrollbar stays hidden: the timeline leaves room for every tab, so at most the
			    trailing padding (5px at the minimum window height) is ever out of view. */}
			<nav
				aria-label={t("settings.sections.title", "Editor tools")}
				className="w-[72px] shrink-0 overflow-y-auto overscroll-contain scrollbar-none [container-type:size]"
			>
				<ToggleButtonGroup
					orientation="vertical"
					isDetached
					// Below the full rail's height the buttons tighten up. Full: seven 59px tabs
					// (icons keep HeroUI's 4px margins), 4px gaps, 10px ends = 457px.
					className="w-full items-stretch gap-1 px-1 py-2.5 [@container(max-height:460px)]:gap-0.5 [@container(max-height:460px)]:py-1"
					selectionMode="single"
					disallowEmptySelection
					selectedKeys={panelContent ? [] : [railTab]}
					onSelectionChange={(keys) => {
						const key = Array.from(keys)[0];
						if (key) setActiveSection(key as EditorEffectSection);
					}}
				>
					{tabs.map((tab) => {
						const active = !panelContent && railTab === tab.id;
						return (
							<ToggleButton
								key={tab.id}
								id={tab.id}
								variant="ghost"
								className="h-auto w-full flex-col gap-1 rounded-lg px-0 py-2 text-2xs font-medium leading-none [@container(max-height:460px)]:py-1"
							>
								<tab.icon
									weight={active ? "fill" : "regular"}
									className="size-5 [@container(max-height:460px)]:my-0"
								/>
								<span className="max-w-full truncate">{tab.label}</span>
							</ToggleButton>
						);
					})}
				</ToggleButtonGroup>
			</nav>
			<aside
				aria-label={panelContent ? t("editor.header.clips", "Recordings") : undefined}
				className="editor-inspector flex w-[320px] min-h-0 flex-col"
			>
				<Card className="min-h-0 flex-1 gap-0 overflow-hidden p-0">
					{panelContent ?? (
						<Inspector
							item={item}
							activeSection={activeEffectSection}
							onSelectTab={setActiveSection}
						/>
					)}
				</Card>
			</aside>
		</div>
	);
}

/** Memoized: the shell re-renders on project changes; this panel only on its own. */
export const EditorSidebar = memo(EditorSidebarView);
