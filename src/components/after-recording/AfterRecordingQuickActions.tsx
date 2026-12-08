import { Button } from "@/components/ui/button";
import { Copy, FolderOpen, Play, Trash } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import type { AfterRecordingCardAction } from "@/lib/afterRecording";
import styles from "../launch/AfterRecordingCardWindow.module.css";

export type CardStatus = "idle" | "busy" | "copied" | "exportingGif" | "confirmDelete";

export function AfterRecordingQuickActions({
	status,
	busy,
	gifReady,
	progress,
	setStatus,
	run,
}: {
	status: CardStatus;
	busy: boolean;
	gifReady: boolean;
	progress: number;
	setStatus: (status: CardStatus) => void;
	run: (action: AfterRecordingCardAction) => Promise<void>;
}) {
	const t = useScopedT("launch");
	return status === "confirmDelete" ? (
		<div className={styles.actions}>
			<p className={styles.confirmText}>
				{t(
					"afterRecordingCard.deleteConfirm",
					"Move the recording and its files to the Trash?",
				)}
			</p>
			<Button variant="ghost" size="sm" onClick={() => setStatus("idle")}>
				{t("afterRecordingCard.cancel", "Cancel")}
			</Button>
			<Button variant="destructive" size="sm" onClick={() => void run("delete")}>
				{t("afterRecordingCard.delete", "Delete")}
			</Button>
		</div>
	) : (
		<div className={styles.actions}>
			<Button
				size="sm"
				title={t("afterRecordingCard.edit", "Edit") + " (⌘E)"}
				disabled={busy}
				onClick={() => void run("edit")}
			>
				{t("afterRecordingCard.edit", "Edit")}
			</Button>
			<Button
				variant="ghost"
				size="sm"
				disabled={busy}
				title={
					gifReady
						? t("afterRecordingCard.copyGif", "Copy GIF")
						: t("afterRecordingCard.quickGif", "Quick GIF")
				}
				onClick={() => void run("quickGif")}
			>
				{status === "exportingGif"
					? Math.round(progress * 100) + "%"
					: gifReady
						? "✓ GIF"
						: "GIF"}
			</Button>
			<span className={styles.spacer} />
			<Button
				variant="ghost"
				size="icon-sm"
				title={t("afterRecordingCard.open", "Open")}
				disabled={busy}
				onClick={() => void run("open")}
			>
				<Play />
			</Button>
			<Button
				variant="ghost"
				size="icon-sm"
				title={
					status === "copied"
						? t("afterRecordingCard.copied", "Copied")
						: t("afterRecordingCard.copy", "Copy to clipboard") + " (⌘C)"
				}
				disabled={busy}
				onClick={() => void run("copy")}
			>
				<Copy weight={status === "copied" ? "fill" : undefined} />
			</Button>
			<Button
				variant="ghost"
				size="icon-sm"
				title={t("afterRecordingCard.reveal", "Show in folder") + " (⌘R)"}
				disabled={busy}
				onClick={() => void run("reveal")}
			>
				<FolderOpen />
			</Button>
			<Button
				variant="ghost"
				size="icon-sm"
				title={t("afterRecordingCard.delete", "Delete")}
				disabled={busy}
				onClick={() => setStatus("confirmDelete")}
			>
				<Trash />
			</Button>
		</div>
	);
}
