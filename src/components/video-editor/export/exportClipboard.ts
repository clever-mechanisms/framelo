type FileClipboardApi = {
	copyFileToClipboard: (filePath: string) => Promise<{ success: boolean; error?: string }>;
};

export async function copyExportedFileToClipboard(
	filePath: string,
	api: FileClipboardApi = window.electronAPI,
): Promise<{ success: boolean; error?: string }> {
	try {
		return await api.copyFileToClipboard(filePath);
	} catch (error) {
		return { success: false, error: String(error) };
	}
}
