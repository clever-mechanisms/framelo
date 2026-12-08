import { Description } from "@heroui/react";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { Plus, Trash } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import {
	type AnnotationMask,
	type AnnotationMaskEffect,
	formatMaskKeyframeTime,
	isSensitiveMaskEffect,
	listMaskKeyframeTimes,
	MASK_EFFECT_CONTRACT,
	MAX_MASK_FADE_MS,
	resolveMaskState,
} from "@/lib/scene/frame/annotationMask";
import {
	addMaskKeyframe,
	clearMaskKeyframes,
	getMaskKeyframeTime,
	removeMaskKeyframe,
	setAnnotationMaskEffect,
	upsertKeyframe,
} from "@/lib/scene/frame/annotationMaskEditing";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { cn } from "@/lib/utils";
import {
	HINT_CLASS,
	InspectorGroup,
	LIST_ROW_CLASS,
	ResetButton,
	SEGMENT_ITEM_CLASS,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { usePlayheadTime } from "../videoPlayback/playheadStore";

type MaskEdit = (edit: (annotation: AnnotationRegion) => AnnotationRegion) => void;
type EffectChoice = AnnotationMaskEffect | "classic";

const EFFECT_CHOICES: Array<{ value: EffectChoice; key: string; fallback: string }> = [
	{ value: "classic", key: "effectClassic", fallback: "Classic blur" },
	{ value: "blur", key: "effectSoftBlur", fallback: "Soft blur" },
	{ value: "pixelate", key: "effectPixelate", fallback: "Pixelate" },
	{ value: "spotlight", key: "effectSpotlight", fallback: "Spotlight" },
];

const percent = (value: number) => `${Math.round(value * 100)}%`;

function withMask(
	annotation: AnnotationRegion,
	patch: (mask: AnnotationMask) => Partial<AnnotationMask>,
): AnnotationRegion {
	const mask = annotation.mask;
	return mask ? { ...annotation, mask: { ...mask, ...patch(mask) } } : annotation;
}

/**
 * Sets the strength: as a keyframe at the playhead once the strength is keyframed (and the
 * playhead is inside the mask), otherwise as the mask's one value.
 */
function intensityPatch(
	mask: AnnotationMask,
	value: number,
	relativeMs: number | null,
): Partial<AnnotationMask> {
	if (mask.keyframes.intensity.length === 0 || relativeMs === null) return { intensity: value };
	return {
		keyframes: {
			...mask.keyframes,
			intensity: upsertKeyframe(mask.keyframes.intensity, { timeMs: relativeMs, value }),
		},
	};
}

/** Effect, settings and keyframes of a blur annotation (pixelate, soft blur, spotlight). */
export function AnnotationMaskSection({
	annotation,
	onMaskEdit,
}: {
	annotation: AnnotationRegion;
	onMaskEdit: MaskEdit;
}) {
	const t = useScopedT("editor");
	const playheadMs = usePlayheadTime() * 1000;
	const mask = annotation.mask;
	const effect: EffectChoice = mask?.effect ?? "classic";
	const relativeMs = getMaskKeyframeTime(annotation, playheadMs);
	const keyframeTimes = listMaskKeyframeTimes(mask);
	const resolveAtMs = relativeMs === null ? annotation.startMs : playheadMs;
	const resolved = mask ? resolveMaskState(annotation, resolveAtMs) : null;

	const setIntensity = (value: number) =>
		onMaskEdit((current) =>
			withMask(current, (currentMask) => intensityPatch(currentMask, value, relativeMs)),
		);

	return (
		<>
			<InspectorGroup title={t("annotationMasks.effect", "Effect")}>
				<ChoiceGroup
					aria-label={t("annotationMasks.effect", "Effect")}
					value={effect}
					onValueChange={(value) =>
						onMaskEdit((current) =>
							setAnnotationMaskEffect(
								current,
								value === "classic" ? undefined : (value as AnnotationMaskEffect),
							),
						)
					}
					className="grid grid-cols-2 gap-2"
				>
					{EFFECT_CHOICES.map((choice) => (
						<ChoiceItem
							key={choice.value}
							value={choice.value}
							className={SEGMENT_ITEM_CLASS}
						>
							{t(`annotationMasks.${choice.key}`, choice.fallback)}
						</ChoiceItem>
					))}
				</ChoiceGroup>
				{mask ? (
					<Description className={HINT_CLASS}>
						{mask.effect === "spotlight"
							? t(
									"annotationMasks.spotlightDescription",
									"Dims everything outside the box.",
								)
							: t(
									"annotationMasks.sensitiveDescription",
									"Hides what is under the box and follows zooms.",
								)}
					</Description>
				) : null}

				{mask && isSensitiveMaskEffect(mask.effect) ? (
					<>
						<SliderControl
							label={
								mask.effect === "pixelate"
									? t("annotationMasks.pixelSize", "Pixel size")
									: t("annotationMasks.blurAmount", "Blur amount")
							}
							value={mask.amount}
							min={MASK_EFFECT_CONTRACT.minAmount}
							max={MASK_EFFECT_CONTRACT.maxAmount}
							step={1}
							onChange={(amount) =>
								onMaskEdit((current) => withMask(current, () => ({ amount })))
							}
							formatValue={(value) => String(Math.round(value))}
						/>
						<SliderControl
							label={t("annotationMasks.softEdge", "Soft edge")}
							value={mask.feather}
							min={0}
							max={1}
							step={0.01}
							onChange={(feather) =>
								onMaskEdit((current) => withMask(current, () => ({ feather })))
							}
							formatValue={percent}
						/>
					</>
				) : null}

				{mask?.effect === "spotlight" && resolved ? (
					<>
						<SliderControl
							label={t("annotationMasks.darkness", "Darkness")}
							value={mask.darkness}
							min={0}
							max={1}
							step={0.01}
							onChange={(darkness) =>
								onMaskEdit((current) => withMask(current, () => ({ darkness })))
							}
							formatValue={percent}
						/>
						<SliderControl
							label={t("annotationMasks.strength", "Strength")}
							value={resolved.intensity}
							min={0}
							max={1}
							step={0.01}
							onChange={setIntensity}
							formatValue={percent}
						/>
						<SliderControl
							label={t("annotationMasks.fade", "Fade in and out")}
							value={mask.fadeMs}
							min={0}
							max={MAX_MASK_FADE_MS}
							step={50}
							onChange={(fadeMs) =>
								onMaskEdit((current) => withMask(current, () => ({ fadeMs })))
							}
							formatValue={(value) => formatMaskKeyframeTime(value)}
						/>
					</>
				) : null}
			</InspectorGroup>

			{mask ? (
				<MaskKeyframesGroup
					keyframeTimes={keyframeTimes}
					relativeMs={relativeMs}
					playheadMs={playheadMs}
					onMaskEdit={onMaskEdit}
				/>
			) : null}
		</>
	);
}

/** The keyframe list of a mask: add at the playhead, remove one, or clear them all. */
function MaskKeyframesGroup({
	keyframeTimes,
	relativeMs,
	playheadMs,
	onMaskEdit,
}: {
	keyframeTimes: number[];
	relativeMs: number | null;
	playheadMs: number;
	onMaskEdit: MaskEdit;
}) {
	const t = useScopedT("editor");
	return (
		<InspectorGroup
			title={t("annotationMasks.keyframes", "Keyframes")}
			action={
				keyframeTimes.length > 0 ? (
					<ResetButton
						label={t("annotationMasks.clearKeyframes", "Clear")}
						ariaLabel={t("annotationMasks.clearKeyframesLabel", "Clear keyframes")}
						onClick={() =>
							onMaskEdit((current) =>
								clearMaskKeyframes(
									current,
									relativeMs === null ? current.startMs : playheadMs,
								),
							)
						}
					/>
				) : undefined
			}
		>
			<Description className={HINT_CLASS}>
				{relativeMs === null
					? t(
							"annotationMasks.keyframesOutside",
							"Move the playhead inside the mask to add a keyframe.",
						)
					: t(
							"annotationMasks.keyframesHint",
							"Add a keyframe, move the playhead, then move or resize the box. The mask moves smoothly between keyframes.",
						)}
			</Description>
			<Button
				variant="secondary"
				size="sm"
				className="w-full"
				isDisabled={relativeMs === null}
				onPress={() => {
					if (relativeMs === null) return;
					onMaskEdit((current) => addMaskKeyframe(current, relativeMs));
				}}
			>
				<Plus className="size-4" />
				{t("annotationMasks.addKeyframe", "Add keyframe at playhead")}
			</Button>
			{keyframeTimes.length > 0 ? (
				// Keyframe list on the inspector list-row recipe; the keyframe under the
				// playhead is the neutral selected row.
				<ul className="flex flex-col">
					{keyframeTimes.map((timeMs) => (
						<li
							key={timeMs}
							className={cn(
								LIST_ROW_CLASS,
								"justify-between pe-1 hover:bg-transparent",
								relativeMs !== null && Math.abs(relativeMs - timeMs) < 1
									? "bg-default font-medium text-foreground hover:bg-default"
									: "text-muted",
							)}
						>
							<span className="text-xs tabular-nums">
								{formatMaskKeyframeTime(timeMs)}
							</span>
							<Button
								variant="ghost"
								size="icon-xs"
								className="text-muted hover:text-danger"
								aria-label={t(
									"annotationMasks.removeKeyframe",
									"Remove keyframe at {{time}}",
									{ time: formatMaskKeyframeTime(timeMs) },
								)}
								onPress={() =>
									onMaskEdit((current) => removeMaskKeyframe(current, timeMs))
								}
							>
								<Trash className="size-3.5" />
							</Button>
						</li>
					))}
				</ul>
			) : null}
		</InspectorGroup>
	);
}
