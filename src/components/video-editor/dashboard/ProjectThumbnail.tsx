import { Skeleton } from "@heroui/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ImageSquare } from "@/components/ui/icons";
import { toFileUrl } from "@/lib/project/projectPersistence";
import type { ProjectPreviewData } from "@/types/projectPreview";
import { ProjectHoverPreview } from "./ProjectHoverPreview";

/**
 * One tile for every Library thumbnail (projects and unedited recordings): an 8px tile on the
 * control fill, so an empty one still reads as a tile on the card in both themes.
 */
export const THUMBNAIL_TILE_CLASS =
	"relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg bg-default/70";
/** The placeholder icon of an empty tile (also the empty states' icon tone). */
export const THUMBNAIL_PLACEHOLDER_ICON_CLASS = "size-7 text-muted/40";

/**
 * A hairline drawn over the tile's content (an inset ring on the tile itself would sit under the
 * image). It strengthens when the card is hovered.
 */
export function ThumbnailEdge() {
	return (
		<span
			aria-hidden="true"
			className="pointer-events-none absolute inset-0 rounded-lg ring-1 ring-inset ring-black/5 transition-[box-shadow] duration-150 group-hover:ring-black/10 dark:ring-white/[0.06] dark:group-hover:ring-white/[0.12]"
		/>
	);
}
/** The image URL for a thumbnail path: inline URLs as-is, others cache-busted by revision. */
function thumbnailSrc(path: string, revision: number): string {
	if (/^(data:|blob:)/.test(path)) return path;
	const url = /^https?:/.test(path) ? path : toFileUrl(path);
	return `${url}?v=${revision}`;
}
export function ProjectThumbnail({
	path,
	projectPath,
	previewActive = false,
	revision = 0,
}: {
	path: string | null;
	projectPath?: string;
	previewActive?: boolean;
	revision?: number;
}) {
	const [loadedSource, setLoadedSource] = useState<string | null>(null);
	const [failedSource, setFailedSource] = useState<string | null>(null);
	const [preview, setPreview] = useState<ProjectPreviewData | null>(null);
	const host = useRef<HTMLDivElement>(null);
	const finish = useCallback(() => setPreview(null), []);
	// A save bumps `revision`, so the key changes and the hover preview is fetched again.
	const previewKey = previewActive && projectPath ? `${projectPath}:${revision}` : null;
	useEffect(() => {
		if (
			!previewKey ||
			!projectPath ||
			window.matchMedia("(prefers-reduced-motion: reduce)").matches
		)
			return;
		let active = true;
		const timer = window.setTimeout(() => {
			void window.electronAPI
				.getProjectPreview(projectPath)
				.then((result) => {
					if (active && !document.hidden && result.success) setPreview(result.value);
				})
				.catch(() => undefined);
		}, 300);
		const observer = new IntersectionObserver((entries) => {
			if (entries.every((entry) => !entry.isIntersecting)) {
				active = false;
				setPreview(null);
			}
		});
		if (host.current) observer.observe(host.current);
		return () => {
			active = false;
			clearTimeout(timer);
			observer.disconnect();
			setPreview(null);
		};
	}, [previewKey, projectPath]);

	const sourceKey = `${path}:${revision}`;
	return (
		<div ref={host} className={THUMBNAIL_TILE_CLASS}>
			{path && loadedSource !== sourceKey && failedSource !== sourceKey && (
				<Skeleton className="absolute inset-0 rounded-lg bg-default/60" />
			)}
			{path && failedSource !== sourceKey ? (
				<img
					src={thumbnailSrc(path, revision)}
					alt=""
					loading="lazy"
					draggable={false}
					onError={() => setFailedSource(sourceKey)}
					onLoad={() => setLoadedSource(sourceKey)}
					className="h-full w-full object-cover"
				/>
			) : (
				<ImageSquare weight="fill" className={THUMBNAIL_PLACEHOLDER_ICON_CLASS} />
			)}
			{previewActive && preview && <ProjectHoverPreview data={preview} onFinish={finish} />}
			<ThumbnailEdge />
		</div>
	);
}
