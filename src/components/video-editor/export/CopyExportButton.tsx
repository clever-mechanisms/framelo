// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/ExportPage.tsx

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Copy } from "@/components/ui/icons";
import { toast } from "@/components/ui/toast";
import type { Translator } from "@/contexts/I18nContext";
import { copyExportedFileToClipboard } from "./exportClipboard";

type Props = {
	filePath: string;
	t: Translator;
};

export function CopyExportButton({ filePath, t }: Props) {
	// A ref, not state: the copy takes a few milliseconds, and dimming the button for that
	// long only reads as a flicker. It still ignores a second click while one runs.
	const copying = useRef(false);

	const label = t("editor.actions.copyFileToClipboard", "Copy file to clipboard");
	return (
		<Button
			type="button"
			variant="ghost"
			title={label}
			onClick={async () => {
				if (copying.current) return;
				copying.current = true;
				const result = await copyExportedFileToClipboard(filePath);
				copying.current = false;
				if (result.success) {
					toast.success(t("editor.exportStatus.fileCopied", "File copied to clipboard"));
				} else {
					toast.error(
						t(
							"editor.exportStatus.fileCopyFailed",
							"Couldn't copy the file to the clipboard.",
						),
						{ description: result.error },
					);
				}
			}}
		>
			<Copy />
			{t("editor.actions.copyFile", "Copy")}
		</Button>
	);
}
