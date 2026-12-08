import { Modal } from "@heroui/react";
import { useEffect, useRef, useState } from "react";
import { MusicNotes } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import type { RecordingLibraryEntry } from "@/types/recordingLibrary";
import type { ProjectLibraryEntry } from "../state/useProjectState";
import {
	THUMBNAIL_PLACEHOLDER_ICON_CLASS,
	THUMBNAIL_TILE_CLASS,
	ThumbnailEdge,
} from "./ProjectThumbnail";

const isAudio = (name: string) => /\.(wav|m4a|mp3|ogg|flac)$/i.test(name);
export function RawThumbnail({ entry, active }: { entry: RecordingLibraryEntry; active: boolean }) {
	const video = useRef<HTMLVideoElement>(null);
	const [poster, setPoster] = useState<string>();
	useEffect(() => {
		let active = true;
		if (!isAudio(entry.name))
			void window.electronAPI
				.getRecordingThumbnail(entry.path)
				.then((result) => {
					if (active && result.success) setPoster(result.value);
				})
				.catch(() => undefined);
		return () => {
			active = false;
		};
	}, [entry.path, entry.name]);
	useEffect(() => {
		const element = video.current;
		if (!element) return;
		if (!active || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			element.pause();
			element.currentTime = 0;
			return;
		}
		const timer = window.setTimeout(() => {
			element.currentTime = 0;
			void element.play().catch(() => undefined);
		}, 300);
		const stop = () => {
			if (document.hidden) element.pause();
		};
		document.addEventListener("visibilitychange", stop);
		return () => {
			clearTimeout(timer);
			element.pause();
			document.removeEventListener("visibilitychange", stop);
		};
	}, [active]);
	return (
		<div className={THUMBNAIL_TILE_CLASS}>
			{isAudio(entry.name) ? (
				<MusicNotes weight="fill" className={THUMBNAIL_PLACEHOLDER_ICON_CLASS} />
			) : (
				<video
					ref={video}
					poster={poster}
					src={entry.url}
					muted
					playsInline
					preload="metadata"
					className="h-full w-full object-cover"
					onTimeUpdate={(event) => {
						if (event.currentTarget.currentTime >= 5) event.currentTarget.pause();
					}}
				/>
			)}
			<ThumbnailEdge />
		</div>
	);
}
export function RawPreview({
	entry,
	onClose,
}: {
	entry: ProjectLibraryEntry | null;
	onClose: () => void;
}) {
	const tCommon = useScopedT("common");
	return (
		<Modal
			isOpen={!!entry}
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			<Modal.Backdrop>
				<Modal.Container size="lg">
					<Modal.Dialog
						aria-label={tCommon("dashboard.unedited.preview", "Recording preview")}
					>
						<Modal.CloseTrigger />
						<Modal.Header>
							<Modal.Heading>{entry?.name}</Modal.Heading>
						</Modal.Header>
						<Modal.Body>
							{entry?.rawSource &&
								(isAudio(entry.rawSource.name) ? (
									<audio controls src={entry.rawSource.url} className="w-full" />
								) : (
									<video
										controls
										src={entry.rawSource.url}
										className="max-h-[65vh] w-full rounded-xl"
									/>
								))}
						</Modal.Body>
					</Modal.Dialog>
				</Modal.Container>
			</Modal.Backdrop>
		</Modal>
	);
}
