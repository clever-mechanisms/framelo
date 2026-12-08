import {
	ChatCircle as MessageSquare,
	MusicNotes as Music,
	MagnifyingGlassPlus as ZoomIn,
} from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import blockStyles from "../ItemGlass.module.css";
import { getItemTitle, getZoomDepthLabel, type ItemVariant } from "./itemLabels";

const VARIANT_ICONS: Partial<Record<ItemVariant, typeof MessageSquare>> = {
	audio: Music,
};

/** What the label's content depends on. */
interface LabelContent {
	variant: ItemVariant;
	embedded: boolean;
	clipSpeedLabel: string | null;
	zoomDepth: number;
	zoomScale?: number;
	zoomModeShortLabel: string;
	children: React.ReactNode;
}

interface ItemLabelProps extends LabelContent {
	zoomModeLabel: string;
	timeLabel: string;
}

/** What the label shows: speed for a clip, depth and mode for a zoom, otherwise icon and name. */
function renderLabelContent({
	variant,
	embedded,
	clipSpeedLabel,
	zoomDepth,
	zoomScale,
	zoomModeShortLabel,
	children,
}: LabelContent) {
	if (variant === "clip") {
		return (
			<span className="rounded-sm bg-black/65 px-1.5 py-0.5 text-white tabular-nums">
				{clipSpeedLabel}
			</span>
		);
	}
	if (variant === "zoom") {
		return (
			<>
				<ZoomIn aria-hidden="true" className="zoom-icon size-3 shrink-0" />
				<span className="zoom-value whitespace-nowrap">
					{getZoomDepthLabel(zoomDepth, zoomScale)}
					<span className="zoom-mode font-normal">{zoomModeShortLabel}</span>
				</span>
			</>
		);
	}
	if (embedded) return <span className="truncate">{children}</span>;
	const Icon = VARIANT_ICONS[variant] ?? MessageSquare;
	return (
		<>
			<Icon className="size-3 shrink-0" />
			<span className="truncate">{children}</span>
		</>
	);
}

/** A block's label, with a tooltip naming what the block is and its time range. */
export function ItemLabel({ zoomModeLabel, timeLabel, ...content }: ItemLabelProps) {
	const { variant, zoomDepth, children } = content;
	return (
		<div
			title={getItemTitle(
				variant === "zoom",
				zoomDepth,
				zoomModeLabel,
				children,
				timeLabel,
				content.zoomScale,
			)}
			className={cn(blockStyles.content, "text-2xs font-medium")}
		>
			{renderLabelContent(content)}
		</div>
	);
}
