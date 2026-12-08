// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/recordings-overlay.tsx
// (one card per new recording: preview, m:ss duration and size, Close / Edit / Open / Copy).
// Cap's Export and shareable-link actions are not ported: export renders in the editor window.
import { Card } from "@heroui/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Copy, FilmStrip, FolderOpen, Play, Trash, X } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import {
	type AfterRecordingCardAction,
	type AfterRecordingCardPayload,
	afterRecordingCardErrorMessage,
	formatCardDuration,
	formatCardSize,
} from "@/lib/afterRecording";
import styles from "./AfterRecordingCardWindow.module.css";

type Status = "idle" | "busy" | "copied" | "confirmDelete";

function AfterRecordingCardWindow({
	payload: suppliedPayload,
}: {
	payload?: AfterRecordingCardPayload;
} = {}) {
	const t = useScopedT("launch");
	const [livePayload, setLivePayload] = useState<AfterRecordingCardPayload | null>(null);
	const payload = suppliedPayload ?? livePayload;
	const [duration, setDuration] = useState<number | null>(null);
	const [previewFailed, setPreviewFailed] = useState(false);
	const [status, setStatus] = useState<Status>("idle");
	const [error, setError] = useState<string | null>(null);
	const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		if (suppliedPayload) return;
		let mounted = true;
		let receivedPush = false;
		const dispose = window.electronAPI.onAfterRecordingCardChanged((next) => {
			receivedPush = true;
			if (mounted) setLivePayload(next);
		});
		void window.electronAPI
			.getAfterRecordingCard()
			.then((next) => {
				if (mounted && !receivedPush) setLivePayload(next);
			})
			.catch(() => undefined);
		return () => {
			mounted = false;
			dispose();
		};
	}, [suppliedPayload]);

	// A new recording replaces the card's content; start from a clean state.
	// biome-ignore lint/correctness/useExhaustiveDependencies: payload id marks a new recording.
	useEffect(() => {
		setDuration(null);
		setPreviewFailed(false);
		setStatus("idle");
		setError(null);
	}, [payload?.id]);

	useEffect(
		() => () => {
			if (copiedTimer.current) clearTimeout(copiedTimer.current);
		},
		[],
	);

	const run = useCallback(
		async (action: AfterRecordingCardAction) => {
			setStatus("busy");
			setError(null);
			try {
				const result = await window.electronAPI.runAfterRecordingCardAction(action);
				if (!result.success) {
					const message = afterRecordingCardErrorMessage(action, result.error);
					setStatus("idle");
					setError(t(message.key, message.fallback));
					return;
				}
				if (action === "copy") {
					setStatus("copied");
					if (copiedTimer.current) clearTimeout(copiedTimer.current);
					copiedTimer.current = setTimeout(() => setStatus("idle"), 1600);
					return;
				}
				setStatus("idle");
			} catch (error_) {
				console.warn(`[after-recording] ${action} failed:`, error_);
				const message = afterRecordingCardErrorMessage(action, "failed");
				setStatus("idle");
				setError(t(message.key, message.fallback));
			}
		},
		[t],
	);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			if (status === "confirmDelete") setStatus("idle");
			else void run("close");
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [run, status]);

	if (!payload) return <div className={styles.window} />;

	const busy = status === "busy";
	const meta = [formatCardDuration(duration ?? Number.NaN), formatCardSize(payload.bytes)]
		.filter(Boolean)
		.join(" · ");

	return (
		<div className={`${styles.window} launch-theme`}>
			<Card
				className={styles.card}
				aria-label={t("afterRecordingCard.title", "Recording saved")}
			>
				<div className={styles.header}>
					<h1>{t("afterRecordingCard.title", "Recording saved")}</h1>
					<Button
						variant="ghost"
						size="icon-xs"
						title={t("afterRecordingCard.close", "Close")}
						onClick={() => void run("close")}
					>
						<X />
					</Button>
				</div>

				<div className={styles.preview}>
					{payload.mediaUrl && !previewFailed ? (
						<video
							key={payload.id}
							src={payload.mediaUrl}
							muted
							playsInline
							preload="metadata"
							onLoadedMetadata={(event) => {
								const value = event.currentTarget.duration;
								setDuration(Number.isFinite(value) ? value : null);
							}}
							onError={() => setPreviewFailed(true)}
						/>
					) : (
						<FilmStrip
							className={styles.previewFallback}
							aria-label={t(
								"afterRecordingCard.previewUnavailable",
								"Preview unavailable",
							)}
						/>
					)}
				</div>

				<p className={styles.meta} title={payload.fileName}>
					<span className={styles.fileName}>{payload.fileName}</span>
					{meta ? <span>{meta}</span> : null}
				</p>

				{status === "confirmDelete" ? (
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
						<Button size="sm" disabled={busy} onClick={() => void run("edit")}>
							{t("afterRecordingCard.edit", "Edit")}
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
									: t("afterRecordingCard.copy", "Copy to clipboard")
							}
							disabled={busy}
							onClick={() => void run("copy")}
						>
							<Copy weight={status === "copied" ? "fill" : undefined} />
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							title={t("afterRecordingCard.reveal", "Show in folder")}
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
				)}
				{error ? (
					<p className={styles.error} role="alert">
						{error}
					</p>
				) : null}
			</Card>
		</div>
	);
}

export default AfterRecordingCardWindow;
