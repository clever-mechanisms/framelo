import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { Plus } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/components/ui/toast";
import {
	addCustomFont,
	type CustomFont,
	DuplicateFontError,
	generateFontId,
	isValidGoogleFontsUrl,
	parseFontFamilyFromImport,
} from "@/lib/customFonts";
import { useScopedT } from "../../../contexts/I18nContext";
import { HINT_CLASS } from "./primitives";

const FIELD_CLASS = "flex flex-col gap-1.5";
const FIELD_LABEL_CLASS = "text-sm font-medium text-foreground";

interface AddCustomFontDialogProps {
	onFontAdded?: (font: CustomFont) => void;
	/** Controlled open state; when set, the dialog renders no trigger of its own (the font menu opens it). */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
}

export function AddCustomFontDialog({
	onFontAdded,
	open: controlledOpen,
	onOpenChange,
}: AddCustomFontDialogProps) {
	const t = useScopedT("dialogs");
	const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
	const open = controlledOpen ?? uncontrolledOpen;
	const [importUrl, setImportUrl] = useState("");
	const [fontName, setFontName] = useState("");
	const [loading, setLoading] = useState(false);

	const resetForm = () => {
		setImportUrl("");
		setFontName("");
		setLoading(false);
	};

	const handleOpenChange = (nextOpen: boolean) => {
		setUncontrolledOpen(nextOpen);
		onOpenChange?.(nextOpen);
		if (!nextOpen) {
			resetForm();
		}
	};

	const handleImportUrlChange = (url: string) => {
		setImportUrl(url);

		// Auto-extract font name if valid Google Fonts URL
		if (isValidGoogleFontsUrl(url)) {
			const extracted = parseFontFamilyFromImport(url);
			if (extracted && !fontName) {
				setFontName(extracted);
			}
		}
	};

	const handleAdd = async () => {
		const normalizedImportUrl = importUrl.trim();
		const normalizedFontName = fontName.trim();

		// Validate inputs
		if (!normalizedImportUrl) {
			toast.error(t("addFont.enterUrl"));
			return;
		}

		if (!isValidGoogleFontsUrl(normalizedImportUrl)) {
			toast.error(t("addFont.invalidUrl"));
			return;
		}

		if (!normalizedFontName) {
			toast.error(t("addFont.enterName"));
			return;
		}

		setLoading(true);

		try {
			// Extract font family from URL
			const fontFamily = parseFontFamilyFromImport(normalizedImportUrl);
			if (!fontFamily) {
				toast.error(t("addFont.extractFailed"));
				return;
			}

			// Create custom font object
			const newFont: CustomFont = {
				id: generateFontId(normalizedFontName),
				name: normalizedFontName,
				fontFamily: fontFamily,
				importUrl: normalizedImportUrl,
			};

			// Add font (this will load and verify it) - throws if it fails
			await addCustomFont(newFont);

			// Notify parent
			if (onFontAdded) {
				onFontAdded(newFont);
			}

			toast.success(t("addFont.addSuccess", undefined, { name: normalizedFontName }));

			// Reset and close
			handleOpenChange(false);
		} catch (error) {
			console.error("Failed to add custom font:", error);
			if (error instanceof DuplicateFontError) {
				toast.error(t("addFont.addFailed"), {
					description: t("addFont.alreadyAdded", "This font has already been added."),
				});
				return;
			}

			const errorMessage = error instanceof Error ? error.message : "Failed to load font";
			toast.error(t("addFont.addFailed"), {
				description: errorMessage.includes("timeout")
					? t("addFont.loadTimeout")
					: t("addFont.loadFailed"),
			});
		} finally {
			setLoading(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			{controlledOpen === undefined ? (
				<DialogTrigger>
					<Button
						variant="ghost"
						size="sm"
						className="h-8 gap-1.5 px-2 text-xs text-accent"
					>
						<Plus className="size-3" />
						{t("addFont.title")}
					</Button>
				</DialogTrigger>
			) : null}
			<DialogContent className="max-w-md gap-6">
				<DialogHeader className="gap-1 pe-8">
					<DialogTitle>{t("addFont.heading")}</DialogTitle>
					<DialogDescription>{t("addFont.description")}</DialogDescription>
				</DialogHeader>

				{/* Each field stacks its label, a full-width input and its hint (RULES.md "Fields"). */}
				<div className="flex flex-col gap-5">
					<div className={FIELD_CLASS}>
						<Label htmlFor="import-url" className={FIELD_LABEL_CLASS}>
							{t("addFont.urlLabel")}
						</Label>
						<Input
							id="import-url"
							className="w-full"
							placeholder={t("addFont.urlPlaceholder")}
							value={importUrl}
							onChange={(e) => handleImportUrlChange(e.target.value)}
						/>
						<p className={HINT_CLASS}>{t("addFont.urlHelp")}</p>
					</div>

					<div className={FIELD_CLASS}>
						<Label htmlFor="font-name" className={FIELD_LABEL_CLASS}>
							{t("addFont.nameLabel")}
						</Label>
						<Input
							id="font-name"
							className="w-full"
							placeholder={t("addFont.namePlaceholder")}
							value={fontName}
							onChange={(e) => setFontName(e.target.value)}
						/>
						<p className={HINT_CLASS}>{t("addFont.nameHelp")}</p>
					</div>
				</div>

				<DialogFooter>
					<Button variant="ghost" onClick={() => handleOpenChange(false)}>
						{t("addFont.cancel")}
					</Button>
					<Button onClick={handleAdd} disabled={loading}>
						{loading ? t("addFont.adding") : t("addFont.addFont")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
