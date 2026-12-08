import { Header } from "@heroui/react";
import { useEffect, useState } from "react";
import { Plus } from "@/components/ui/icons";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectSeparator,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { type CustomFont, getCustomFonts } from "@/lib/customFonts";
import { cn } from "@/lib/utils";
import { useScopedT } from "../../../contexts/I18nContext";
import { AddCustomFontDialog } from "./AddCustomFontDialog";

/** Built-in font stacks offered for annotations and captions. */
const FONT_FAMILY_VALUES = [
	{ value: "system-ui, -apple-system, sans-serif", labelKey: "fontStyles.classic" },
	{ value: "Georgia, serif", labelKey: "fontStyles.editor" },
	{ value: "Impact, Arial Black, sans-serif", labelKey: "fontStyles.strong" },
	{ value: "Courier New, monospace", labelKey: "fontStyles.typewriter" },
	{ value: "Brush Script MT, cursive", labelKey: "fontStyles.deco" },
	{ value: "Arial, sans-serif", labelKey: "fontStyles.simple" },
	{ value: "Verdana, sans-serif", labelKey: "fontStyles.modern" },
	{ value: "Trebuchet MS, sans-serif", labelKey: "fontStyles.clean" },
];

/** Menu entry that opens the Add Google Font dialog instead of picking a font. */
const ADD_FONT_VALUE = "__framelo-add-google-font__";

function fontDisplayName(fontFamily: string) {
	return fontFamily.split(",")[0].replaceAll('"', "").trim();
}

/**
 * Font picker with the built-in styles, the user's Google fonts and, last in the menu,
 * "Add Google Font…". `defaultOption` adds a first entry for the feature's own default font.
 */
export function FontFamilySelect({
	value,
	onChange,
	label,
	defaultOption,
	triggerClassName,
}: {
	value: string;
	onChange: (fontFamily: string) => void;
	label: string;
	defaultOption?: { value: string; label: string };
	triggerClassName?: string;
}) {
	const t = useScopedT("editor");
	const tDialogs = useScopedT("dialogs");
	const [customFonts, setCustomFonts] = useState<CustomFont[]>([]);
	const [addFontOpen, setAddFontOpen] = useState(false);
	useEffect(() => {
		setCustomFonts(getCustomFonts());
	}, []);

	const known =
		defaultOption?.value === value ||
		FONT_FAMILY_VALUES.some((font) => font.value === value) ||
		customFonts.some((font) => font.fontFamily === value);

	return (
		<>
			<Select
				aria-label={label}
				value={value}
				onValueChange={(next) => {
					if (next === ADD_FONT_VALUE) setAddFontOpen(true);
					else onChange(next);
				}}
				className="w-full"
			>
				<SelectTrigger className={cn("h-8 min-h-8 w-full py-1", triggerClassName)}>
					<SelectValue placeholder={t("annotations.selectStyle")} />
				</SelectTrigger>
				<SelectContent className="max-h-[300px]">
					{!known && value ? (
						<SelectItem value={value} textValue={fontDisplayName(value)}>
							{fontDisplayName(value)}
						</SelectItem>
					) : null}
					{defaultOption ? (
						<SelectItem
							value={defaultOption.value}
							textValue={defaultOption.label}
							style={{ fontFamily: defaultOption.value }}
						>
							{defaultOption.label}
						</SelectItem>
					) : null}
					{FONT_FAMILY_VALUES.map((font) => (
						<SelectItem
							key={font.value}
							value={font.value}
							textValue={t(font.labelKey)}
							style={{ fontFamily: font.value }}
						>
							{t(font.labelKey)}
						</SelectItem>
					))}
					{customFonts.length > 0 ? (
						<SelectGroup>
							<Header className="px-2 pb-1 pt-2 text-xs font-semibold text-muted">
								{t("annotations.customFonts", "Custom fonts")}
							</Header>
							{customFonts.map((font) => (
								<SelectItem
									key={font.id}
									value={font.fontFamily}
									textValue={font.name}
									style={{ fontFamily: font.fontFamily }}
								>
									{font.name}
								</SelectItem>
							))}
						</SelectGroup>
					) : null}
					<SelectSeparator />
					<SelectItem value={ADD_FONT_VALUE} textValue={tDialogs("addFont.title")}>
						<Plus className="size-4 shrink-0 text-muted" aria-hidden="true" />
						{tDialogs("addFont.title")}
					</SelectItem>
				</SelectContent>
			</Select>
			<AddCustomFontDialog
				open={addFontOpen}
				onOpenChange={setAddFontOpen}
				onFontAdded={(font) => {
					setCustomFonts(getCustomFonts());
					onChange(font.fontFamily);
				}}
			/>
		</>
	);
}
