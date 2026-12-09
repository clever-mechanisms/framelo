import { Card } from "@heroui/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CaretDown, FilmStrip, X } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import {
	type AfterRecordingCardAction,
	type AfterRecordingCardPayload,
	afterRecordingCardErrorMessage,
	formatCardDuration,
	formatCardSize,
} from "@/lib/afterRecording";
import { AfterRecordingEdgeTab } from "../after-recording/AfterRecordingEdgeTab";
import {
	AfterRecordingQuickActions,
	type CardStatus,
} from "../after-recording/AfterRecordingQuickActions";
import { useAutoDismissTimer } from "../after-recording/useAutoDismissTimer";
import { useCardShortcuts } from "../after-recording/useCardShortcuts";
import styles from "./AfterRecordingCardWindow.module.css";

function AfterRecordingCardWindow({
	payload: suppliedPayload,
}: {
	payload?: AfterRecordingCardPayload;
} = {}) {
	const [livePayload, setLivePayload] = useState<AfterRecordingCardPayload | null>(null);
	const payload = suppliedPayload ?? livePayload;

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

	return payload ? (
		<RecordingCard key={payload.id} payload={payload} />
	) : (
		<div className={styles.window} />
	);
}

function RecordingCard({ payload }: { payload: AfterRecordingCardPayload }) {
	const t = useScopedT("launch");
	const [collapsed, setCollapsed] = useState(false);
	const [hovered, setHovered] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [progress, setProgress] = useState(0);
	const [duration, setDuration] = useState<number | null>(null);
	const [previewFailed, setPreviewFailed] = useState(false);
	const [status, setStatus] = useState<CardStatus>("idle");
	const [error, setError] = useState<string | null>(null);
	const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(
		() =>
			window.electronAPI.onAfterRecordingCardGifProgress((event) => {
				if (event.cardId === payload.id) setProgress(event.progress);
			}),
		[payload.id],
	);

	useEffect(
		() => () => {
			if (copiedTimer.current) clearTimeout(copiedTimer.current);
		},
		[],
	);

	const run = useCallback(
		async (action: AfterRecordingCardAction) => {
			if (copiedTimer.current) clearTimeout(copiedTimer.current);
			setStatus(action === "quickGif" ? "exportingGif" : "busy");
			setProgress(0);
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

	const busy = status === "busy" || status === "exportingGif";
	const collapse = async () => {
		try {
			const result = await window.electronAPI.setAfterRecordingCardCollapsed(!collapsed);
			if (result.success) {
				setCollapsed(!collapsed);
				setHovered(false);
			}
		} catch {
			setError(t("afterRecordingCard.actionFailed", "That didn’t work."));
		}
	};
	useCardShortcuts(
		busy,
		run,
		() => {
			if (status === "confirmDelete") setStatus("idle");
			else void run("close");
		},
		collapse,
	);
	useEffect(() => {
		if (!dragging) return;
		const finishDrag = () => setDragging(false);
		const onMouseMove = (event: MouseEvent) => {
			if (event.buttons === 0) setDragging(false);
		};
		window.addEventListener("pointerup", finishDrag);
		window.addEventListener("mouseup", finishDrag);
		window.addEventListener("dragend", finishDrag);
		window.addEventListener("focus", finishDrag);
		window.addEventListener("mousemove", onMouseMove);
		return () => {
			window.removeEventListener("pointerup", finishDrag);
			window.removeEventListener("mouseup", finishDrag);
			window.removeEventListener("dragend", finishDrag);
			window.removeEventListener("focus", finishDrag);
			window.removeEventListener("mousemove", onMouseMove);
		};
	}, [dragging]);

	const timerBar = useAutoDismissTimer(
		hovered || dragging || busy || status === "confirmDelete" || collapsed || Boolean(error),
		() => void run("close"),
	);
	if (collapsed)
		return (
			<AfterRecordingEdgeTab
				label={t("afterRecordingCard.expand", "Expand recording card")}
				expand={collapse}
			/>
		);
	const meta = [formatCardDuration(duration ?? Number.NaN), formatCardSize(payload.bytes)]
		.filter(Boolean)
		.join(" · ");

	return (
		<div className={`${styles.window} launch-theme`}>
			<Card
				onMouseEnter={() => setHovered(true)}
				onMouseLeave={() => setHovered(false)}
				className={styles.card}
				aria-label={t("afterRecordingCard.title", "Recording saved")}
			>
				<div className={styles.header}>
					<h1>{t("afterRecordingCard.title", "Recording saved")}</h1>
					<div className={styles.headerActions}>
						<Button
							variant="ghost"
							size="icon-xs"
							disabled={busy}
							aria-label={t("afterRecordingCard.collapse", "Collapse to edge")}
							title={t("afterRecordingCard.collapse", "Collapse to edge") + " (⌥H)"}
							onClick={collapse}
						>
							<CaretDown className="rotate-90" aria-hidden="true" />
						</Button>
						<Button
							variant="ghost"
							size="icon-xs"
							disabled={busy}
							title={t("afterRecordingCard.close", "Close") + " (Esc)"}
							onClick={() => void run("close")}
						>
							<X />
						</Button>
					</div>
				</div>

				<div
					className={styles.preview}
					draggable={!busy}
					title={t("afterRecordingCard.drag", "Drag to share")}
					onDragStart={(event) => {
						event.preventDefault();
						if (busy || dragging) return;
						setDragging(true);
						window.electronAPI.startAfterRecordingCardDrag();
					}}
					onDragEnd={() => setDragging(false)}
				>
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

				<p className={styles.meta} title={payload.gifFileName ?? payload.fileName}>
					<span className={styles.fileName}>
						{payload.gifFileName ?? payload.fileName}
					</span>
					{meta && !payload.gifReady ? <span>{meta}</span> : null}
				</p>

				<AfterRecordingQuickActions
					status={status}
					busy={busy}
					gifReady={Boolean(payload.gifReady)}
					progress={progress}
					setStatus={setStatus}
					run={run}
				/>
				{error ? (
					<p className={styles.error} role="alert">
						{error}
					</p>
				) : null}
				<div aria-hidden="true" ref={timerBar} className={styles.timerBar} />
			</Card>
		</div>
	);
}

export default AfterRecordingCardWindow;
