import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { ColorControl, ColorPalette } from "@/components/ui/color-picker";
import { toast } from "@/components/ui/toast";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { getAssetPath, getRenderableVideoUrl, getWallpaperThumbnailUrl } from "@/lib/assetPath";
import {
	BACKGROUND_COLOR_PALETTE,
	GRADIENTS,
	isHexWallpaper,
} from "@/lib/scene/frame/lookConstants";
import { cn } from "@/lib/utils";
import type { BuiltInWallpaper } from "@/lib/wallpapers";
import {
	BUILT_IN_WALLPAPERS,
	getAvailableWallpapers,
	isVideoWallpaperSource,
} from "@/lib/wallpapers";
import { InspectorGroup } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import {
	WALLPAPER_TILE_CLASS,
	WALLPAPER_TILE_SELECTED_CLASS,
	WallpaperGrid,
} from "../controls/WallpaperGrid";
import { loadEditorPreferences, saveEditorPreferences } from "../presets/editorPreferences";
import { CUSTOM_WALLPAPER_ACCEPT, isValidCustomWallpaperFile } from "./wallpaperUpload";

type BackgroundTab = "image" | "video" | "color" | "gradient";

type WallpaperTile = {
	key: string;
	label: string;
	value: string;
	previewUrl: string;
};

export type BackgroundSectionProps = {
	/** The current wallpaper: an asset path, data URL, hex color or CSS gradient. */
	selected: string;
	onWallpaperChange: (path: string) => void;
	backgroundBlur?: number;
	onBackgroundBlurChange?: (amount: number) => void;
};

/**
 * The background the Look tab's Reset returns to: the saved default when it still exists,
 * otherwise the first built-in wallpaper.
 */
export function getResetWallpaper(preferred: string, customWallpapers: string[]): string {
	const isAvailable =
		BUILT_IN_WALLPAPERS.some((wallpaper) => wallpaper.publicPath === preferred) ||
		customWallpapers.includes(preferred) ||
		isHexWallpaper(preferred) ||
		GRADIENTS.includes(preferred);
	return (preferred && isAvailable ? preferred : "") || BUILT_IN_WALLPAPERS[0]?.publicPath || "";
}

function getBackgroundTabForWallpaper(value: string): BackgroundTab {
	if (GRADIENTS.includes(value)) return "gradient";
	if (isHexWallpaper(value)) return "color";
	if (isVideoWallpaperSource(value)) return "video";
	return "image";
}

/** Background type, wallpaper/gradient/color picker, uploads and blur. */
export function BackgroundSection({
	selected,
	onWallpaperChange,
	backgroundBlur = 0,
	onBackgroundBlurChange,
}: BackgroundSectionProps) {
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	const [builtInWallpapers, setBuiltInWallpapers] =
		useState<BuiltInWallpaper[]>(BUILT_IN_WALLPAPERS);
	const [wallpaperPreviewPaths, setWallpaperPreviewPaths] = useState<string[]>([]);
	// Uploads are saved as they happen, so read them fresh: a session snapshot would drop the
	// ones added since the editor opened every time the tab remounts.
	const [customImages, setCustomImages] = useState<string[]>(
		() => loadEditorPreferences().customWallpapers,
	);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const builtInWallpaperPaths = useMemo(
		() => builtInWallpapers.map((wallpaper) => wallpaper.publicPath),
		[builtInWallpapers],
	);
	const [selectedColor, setSelectedColor] = useState(
		isHexWallpaper(selected) ? selected : "#ADADAD",
	);
	const [gradient, setGradient] = useState<string>(
		GRADIENTS.includes(selected) ? selected : GRADIENTS[0],
	);
	const [backgroundTab, setBackgroundTab] = useState<BackgroundTab>(() =>
		getBackgroundTabForWallpaper(selected),
	);

	useEffect(() => {
		let mounted = true;
		(async () => {
			try {
				const availableWallpapers = await getAvailableWallpapers();
				const resolved = await Promise.all(
					availableWallpapers.map(async (wallpaper) => {
						const assetUrl = await getAssetPath(wallpaper.relativePath);
						// Use tiny thumbnails for the grid; full-res loads on selection
						if (isVideoWallpaperSource(wallpaper.publicPath)) {
							return getRenderableVideoUrl(assetUrl);
						}
						return getWallpaperThumbnailUrl(assetUrl);
					}),
				);
				if (mounted) {
					setBuiltInWallpapers(availableWallpapers);
					setWallpaperPreviewPaths(resolved);
				}
			} catch {
				if (mounted) {
					setBuiltInWallpapers(BUILT_IN_WALLPAPERS);
					setWallpaperPreviewPaths(
						BUILT_IN_WALLPAPERS.map((wallpaper) => wallpaper.publicPath),
					);
				}
			}
		})();
		return () => {
			mounted = false;
		};
	}, []);

	useEffect(() => {
		setBackgroundTab(getBackgroundTabForWallpaper(selected));
		if (isHexWallpaper(selected)) setSelectedColor(selected);
		if (GRADIENTS.includes(selected)) setGradient(selected);
	}, [selected]);

	useEffect(() => {
		if (selected.startsWith("data:image")) {
			setCustomImages((prev) => (prev.includes(selected) ? prev : [selected, ...prev]));
			return;
		}

		const isKnownWallpaper =
			builtInWallpaperPaths.includes(selected) || wallpaperPreviewPaths.includes(selected);

		if (!isKnownWallpaper && isVideoWallpaperSource(selected)) {
			setCustomImages((prev) => (prev.includes(selected) ? prev : [selected, ...prev]));
		}
	}, [builtInWallpaperPaths, selected, wallpaperPreviewPaths]);

	const imageWallpaperTiles = useMemo<WallpaperTile[]>(() => {
		const imageWallpapers = builtInWallpapers.filter(
			(wallpaper) => !isVideoWallpaperSource(wallpaper.publicPath),
		);
		return (wallpaperPreviewPaths.length > 0 ? wallpaperPreviewPaths : builtInWallpaperPaths)
			.filter((path) => !isVideoWallpaperSource(path))
			.map((previewPath, index) => {
				const wallpaper = imageWallpapers[index];
				return {
					key: wallpaper ? `builtin/${wallpaper.id}` : previewPath,
					label: wallpaper?.label ?? `Wallpaper ${index + 1}`,
					value: wallpaper?.publicPath ?? previewPath,
					previewUrl: wallpaperPreviewPaths.length ? previewPath : "",
				};
			});
	}, [builtInWallpaperPaths, builtInWallpapers, wallpaperPreviewPaths]);

	const videoWallpaperTiles = useMemo<WallpaperTile[]>(
		() =>
			builtInWallpapers
				.filter((wallpaper) => isVideoWallpaperSource(wallpaper.publicPath))
				.map((wallpaper) => ({
					key: `builtin/${wallpaper.id}`,
					label: wallpaper.label,
					value: wallpaper.publicPath,
					previewUrl: wallpaper.publicPath,
				})),
		[builtInWallpapers],
	);

	useEffect(() => {
		saveEditorPreferences({ customWallpapers: customImages });
	}, [customImages]);

	const getWallpaperTileState = (candidateValue: string, previewPath?: string) => {
		if (!selected) return false;
		if (selected === candidateValue || (previewPath && selected === previewPath)) return true;
		try {
			const clean = (s: string) => s.replace(/^file:\/\//, "").replace(/^\//, "");
			if (clean(selected).endsWith(clean(candidateValue))) return true;
			if (clean(candidateValue).endsWith(clean(selected))) return true;
			if (previewPath && clean(selected).endsWith(clean(previewPath))) return true;
			if (previewPath && clean(previewPath).endsWith(clean(selected))) return true;
		} catch {
			return false;
		}
		return false;
	};

	const wallpaperTileClass = (isSelected: boolean) =>
		cn(WALLPAPER_TILE_CLASS, isSelected && WALLPAPER_TILE_SELECTED_CLASS);

	const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		// Reset input immediately so the same file can be picked again.
		event.target.value = "";
		if (!file) return;

		if (!isValidCustomWallpaperFile(file)) {
			toast.error(tSettings("background.uploadError"), {
				description: tSettings("background.uploadErrorDescription"),
			});
			return;
		}

		const reader = new FileReader();

		reader.onload = (e) => {
			const dataUrl = e.target?.result as string;
			if (dataUrl) {
				setCustomImages((prev) => [...prev, dataUrl]);
				onWallpaperChange(dataUrl);
				toast.success(tSettings("background.uploadSuccess"));
			}
		};

		reader.onerror = () => {
			toast.error(t("common.errors.failedToUploadImage"), {
				description: t("common.errors.fileReadError"),
			});
		};

		reader.readAsDataURL(file);
	};

	const handleVideoUpload = async () => {
		try {
			const result = await window.electronAPI.openVideoFilePicker();
			if (!result?.success || !result.path) return;
			const filePath = result.path;
			if (!isVideoWallpaperSource(filePath)) {
				toast.error(tSettings("background.videoUnsupported", "Unsupported format"), {
					description: tSettings(
						"background.videoUnsupportedDescription",
						"Please select a video file (mp4, webm, mov, etc.)",
					),
				});
				return;
			}
			setCustomImages((prev) => [filePath, ...prev]);
			onWallpaperChange(filePath);
			toast.success(tSettings("background.videoAdded", "Video background added"));
		} catch {
			toast.error(
				tSettings("background.videoAddFailed", "Failed to import video background"),
			);
		}
	};

	const handleRemoveCustomImage = (imageUrl: string) => {
		setCustomImages((prev) => prev.filter((img) => img !== imageUrl));
		// If the removed image was selected, clear selection
		if (selected === imageUrl) {
			onWallpaperChange(builtInWallpaperPaths[0] ?? BUILT_IN_WALLPAPERS[0]?.publicPath ?? "");
		}
	};

	return (
		<InspectorGroup title={tSettings("background.title")}>
			<div className="w-full">
				{/* One segmented track. Segments share the spare room evenly on top of their label,
				    so a long translation ("Farbverlauf") is never cut while the rest stay balanced. */}
				<ChoiceGroup
					type="single"
					variant="segmented"
					value={backgroundTab}
					onValueChange={(value) => {
						if (value) setBackgroundTab(value as BackgroundTab);
					}}
					aria-label={tSettings("background.title", "Background type")}
				>
					{(
						[
							{
								value: "image",
								label: tSettings("background.wallpaper", "Wallpaper"),
							},
							{ value: "gradient", label: tSettings("background.gradient") },
							{ value: "color", label: tSettings("background.color") },
							{ value: "video", label: tSettings("background.video", "Video") },
						] as const
					).map((option) => (
						<ChoiceItem
							key={option.value}
							value={option.value}
							className="flex-auto px-1.5"
						>
							<span className="min-w-0 truncate">{option.label}</span>
						</ChoiceItem>
					))}
				</ChoiceGroup>

				<input
					type="file"
					ref={fileInputRef}
					onChange={handleImageUpload}
					accept={CUSTOM_WALLPAPER_ACCEPT}
					className="hidden"
				/>
				<div className="grid pt-3 overflow-hidden" data-testid="background-slider">
					<div
						key={backgroundTab}
						data-background-panel={backgroundTab}
						className="editor-section-enter min-w-0"
					>
						{(backgroundTab === "image" || backgroundTab === "video") && (
							<WallpaperGrid
								addLabel={
									backgroundTab === "image"
										? tSettings("background.addWallpaper", "Add wallpaper")
										: tSettings(
												"background.addVideoWallpaper",
												"Add video wallpaper",
											)
								}
								onAdd={
									backgroundTab === "image"
										? () => fileInputRef.current?.click()
										: handleVideoUpload
								}
								onSelect={onWallpaperChange}
								onRemove={handleRemoveCustomImage}
								isSelected={getWallpaperTileState}
								items={[
									...customImages
										.filter(
											(url) =>
												isVideoWallpaperSource(url) ===
												(backgroundTab === "video"),
										)
										.map((url, index) => ({
											key: `custom-${index}`,
											value: url,
											previewUrl: url,
											label: isVideoWallpaperSource(url)
												? (url.split("/").pop() ??
													tSettings(
														"background.customVideoWallpaper",
														"Custom video wallpaper",
													))
												: `${tSettings("background.customWallpaper", "Custom wallpaper")} ${index + 1}`,
											removable: true,
										})),
									...(backgroundTab === "image"
										? imageWallpaperTiles
										: videoWallpaperTiles),
								]}
							/>
						)}
						{backgroundTab === "color" && (
							<div>
								<div className="flex flex-col gap-3">
									<ColorPalette
										color={selectedColor}
										colors={BACKGROUND_COLOR_PALETTE}
										onChange={({ hex }) => {
											setSelectedColor(hex);
											onWallpaperChange(hex);
										}}
									/>
									<ColorControl
										label={tSettings("background.customColor", "Custom color")}
										value={selectedColor}
										onChange={(color) => {
											setSelectedColor(color);
											onWallpaperChange(color);
										}}
									/>
								</div>
							</div>
						)}
						{backgroundTab === "gradient" && (
							<div className="grid grid-cols-5 gap-2">
								{GRADIENTS.map((g, idx) => (
									<Button
										variant="ghost"
										key={g}
										className={wallpaperTileClass(gradient === g)}
										aria-label={tSettings(
											"background.gradientItem",
											"Gradient {{index}}",
											{
												index: idx + 1,
											},
										)}
										onClick={() => {
											setGradient(g);
											onWallpaperChange(g);
										}}
										role="button"
									>
										<div
											className="absolute inset-0"
											style={{ background: g }}
										/>
									</Button>
								))}
							</div>
						)}
					</div>
				</div>
			</div>
			<SliderControl
				label={tSettings("effects.backgroundBlur")}
				value={backgroundBlur}
				min={0}
				max={8}
				step={0.25}
				onChange={(v) => onBackgroundBlurChange?.(v)}
				formatValue={(v) => `${v.toFixed(1)}px`}
			/>
		</InspectorGroup>
	);
}
