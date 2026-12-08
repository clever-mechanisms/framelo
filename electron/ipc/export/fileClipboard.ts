// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src-tauri/src/lib.rs
// (copy_video_to_clipboard). Cap uses clipboard-rs set_files; Electron has no file
// clipboard API, so this writes the macOS pasteboard's file URL format directly.
import { pathToFileURL } from "node:url";

export type FileClipboardWriter = {
	writeBuffer: (format: string, buffer: Buffer) => void;
};

// macOS bridges public.file-url to NSFilenamesPboardType and the legacy 'furl' flavor
// automatically, so this one entry is enough for Finder, Mail and Slack to see a file.
export function buildMacFileUrlBuffer(filePath: string) {
	return Buffer.from(pathToFileURL(filePath).href, "utf8");
}

export function copyFileToClipboard(filePath: string, clipboard: FileClipboardWriter) {
	clipboard.writeBuffer("public.file-url", buildMacFileUrlBuffer(filePath));
	return { success: true } as const;
}
