import { useEffect } from "react";
import { toast } from "@/components/ui/toast";
import { useI18n, useScopedT } from "@/contexts/I18nContext";

export type UnfinishedRecordingEntry = {
	videoPath: string;
	startedAt: number;
	bytes: number;
	recoverable: boolean;
};

type Translate = (key: string, fallback?: string, vars?: Record<string, string | number>) => string;

type UnfinishedRecordingsApi = Pick<
	Window["electronAPI"],
	| "listUnfinishedRecordings"
	| "recoverUnfinishedRecording"
	| "discardUnfinishedRecording"
	| "setCurrentVideoPath"
	| "switchToEditor"
>;

export function formatRecordingSize(bytes: number) {
	const megabytes = bytes / (1024 * 1024);
	if (megabytes >= 1024) {
		return `${(megabytes / 1024).toFixed(1)} GB`;
	}
	return `${megabytes.toFixed(megabytes >= 100 ? 0 : 1)} MB`;
}

const toastId = (videoPath: string) => `unfinished-recording:${videoPath}`;

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Shows one prompt per recording a crash cut short: recover it (and open it in the
 * editor) or discard it. Dismissing a prompt keeps the recording for the next launch.
 */
export async function offerUnfinishedRecordings(
	api: UnfinishedRecordingsApi,
	t: Translate,
	formatDate: (time: number) => string,
) {
	const recover = async (entry: UnfinishedRecordingEntry) => {
		const id = toastId(entry.videoPath);
		toast.info(t("unfinishedRecording.recovering"), { id, duration: Infinity });
		try {
			const result = await api.recoverUnfinishedRecording(entry.videoPath);
			if (!result.success || !result.path) throw new Error(result.error);
			toast.dismiss(id);
			await api.setCurrentVideoPath(result.path);
			await api.switchToEditor();
		} catch (error) {
			toast.error(t("unfinishedRecording.recoverFailed"), {
				id,
				description: describeError(error),
			});
		}
	};

	const discard = async (entry: UnfinishedRecordingEntry) => {
		const id = toastId(entry.videoPath);
		const result = await api
			.discardUnfinishedRecording(entry.videoPath)
			.catch((error: unknown) => ({ success: false, error: describeError(error) }));
		if (result.success) {
			toast.dismiss(id);
		} else {
			toast.error(t("unfinishedRecording.discardFailed"), { id, description: result.error });
		}
	};

	const result = await api.listUnfinishedRecordings();
	if (!result.success) return;
	for (const entry of result.recordings) {
		const date = entry.startedAt > 0 ? formatDate(entry.startedAt) : "";
		toast.warning(t("unfinishedRecording.title"), {
			id: toastId(entry.videoPath),
			description: entry.recoverable
				? t("unfinishedRecording.description", undefined, {
						date,
						size: formatRecordingSize(entry.bytes),
					})
				: t("unfinishedRecording.unrecoverable", undefined, { date }),
			duration: Infinity,
			// Recover and Discard sit as one row under the description; with nothing to
			// recover, Discard is the toast's only action, in that same row so stacked
			// prompts line up.
			actionPlacement: "below",
			action: entry.recoverable
				? { label: t("unfinishedRecording.recover"), onClick: () => void recover(entry) }
				: { label: t("unfinishedRecording.discard"), onClick: () => void discard(entry) },
			secondaryAction: entry.recoverable
				? { label: t("unfinishedRecording.discard"), onClick: () => void discard(entry) }
				: undefined,
		});
	}
}

/** Offers the recordings a crash cut short, once per launch (the HUD mounts once). */
export function useUnfinishedRecordings() {
	const t = useScopedT("launch");
	const { locale } = useI18n();

	// biome-ignore lint/correctness/useExhaustiveDependencies: Offered once per launch; a language change must not offer the recordings again.
	useEffect(() => {
		const api = window.electronAPI;
		if (typeof api?.listUnfinishedRecordings !== "function") return;
		let cancelled = false;
		// React's development double mount: only the effect that stays may show prompts.
		const timer = window.setTimeout(() => {
			if (cancelled) return;
			void offerUnfinishedRecordings(api, t, (time) =>
				new Date(time).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }),
			).catch((error: unknown) => {
				console.warn("Failed to look for unfinished recordings:", error);
			});
		}, 0);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, []);
}
