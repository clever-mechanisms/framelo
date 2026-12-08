import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { isHexWallpaper } from "@/lib/scene/frame/lookConstants";
import type { CursorClickEffectStyle } from "@/lib/scene/model/cursor";
import { DEFAULT_CURSOR_CLICK_EFFECT_COLOR } from "@/lib/scene/model/cursor";
import { CURSOR_CLICK_EFFECT_OPTIONS } from "./cursorConstants";
import { BUILTIN_CURSOR_PREVIEW_FRAME_SIZE } from "./cursorPreviews";

function hexToRgba(hex: string, alpha: number) {
	const normalized = isHexWallpaper(hex) ? hex : DEFAULT_CURSOR_CLICK_EFFECT_COLOR;
	const value =
		normalized.length === 4
			? `#${normalized[1]}${normalized[1]}${normalized[2]}${normalized[2]}${normalized[3]}${normalized[3]}`
			: normalized;
	const color = Number.parseInt(value.slice(1), 16);
	const red = (color >> 16) & 255;
	const green = (color >> 8) & 255;
	const blue = color & 255;
	return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function CursorClickEffectPreview({
	effect,
	color = DEFAULT_CURSOR_CLICK_EFFECT_COLOR,
}: {
	effect: CursorClickEffectStyle;
	color?: string;
}) {
	return (
		<div
			// The effect color is picked for the video; on a dark chip its faint rings need a lift.
			className="relative flex items-center justify-center dark:brightness-150"
			style={{
				width: `${BUILTIN_CURSOR_PREVIEW_FRAME_SIZE}px`,
				height: `${BUILTIN_CURSOR_PREVIEW_FRAME_SIZE}px`,
			}}
		>
			{effect === "none" ? (
				<svg
					className="absolute size-10 text-foreground/40"
					viewBox="0 0 40 40"
					aria-hidden="true"
				>
					<circle
						cx="20"
						cy="20"
						r="11.5"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.8"
						opacity="0.75"
					/>
					<path
						d="M12.5 27.5 27.5 12.5"
						fill="none"
						stroke="currentColor"
						strokeLinecap="round"
						strokeWidth="2.2"
						opacity="0.92"
					/>
				</svg>
			) : null}
			{effect === "ripple" ? (
				<svg
					className="absolute size-12"
					style={{ color }}
					viewBox="0 0 48 48"
					aria-hidden="true"
				>
					<circle
						cx="24"
						cy="24"
						r="13"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						opacity="0.72"
					/>
				</svg>
			) : null}
			{effect === "spotlight" ? (
				<svg
					className="absolute size-12"
					style={{ color: hexToRgba(color, 0.92) }}
					viewBox="0 0 48 48"
					aria-hidden="true"
				>
					<g fill="none" stroke="currentColor">
						<circle cx="24" cy="24" r="13.5" strokeWidth="1.5" opacity="0.3" />
						<circle cx="24" cy="24" r="9.75" strokeWidth="1.7" opacity="0.56" />
					</g>
				</svg>
			) : null}
			{effect === "echo" ? (
				<svg
					className="absolute size-12"
					style={{ color: hexToRgba(color, 0.92) }}
					viewBox="0 0 48 48"
					aria-hidden="true"
				>
					<g fill="none" stroke="currentColor">
						<circle cx="24" cy="24" r="9" strokeWidth="1.8" opacity="0.72" />
						<circle cx="24" cy="24" r="14.5" strokeWidth="1.5" opacity="0.4" />
						<circle
							cx="24"
							cy="24"
							r="4.25"
							fill="currentColor"
							opacity="0.22"
							stroke="none"
						/>
					</g>
				</svg>
			) : null}
		</div>
	);
}

/** Click effect picker: No effect / Ripple / Spotlight / Echo, each with a preview and its name. */
export function CursorClickEffectCards({
	label,
	activeEffectId,
	effectColor,
	onApply,
	tSettings,
}: {
	/** Accessible name of the picker. */
	label: string;
	activeEffectId: CursorClickEffectStyle;
	effectColor: string;
	onApply: (effectId: CursorClickEffectStyle) => void;
	tSettings: (key: string, fallback?: string) => string;
}) {
	return (
		<ChoiceGroup
			type="single"
			value={activeEffectId}
			onValueChange={(value) => {
				if (value) {
					onApply(value as CursorClickEffectStyle);
				}
			}}
			className="grid grid-cols-4 gap-2"
			aria-label={label}
		>
			{CURSOR_CLICK_EFFECT_OPTIONS.map((effect) => {
				const name = tSettings(`cursor.effects.${effect.id}.label`, effect.label);
				const description = tSettings(
					`cursor.effects.${effect.id}.description`,
					effect.description,
				);

				return (
					<ChoiceItem
						key={effect.id}
						value={effect.id}
						aria-label={name}
						title={description}
						className="h-auto min-w-0 items-start px-0.5 pb-2 pt-1"
					>
						<div className="flex min-w-0 flex-col items-center gap-0.5">
							<CursorClickEffectPreview effect={effect.id} color={effectColor} />
							{/* Names wrap between words only (Korean too); every locale keeps its words short enough for the tile. */}
							<span className="max-w-full text-balance break-keep text-center text-xs leading-tight">
								{name}
							</span>
						</div>
					</ChoiceItem>
				);
			})}
		</ChoiceGroup>
	);
}
