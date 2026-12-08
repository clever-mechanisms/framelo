import { Kbd, Tooltip } from "@heroui/react";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CaretDown, MinusIcon, MusicNotes, Plus, Scissors, TextT } from "@/components/ui/icons";
import { Slider } from "@/components/ui/slider";
import { useI18n } from "@/contexts/I18nContext";
import { TIMELINE_ZOOM_MAX, TIMELINE_ZOOM_STEP } from "../../core/timelineZoom";

/**
 * Timeline actions above the tracks: split, new layers, navigation hint and timeline zoom.
 * One control height for the whole bar (RULES.md "Controls": the timeline toolbar is `xs`).
 */
export function TimelineToolbar({
	splitShortcut,
	onSplit,
	onAddAnnotationLayer,
	onAddAudioLayer,
	zoomLevel,
	onZoomLevelChange,
}: {
	splitShortcut: string;
	onSplit: () => void;
	onAddAnnotationLayer: () => void;
	onAddAudioLayer: () => void;
	zoomLevel: number;
	onZoomLevelChange: (level: number) => void;
}) {
	const { t } = useI18n();
	const splitLabel = t("timeline.toolbar.splitAtPlayhead", "Split at playhead");
	const zoomLabel = t("timeline.toolbar.timelineZoom", "Timeline zoom");
	const hint = t(
		"timeline.toolbar.navigationHint",
		"{{panKey}} + scroll to pan · {{zoomKey}} + scroll to zoom",
		{ panKey: "⇧", zoomKey: "⌘" },
	);

	return (
		<div data-testid="timeline-toolbar" className="flex h-9 shrink-0 items-center gap-1.5 px-3">
			<Tooltip delay={300} closeDelay={0}>
				<Button
					variant="ghost"
					size="xs"
					aria-label={`${splitLabel} (${splitShortcut})`}
					onPress={onSplit}
				>
					<Scissors className="size-3.5" />
					<span className="font-medium">{splitLabel}</span>
				</Button>
				<Tooltip.Content className="flex items-center gap-2 text-xs">
					<span>{splitLabel}</span>
					<Kbd>{splitShortcut}</Kbd>
				</Tooltip.Content>
			</Tooltip>
			<DropdownMenu>
				<DropdownMenuTrigger>
					<Button variant="ghost" size="xs">
						<Plus className="size-3.5" />
						<span className="font-medium">
							{t("editor.toolbar.addLayer", "Add layer")}
						</span>
						<CaretDown className="size-3" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start">
					{/* Plain menu rows (RULES.md "Menus"), each with its lane's icon. */}
					<DropdownMenuItem
						onClick={onAddAnnotationLayer}
						textValue={t("timeline.tracks.annotations", "Text and shapes")}
					>
						<TextT className="size-4 shrink-0 text-muted" />
						{t("timeline.tracks.annotations", "Text and shapes")}
					</DropdownMenuItem>
					<DropdownMenuItem
						onClick={onAddAudioLayer}
						textValue={t("timeline.tracks.audioFile", "Audio file")}
					>
						<MusicNotes className="size-4 shrink-0 text-muted" />
						{t("timeline.tracks.audioFile", "Audio file")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<div className="min-w-0 flex-1" />
			<span
				data-testid="timeline-navigation-hint"
				className="min-w-0 truncate text-2xs text-muted"
				title={hint}
			>
				{hint}
			</span>
			<div className="ms-3 flex shrink-0 items-center gap-1">
				<Button
					variant="ghost"
					size="icon-xs"
					className="text-muted hover:text-foreground"
					aria-label={t("timeline.toolbar.zoomOut", "Zoom out on the timeline")}
					isDisabled={zoomLevel <= 0}
					onPress={() => onZoomLevelChange(Math.max(0, zoomLevel - TIMELINE_ZOOM_STEP))}
				>
					<MinusIcon className="size-3.5" />
				</Button>
				<Slider
					aria-label={zoomLabel}
					min={0}
					max={TIMELINE_ZOOM_MAX}
					step={1}
					value={[zoomLevel]}
					onValueChange={([value]) => onZoomLevelChange(value)}
					className="w-28"
				/>
				<Button
					variant="ghost"
					size="icon-xs"
					className="text-muted hover:text-foreground"
					aria-label={t("timeline.toolbar.zoomIn", "Zoom in on the timeline")}
					isDisabled={zoomLevel >= TIMELINE_ZOOM_MAX}
					onPress={() =>
						onZoomLevelChange(
							Math.min(TIMELINE_ZOOM_MAX, zoomLevel + TIMELINE_ZOOM_STEP),
						)
					}
				>
					<Plus className="size-3.5" />
				</Button>
			</div>
		</div>
	);
}
