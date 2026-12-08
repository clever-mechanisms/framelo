/** Save dialog title and file type for an export, chosen from its file name. */
export function getExportSaveDialogFileType(fileName: string): {
	title: string;
	filters: Array<{ name: string; extensions: string[] }>;
} {
	if (fileName.toLowerCase().endsWith(".gif")) {
		return {
			title: "Save Exported GIF",
			filters: [{ name: "GIF Image", extensions: ["gif"] }],
		};
	}
	return {
		title: "Save Exported Video",
		filters: [{ name: "MP4 Video", extensions: ["mp4"] }],
	};
}
