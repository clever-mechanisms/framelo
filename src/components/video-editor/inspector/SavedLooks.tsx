import { ToggleButton, Tooltip } from "@heroui/react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Plus } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { getWallpaperThumbnailUrl } from "@/lib/assetPath";
import type { ColorGrade } from "@/lib/scene/frame/colorGrade";
import type { FrameBorderSettings, FrameShadowDetail } from "@/lib/scene/frame/frameStyle";
import { cn } from "@/lib/utils";
import { isVideoWallpaperSource } from "@/lib/wallpapers";
import { usePresetsController } from "../controllers/editorControllers";
import type { VideoEditorPresets } from "../controllers/useVideoEditorPresets";
import { DefaultLookSelect } from "../controls/DefaultLookSelect";
import { FIELD_32_CLASS, FieldRow, HINT_CLASS, InspectorGroup } from "../controls/primitives";
import type { BuiltInLook } from "../presets/builtInLooks";
import type { EditorPreset } from "../presets/editorPreferences";
import { ImportLookButton, RenameLookDialog, UserLookActionButtons } from "./LookCardActions";
import {
	getLookThumbnailBorder,
	getLookThumbnailRecordingFill,
	getLookThumbnailShadow,
} from "./lookThumbnail";

type LookPreview = {
	/** Background value: hex color, CSS gradient, asset path or data URL. */
	background: string | null;
	padding: number;
	borderRadius: number;
	shadowIntensity: number;
	/** Saved looks only; built-in looks leave these as they are. */
	frameShadow?: FrameShadowDetail;
	frameBorder?: FrameBorderSettings;
	colorGrade?: ColorGrade;
};

function isCssBackground(value: string) {
	return value.startsWith("#") || value.includes("gradient(");
}

/** A thumbnail URL for image backgrounds; null for colors, gradients and videos. */
function useBackgroundThumbnail(value: string | null) {
	const [url, setUrl] = useState<string | null>(null);
	useEffect(() => {
		setUrl(null);
		if (!value || isCssBackground(value) || isVideoWallpaperSource(value)) return;
		let cancelled = false;
		getWallpaperThumbnailUrl(value)
			.then((next) => {
				if (!cancelled) setUrl(next);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [value]);
	return url;
}

/** The transparency checkerboard, drawn with theme tokens so it reads in light and dark. */
const CHECKERBOARD_STYLE: CSSProperties = {
	backgroundImage:
		"conic-gradient(var(--color-foreground) 25%, transparent 0 50%, var(--color-foreground) 0 75%, transparent 0)",
	backgroundSize: "8px 8px",
};

/**
 * A miniature of the canvas: background, the framed recording, its corners, border and shadow,
 * and its color grade. A look without a background or padding ("No background") shows the
 * transparency checkerboard, since its canvas is the recording alone.
 */
/** A CSS background as-is, otherwise the background's thumbnail image once it is loaded. */
function lookBackgroundStyle(
	background: LookPreview["background"],
	thumbnail: string | null | undefined,
): CSSProperties {
	if (background && isCssBackground(background)) return { background };
	if (!thumbnail) return {};
	return {
		backgroundImage: `url("${thumbnail}")`,
		backgroundSize: "cover",
		backgroundPosition: "center",
	};
}

function LookThumbnail({
	background,
	padding,
	borderRadius,
	shadowIntensity,
	frameShadow,
	frameBorder,
	colorGrade,
}: LookPreview) {
	const thumbnail = useBackgroundThumbnail(background);
	const transparent = background === null && padding <= 0;
	const backgroundStyle = lookBackgroundStyle(background, thumbnail);
	// The background leads, as in the "Pick a look" grid: with any padding, at least a sixth
	// of the miniature shows it on each side, so dark and light backgrounds read at 24 × 16 px.
	const inset = padding > 0 ? Math.min(30, 16 + padding * 0.5) : 0;
	// The border ring sits over the drop shadow, as in the preview.
	const shadows = [
		getLookThumbnailBorder(frameBorder),
		getLookThumbnailShadow(shadowIntensity, frameShadow),
	].filter(Boolean);
	const recordingFill = getLookThumbnailRecordingFill(colorGrade);
	return (
		<span
			aria-hidden="true"
			className="relative flex h-4 w-6 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-secondary ring-1 ring-inset ring-black/10 dark:ring-white/15"
			style={backgroundStyle}
		>
			{transparent ? (
				<span className="absolute inset-0 opacity-[0.14]" style={CHECKERBOARD_STYLE} />
			) : (
				<span
					className="block bg-white"
					style={{
						width: `${100 - inset * 2}%`,
						height: `${100 - inset * 2}%`,
						borderRadius: `${Math.min(3, borderRadius * 0.2)}px`,
						boxShadow: shadows.length > 0 ? shadows.join(", ") : "none",
						...(recordingFill ? { background: recordingFill } : {}),
					}}
				/>
			)}
		</span>
	);
}

/**
 * Every look is a chip filling its grid cell: a miniature of its canvas and its name. 32px and
 * 12px radius like every choice chip (RULES.md "Choices"); 12/500 text like the Captions
 * Animation chips of the same 136px cell. The 24px miniature and 4/6px insets leave 96px for the
 * name, so "No background" fits in en, de and it (fr and nl are longer and show the tooltip).
 */
const LOOK_PILL_CLASS =
	"h-8 w-full min-w-0 justify-start gap-1.5 rounded-xl pl-1 pr-1.5 text-xs font-medium";

/** Fades the name's end where the hover-revealed user actions sit (same reveal rule as the actions). */
const NAME_UNDER_ACTIONS_MASK =
	"group-hover:[mask-image:linear-gradient(to_left,transparent_40px,black_56px)] group-focus-within:[mask-image:linear-gradient(to_left,transparent_40px,black_56px)] [@media(hover:none)]:[mask-image:linear-gradient(to_left,transparent_40px,black_56px)]";
const NAME_UNDER_ACTIONS_MASK_OPEN =
	"[mask-image:linear-gradient(to_left,transparent_40px,black_56px)]";

function LookCard({
	name,
	description,
	preview,
	selected,
	onSelect,
	userActions,
}: {
	name: string;
	/** Extra tooltip line saying what the look does beyond its name. */
	description?: string;
	preview: LookPreview;
	selected: boolean;
	onSelect: () => void;
	userActions?: {
		removeLabel: string;
		onRequestRename: () => void;
		onUpdate: () => void;
		onExport: () => void;
		onRemove: () => void;
	};
}) {
	const nameRef = useRef<HTMLSpanElement>(null);
	const [truncated, setTruncated] = useState(false);
	const [menuOpen, setMenuOpen] = useState(false);
	// Measured when the pointer or focus arrives, before the tooltip's delay runs out.
	const measure = () => {
		const el = nameRef.current;
		setTruncated(Boolean(el && el.scrollWidth > el.clientWidth));
	};
	return (
		<div className="group relative flex min-w-0" data-look-card={name}>
			{/* The tooltip only adds what the pill can't show: a cut-off name or what the look does. */}
			<Tooltip
				delay={400}
				closeDelay={0}
				isDisabled={menuOpen || (!truncated && !description)}
			>
				<ToggleButton
					isSelected={selected}
					onChange={onSelect}
					onHoverStart={measure}
					onFocus={measure}
					aria-label={name}
					className={LOOK_PILL_CLASS}
				>
					<LookThumbnail {...preview} />
					{/* User actions overlay the name's end only while revealed, so a user look's name
					    gets the same room as a built-in one at rest; the name fades out under them. */}
					<span
						ref={nameRef}
						className={cn(
							"min-w-0 truncate",
							userActions && [
								"flex-1 text-left",
								menuOpen ? NAME_UNDER_ACTIONS_MASK_OPEN : NAME_UNDER_ACTIONS_MASK,
							],
						)}
					>
						{name}
					</span>
				</ToggleButton>
				<Tooltip.Content className="max-w-60 break-words text-xs">
					{name}
					{description ? (
						<span className="block break-normal text-pretty text-muted">
							{description}
						</span>
					) : null}
				</Tooltip.Content>
			</Tooltip>
			{userActions ? (
				<UserLookActionButtons
					name={name}
					removeLabel={userActions.removeLabel}
					menuOpen={menuOpen}
					onMenuOpenChange={setMenuOpen}
					onRequestRename={userActions.onRequestRename}
					onUpdate={userActions.onUpdate}
					onExport={userActions.onExport}
					onRemove={userActions.onRemove}
				/>
			) : null}
		</div>
	);
}

function SaveLookButton({ looks, label }: { looks: VideoEditorPresets; label: string }) {
	const { t } = useI18n();
	const tSettings = useScopedT("settings");
	const {
		presetPopoverOpen,
		setPresetPopoverOpen,
		presetNameDraft,
		setPresetNameDraft,
		handleSavePresetSubmit,
	} = looks;
	const nameLabel = tSettings("looks.nameLabel", "Look name");
	return (
		<Popover open={presetPopoverOpen} onOpenChange={setPresetPopoverOpen}>
			<PopoverTrigger>
				<Button
					variant="ghost"
					size="sm"
					type="button"
					// The dashed "add" pill closes the set (RULES.md "Buttons"): a
					// standard 32px button, 13px text and a 16px icon.
					className="min-w-0 flex-1 border border-dashed border-border text-muted hover:text-foreground"
				>
					<Plus className="size-4 shrink-0" />
					<span className="min-w-0 truncate">{label}</span>
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				sideOffset={8}
				aria-label={tSettings("looks.saveTitle", "Save current look")}
				className="w-[280px]"
			>
				<form
					className="flex flex-col gap-3"
					onSubmit={(event) => {
						event.preventDefault();
						if (handleSavePresetSubmit()) setPresetPopoverOpen(false);
					}}
				>
					<div className="flex flex-col gap-1">
						<h3 className="text-sm font-semibold">
							{tSettings("looks.saveTitle", "Save current look")}
						</h3>
						<p className={HINT_CLASS}>
							{tSettings(
								"looks.saveDescription",
								"Saves every setting of this video so you can reuse it with one click.",
							)}
						</p>
					</div>
					<div className="flex items-center gap-2">
						<Input
							autoFocus
							value={presetNameDraft}
							onChange={(event) => setPresetNameDraft(event.target.value)}
							className={cn("min-w-0 flex-1", FIELD_32_CLASS)}
							placeholder={nameLabel}
							aria-label={nameLabel}
						/>
						<Button type="submit" size="sm" className="shrink-0">
							{t("common.actions.save", "Save")}
						</Button>
					</div>
				</form>
			</PopoverContent>
		</Popover>
	);
}

function getBuiltInPreview(look: BuiltInLook): LookPreview {
	return {
		background: look.wallpaper,
		padding: look.padding,
		borderRadius: look.borderRadius,
		shadowIntensity: look.shadowIntensity,
	};
}

/**
 * "Saved looks": built-in looks and the user's saved looks. One click sets background,
 * frame, cursor and zoom motion; a look stays selected while its settings are unchanged.
 */
export function SavedLooks(): ReactNode {
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	// Built-in looks and the user's saved looks (editor presets).
	const looks = usePresetsController();
	const [renamingPreset, setRenamingPreset] = useState<EditorPreset | null>(null);
	const {
		builtInLooks,
		activeBuiltInLookId,
		handleApplyBuiltInLook,
		editorPresets,
		currentEditorPreset,
		handleApplyEditorPreset,
		handleRenameEditorPreset,
		handleUpdateEditorPreset,
		handleExportEditorPreset,
		handleImportEditorPreset,
		handleDeleteEditorPreset,
		defaultLookId,
		handleSetDefaultLook,
	} = looks;
	const activeUserLookId = currentEditorPreset?.id ?? null;
	const title = tSettings("looks.title", "Saved looks");
	const newRecordingsLabel = tSettings("looks.newRecordings", "New recordings");
	return (
		<InspectorGroup title={title}>
			{/* The hint belongs to the title: 4px under it, the looks 12px below. */}
			<div className="-mt-2 flex flex-col gap-3">
				<p className={cn(HINT_CLASS, "text-pretty")}>
					{tSettings(
						"looks.hint",
						"Sets background, frame, cursor and motion in one click.",
					)}
				</p>
				<fieldset aria-label={title} className="grid min-w-auto grid-cols-2 gap-2">
					{builtInLooks.map((look) => (
						<LookCard
							key={look.id}
							name={tSettings(`looks.${look.id}`, look.name)}
							description={
								look.id === "noBackground"
									? tSettings(
											"looks.noBackgroundHint",
											"Turns on Transparent background. Cursor and zoom settings stay as they are.",
										)
									: undefined
							}
							preview={getBuiltInPreview(look)}
							selected={activeUserLookId === null && activeBuiltInLookId === look.id}
							onSelect={() => handleApplyBuiltInLook(look.id)}
						/>
					))}
					{editorPresets.map((preset) => (
						<LookCard
							key={preset.id}
							name={preset.name}
							description={
								preset.id === defaultLookId
									? tSettings(
											"looks.usedForNewRecordings",
											"Used for new recordings",
										)
									: undefined
							}
							preview={{
								background: preset.snapshot.wallpaper,
								padding: preset.snapshot.padding.top,
								borderRadius: preset.snapshot.borderRadius,
								shadowIntensity: preset.snapshot.shadowIntensity,
								frameShadow: preset.snapshot.frameShadow,
								frameBorder: preset.snapshot.frameBorder,
								colorGrade: preset.snapshot.colorGrade,
							}}
							selected={activeUserLookId === preset.id}
							onSelect={() => handleApplyEditorPreset(preset.id)}
							userActions={{
								removeLabel: t(
									"editor.presets.deleteAriaLabel",
									"Delete look {{name}}",
									{
										name: preset.name,
									},
								),
								onRequestRename: () => setRenamingPreset(preset),
								onUpdate: () => handleUpdateEditorPreset(preset.id),
								onExport: () => handleExportEditorPreset(preset.id),
								onRemove: () => handleDeleteEditorPreset(preset.id),
							}}
						/>
					))}
					<div className="col-span-2 flex min-w-0 items-center gap-2">
						<SaveLookButton
							looks={looks}
							label={tSettings("looks.saveCurrent", "Save current")}
						/>
						<ImportLookButton onImport={handleImportEditorPreset} />
					</div>
				</fieldset>
			</div>
			<RenameLookDialog
				preset={renamingPreset}
				onClose={() => setRenamingPreset(null)}
				onRename={handleRenameEditorPreset}
			/>
			{editorPresets.length > 0 ? (
				<div data-default-look-row>
					<FieldRow label={newRecordingsLabel}>
						<DefaultLookSelect
							looks={editorPresets}
							value={defaultLookId}
							onChange={handleSetDefaultLook}
							ariaLabel={newRecordingsLabel}
						/>
					</FieldRow>
				</div>
			) : null}
		</InspectorGroup>
	);
}
