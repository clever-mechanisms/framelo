// UI after Cap's "Remove fillers" action (apps/web/app/s/[videoId]/edit/TranscriptSidebar.tsx),
// extended with silence cuts and a preview of what one click removes.
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { Scissors } from "@/components/ui/icons";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import {
	FieldRow,
	HINT_CLASS,
	InspectorGroup,
	switchedOffGroupClass,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import { fillerExamples } from "../edits/fillerWords";
import { SILENCE_LENGTH_OPTIONS_MS } from "../edits/silenceRemoval";
import { SILENCE_THRESHOLD_MAX_DB, SILENCE_THRESHOLD_MIN_DB } from "../edits/silenceRemovalOptions";
import type { SilenceRemovalController } from "../hooks/useSilenceRemoval";

function formatSeconds(ms: number, locale: string) {
	return (ms / 1000).toLocaleString(locale, {
		minimumFractionDigits: 1,
		maximumFractionDigits: 1,
	});
}

/** The summary line: what one click would remove, or why there is nothing to remove. */
function silenceStatusText(
	t: ReturnType<typeof useScopedT>,
	locale: string,
	preview: SilenceRemovalController["preview"],
	waitingForPauses: boolean,
	nothingChosen: boolean,
): string {
	if (waitingForPauses) return t("removeSilences.analyzing", "Listening for pauses…");
	if (nothingChosen) {
		return t("removeSilences.nothingChosen", "Turn on pauses or filler words.");
	}
	if (preview.cutCount === 0) return t("removeSilences.none", "Nothing to remove.");
	if (preview.leavesNoVideo) {
		return t("removeSilences.cutAllRefused", "Removing these would leave no video.");
	}
	const seconds = formatSeconds(preview.savedMs, locale);
	if (preview.cutCount === 1) {
		return t("removeSilences.previewOne", "1 cut · saves {{seconds}} s", { seconds });
	}
	return t("removeSilences.previewMany", "{{count}} cuts · saves {{seconds}} s", {
		count: preview.cutCount,
		seconds,
	});
}

/** Audio tab group: cut pauses and filler words in one step, with a preview of the result. */
export function RemoveSilencesSection({ controller }: { controller: SilenceRemovalController }) {
	const t = useScopedT("editor");
	const { locale } = useI18n();
	const {
		status,
		options,
		setOptions,
		preview,
		hasTranscript,
		fillerLanguage,
		skippedFillers,
		analyze,
	} = controller;

	// Silences are detected when the group is first shown, and again when the audio changes.
	useEffect(() => {
		if (status === "idle") analyze();
	}, [analyze, status]);

	const lengthLabel = t("removeSilences.pauseLength", "Shortest pause");
	const formatDb = (db: number) =>
		t("removeSilences.thresholdValue", "{{db}} dB", { db: db.toLocaleString(locale) });
	// "idle" until the recording's audio sources are known and detection starts.
	const waitingForPauses =
		options.removeSilences && (status === "analyzing" || status === "idle");
	const fillersOn = options.removeFillers && hasTranscript;
	const nothingChosen = !options.removeSilences && !fillersOn;

	const statusText = silenceStatusText(t, locale, preview, waitingForPauses, nothingChosen);

	return (
		<InspectorGroup title={t("removeSilences.title", "Remove silences")}>
			<p className={HINT_CLASS}>
				{t(
					"removeSilences.description",
					"Cut pauses and filler words out of the video in one step. Undo brings them back.",
				)}
			</p>
			<ToggleRow
				label={t("removeSilences.pauses", "Pauses")}
				description={t(
					"removeSilences.pausesDescription",
					"Stretches where the recorded audio is quiet.",
				)}
				checked={options.removeSilences}
				onCheckedChange={(removeSilences) => setOptions({ removeSilences })}
			/>
			<FieldRow
				label={lengthLabel}
				className={switchedOffGroupClass(!options.removeSilences)}
			>
				{/* Three short lengths in one row: the segmented track (RULES.md "Choices"). */}
				<div className="w-full">
					<ChoiceGroup
						variant="segmented"
						aria-label={lengthLabel}
						value={String(options.minSilenceMs)}
						onValueChange={(value) => setOptions({ minSilenceMs: Number(value) })}
					>
						{SILENCE_LENGTH_OPTIONS_MS.map((ms) => (
							<ChoiceItem
								key={ms}
								value={String(ms)}
								className="whitespace-nowrap tabular-nums"
							>
								{t("removeSilences.seconds", "{{seconds}} s", {
									seconds: (ms / 1000).toLocaleString(locale, {
										maximumFractionDigits: 1,
									}),
								})}
							</ChoiceItem>
						))}
					</ChoiceGroup>
				</div>
			</FieldRow>
			<div
				className={cn(
					"flex flex-col gap-1",
					switchedOffGroupClass(!options.removeSilences),
				)}
			>
				<SliderControl
					label={t("removeSilences.threshold", "Silence threshold")}
					value={options.thresholdDb}
					min={SILENCE_THRESHOLD_MIN_DB}
					max={SILENCE_THRESHOLD_MAX_DB}
					step={1}
					onChange={(thresholdDb) => setOptions({ thresholdDb })}
					formatValue={formatDb}
				/>
				<p className={HINT_CLASS}>
					{t(
						"removeSilences.thresholdHint",
						"Quieter sound counts as a pause. Raise it if background noise hides pauses.",
					)}
				</p>
			</div>
			<ToggleRow
				label={t("removeSilences.fillers", "Filler words")}
				description={
					hasTranscript
						? t(
								"removeSilences.fillersDescription",
								"Found in the captions: {{examples}} and similar.",
								{ examples: fillerExamples(fillerLanguage) },
							)
						: t(
								"removeSilences.fillersNeedCaptions",
								"Generate captions in the Captions tab to find filler words.",
							)
				}
				checked={fillersOn}
				disabled={!hasTranscript}
				onCheckedChange={(removeFillers) => setOptions({ removeFillers })}
			/>

			<output className="flex flex-col gap-0.5">
				<p className="text-xs font-medium text-foreground tabular-nums">{statusText}</p>
				{!waitingForPauses && preview.cutCount > 0 && !preview.leavesNoVideo ? (
					<p className={cn(HINT_CLASS, "tabular-nums")}>
						{t(
							"removeSilences.breakdown",
							"Pauses: {{pauses}} · Filler words: {{fillers}}",
							{ pauses: preview.silenceCount, fillers: preview.fillerCount },
						)}
					</p>
				) : null}
				{options.removeSilences && status === "no-audio" ? (
					<p className={HINT_CLASS}>
						{t(
							"removeSilences.noAudio",
							"This video has no recorded sound to check for pauses.",
						)}
					</p>
				) : null}
				{options.removeSilences && status === "error" ? (
					<p className={HINT_CLASS}>
						{t("removeSilences.error", "Pauses could not be detected.")}{" "}
						<Button
							type="button"
							variant="link"
							onClick={analyze}
							className="h-auto min-h-0 min-w-0 px-0 text-xs font-normal text-accent no-underline hover:underline"
						>
							{t("removeSilences.retry", "Try again")}
						</Button>
					</p>
				) : null}
				{fillersOn && skippedFillers > 0 ? (
					<p className={HINT_CLASS}>
						{t(
							"removeSilences.skippedFillers",
							"Filler words overlapping other speech stay: {{count}}",
							{ count: skippedFillers },
						)}
					</p>
				) : null}
			</output>
			<Button
				type="button"
				disabled={waitingForPauses || preview.cutCount === 0 || preview.leavesNoVideo}
				onClick={controller.apply}
				size="sm"
				className="w-full min-w-0"
			>
				<Scissors className="size-4 shrink-0" />
				<span className="truncate">{t("removeSilences.apply", "Remove from video")}</span>
			</Button>
		</InspectorGroup>
	);
}
