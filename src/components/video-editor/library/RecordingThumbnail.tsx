import { useEffect, useRef, useState } from "react";
import { FilmStrip } from "@/components/ui/icons";
import type { RecordingLibraryEntry } from "@/types/recordingLibrary";

export function RecordingThumbnail({ entry }: { entry: RecordingLibraryEntry }) {
	const host = useRef<HTMLSpanElement>(null);
	const [src, setSrc] = useState<string>();
	const [failed, setFailed] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: changed file metadata invalidates the cached still.
	useEffect(() => {
		let active = true;
		setSrc(undefined);
		setFailed(false);
		const observer = new IntersectionObserver(
			(entries) => {
				if (!entries.some((entry) => entry.isIntersecting)) return;
				observer.disconnect();
				void window.electronAPI
					.getRecordingThumbnail(entry.path)
					.then((result) => {
						if (!active) return;
						if (result.success) setSrc(result.value);
						else setFailed(true);
					})
					.catch(() => {
						if (active) setFailed(true);
					});
			},
			{ rootMargin: "80px" },
		);
		if (host.current) observer.observe(host.current);
		return () => {
			active = false;
			observer.disconnect();
		};
	}, [entry.path, entry.createdAt, entry.bytes]);
	return (
		<span
			ref={host}
			className="flex h-9 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-default text-muted"
		>
			{src ? (
				<img
					src={src}
					alt={`Preview of ${entry.name}`}
					className="size-full object-cover"
					draggable={false}
					onError={() => {
						setSrc(undefined);
						setFailed(true);
					}}
				/>
			) : (
				<ThumbnailPlaceholder failed={failed} />
			)}
		</span>
	);
}

/** A film strip when the preview image failed, a pulsing block while it loads. */
function ThumbnailPlaceholder({ failed }: { failed: boolean }) {
	if (failed) return <FilmStrip className="size-5" aria-label="Preview unavailable" />;
	return (
		<span
			className="size-full bg-default motion-safe:animate-pulse"
			aria-label="Loading preview image"
		/>
	);
}
