import { Button, ToggleButton } from "@heroui/react";
import { useEffect, useState } from "react";
import { Plus, X } from "@/components/ui/icons";
import { getRenderableVideoUrl } from "@/lib/assetPath";
import { cn } from "@/lib/utils";
import { isVideoWallpaperSource } from "@/lib/wallpapers";

/**
 * A wallpaper or gradient tile (RULES.md "Radii": tiles are 8px). Selected and focused must not
 * look alike: HeroUI's focus ring is the same accent band just outside the tile, so the tiles
 * drop it and draw keyboard focus as an inset accent ring with a white inner line over the image.
 */
export const WALLPAPER_TILE_CLASS =
	"relative aspect-[4/3] h-auto w-full min-w-0 overflow-hidden rounded-lg p-0 focus-visible:ring-0 focus-visible:ring-offset-0 data-[focus-visible=true]:ring-0 data-[focus-visible=true]:ring-offset-0 after:pointer-events-none after:absolute after:inset-0 after:rounded-lg after:opacity-0 after:shadow-[inset_0_0_0_2px_var(--focus),inset_0_0_0_3px_rgb(255_255_255/0.85)] after:transition-opacity after:duration-100 focus-visible:after:opacity-100 data-[focus-visible=true]:after:opacity-100";
/**
 * The chosen tile: an accent outline set 2px off the image, the way macOS marks a picked
 * wallpaper. An outline, not a ring, so the gap stays a real gap while the tile has focus too.
 */
export const WALLPAPER_TILE_SELECTED_CLASS =
	"outline-2 outline-offset-2 outline-solid outline-accent";

interface WallpaperTile {
	key: string;
	value: string;
	previewUrl: string;
	label: string;
	removable?: boolean;
}

/** Shared image/video gallery. Removal stays separate from the selection button. */
export function WallpaperGrid({
	items,
	addLabel,
	onAdd,
	onSelect,
	onRemove,
	isSelected,
}: {
	items: WallpaperTile[];
	addLabel: string;
	onAdd: () => void;
	onSelect: (value: string) => void;
	onRemove: (value: string) => void;
	isSelected: (value: string, previewUrl?: string) => boolean;
}) {
	return (
		<div className="grid grid-cols-5 gap-2">
			<Button
				variant="secondary"
				isIconOnly
				aria-label={addLabel}
				onPress={onAdd}
				className="aspect-[4/3] h-auto w-full min-w-0 rounded-lg p-0 text-muted"
			>
				<Plus className="size-4" />
			</Button>
			{items.map((item) => {
				const selected = isSelected(item.value, item.previewUrl);
				return (
					<div key={item.key} className="group relative flex min-w-0">
						<ToggleButton
							isSelected={selected}
							aria-label={item.label}
							onChange={() => onSelect(item.value)}
							className={cn(
								WALLPAPER_TILE_CLASS,
								selected && WALLPAPER_TILE_SELECTED_CLASS,
							)}
						>
							{isVideoWallpaperSource(item.previewUrl) ? (
								<WallpaperVideoPreview src={item.previewUrl} />
							) : (
								<img
									src={item.previewUrl || undefined}
									alt=""
									loading="lazy"
									decoding="async"
									draggable={false}
									className="absolute inset-0 h-full w-full select-none object-cover"
								/>
							)}
						</ToggleButton>
						{item.removable && (
							<Button
								variant="secondary"
								isIconOnly
								aria-label={`Remove ${item.label}`}
								onPress={() => onRemove(item.value)}
								className="absolute right-0.5 top-0.5 z-10 size-5 min-w-0 rounded-full bg-overlay p-0 text-foreground shadow-segment opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
							>
								<X className="size-3" />
							</Button>
						)}
					</div>
				);
			})}
		</div>
	);
}

function WallpaperVideoPreview({ src }: { src: string }) {
	const [resolvedSrc, setResolvedSrc] = useState(src);

	useEffect(() => {
		let cancelled = false;
		setResolvedSrc(src);

		void (async () => {
			try {
				const nextSrc = await getRenderableVideoUrl(src);
				if (!cancelled) {
					setResolvedSrc(nextSrc);
				}
			} catch {
				if (!cancelled) {
					setResolvedSrc(src);
				}
			}
		})();

		return () => {
			cancelled = true;
		};
	}, [src]);

	return (
		<video
			src={resolvedSrc}
			muted
			playsInline
			preload="metadata"
			className="absolute inset-0 h-full w-full select-none object-cover"
			draggable={false}
			onMouseEnter={(e) => e.currentTarget.play().catch(() => undefined)}
			onMouseLeave={(e) => {
				e.currentTarget.pause();
				e.currentTarget.currentTime = 0;
			}}
		/>
	);
}
