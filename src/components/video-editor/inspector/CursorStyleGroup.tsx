import { useState } from "react";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { CaretDown } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import type { CursorStyle } from "@/lib/scene/model/cursor";
import { cn } from "@/lib/utils";
import { DISCLOSURE_TRIGGER_CLASS } from "../controls/FineTune";
import { InspectorGroup } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import type { SceneGroupProp } from "../state/useAppearanceState";
import {
	COMMON_CURSOR_STYLE_OPTIONS,
	formatCursorMultiplier,
	MORE_CURSOR_STYLE_OPTIONS,
} from "./cursorConstants";
import { CursorStylePreview, useBuiltInCursorPreviewUrls } from "./cursorPreviews";

export type CursorStyleSettingsProps = { cursor: SceneGroupProp<"cursor"> };

const CURSOR_SMOOTHING_MAX = 2;

/** The cursor picture (common styles first, the rest behind "More styles"), size and smoothing. */
export function CursorStyleGroup({
	className,
	cursor,
}: CursorStyleSettingsProps & { className: string }) {
	const { style: cursorStyle, size: cursorSize, smoothing: cursorSmoothing } = cursor.value;
	const tSettings = useScopedT("settings");
	const cursorPreviewUrls = useBuiltInCursorPreviewUrls();
	const selectedIsMoreStyle = MORE_CURSOR_STYLE_OPTIONS.some(
		(option) => option.value === cursorStyle,
	);
	const [moreStylesOpen, setMoreStylesOpen] = useState(selectedIsMoreStyle);
	const showMoreStyles = moreStylesOpen || selectedIsMoreStyle;
	const styleOptions = showMoreStyles
		? [...COMMON_CURSOR_STYLE_OPTIONS, ...MORE_CURSOR_STYLE_OPTIONS]
		: COMMON_CURSOR_STYLE_OPTIONS;

	return (
		<InspectorGroup className={className} title={tSettings("cursor.style", "Style")}>
			<div className="flex flex-col gap-1.5">
				<ChoiceGroup
					type="single"
					value={cursorStyle}
					onValueChange={(value) => {
						if (value) cursor.onChange({ style: value as CursorStyle });
					}}
					className="grid grid-cols-3 gap-2"
					aria-label={tSettings("cursor.styleGrid", "Cursor style")}
				>
					{styleOptions.map((option) => {
						const name = tSettings(
							`effects.cursorStyleOptions.${option.value}`,
							option.label,
						);
						return (
							<ChoiceItem
								key={option.value}
								value={option.value}
								title={name}
								aria-label={name}
								className="h-auto min-w-0 items-start px-1.5 pb-2 pt-1"
							>
								<div className="flex min-w-0 flex-col items-center gap-0.5">
									<CursorStylePreview
										style={option.value}
										previewUrls={cursorPreviewUrls}
									/>
									<span className="max-w-full text-balance break-words text-center text-xs leading-tight hyphens-auto">
										{name}
									</span>
								</div>
							</ChoiceItem>
						);
					})}
				</ChoiceGroup>
				{selectedIsMoreStyle ? null : (
					<button
						type="button"
						className={cn("self-start", DISCLOSURE_TRIGGER_CLASS)}
						aria-expanded={showMoreStyles}
						onClick={() => setMoreStylesOpen((open) => !open)}
					>
						{showMoreStyles
							? tSettings("cursor.fewerStyles", "Fewer styles")
							: tSettings("cursor.moreStyles", "More styles")}
						<CaretDown
							className={cn(
								"size-3.5 transition-transform duration-150",
								showMoreStyles && "rotate-180",
							)}
							aria-hidden="true"
						/>
					</button>
				)}
			</div>
			<SliderControl
				label={tSettings("cursor.size", "Size")}
				value={cursorSize}
				min={0.5}
				max={10}
				step={0.05}
				onChange={(v) => cursor.onChange({ size: v })}
				formatValue={formatCursorMultiplier}
			/>
			<SliderControl
				label={tSettings("cursor.smoothing", "Smoothing")}
				value={cursorSmoothing}
				min={0}
				max={CURSOR_SMOOTHING_MAX}
				step={0.01}
				onChange={(v) => cursor.onChange({ smoothing: v })}
				formatValue={(v) =>
					v <= 0
						? tSettings("effects.off", "Off")
						: `${Math.round((v / CURSOR_SMOOTHING_MAX) * 100)}%`
				}
			/>
		</InspectorGroup>
	);
}
