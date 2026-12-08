export async function logNativeCaptureDiagnostics(context: string) {
	if (typeof window.electronAPI?.getLastNativeCaptureDiagnostics !== "function") {
		return;
	}

	try {
		const result = await window.electronAPI.getLastNativeCaptureDiagnostics();
		if (result.success && result.diagnostics) {
			console.warn(`[NativeCaptureDiagnostics:${context}]`, result.diagnostics);
		}
	} catch (error) {
		console.warn("Failed to load native capture diagnostics:", error);
	}
}

/** `fallbackMessage`, plus the capture helper's last error and saved file when it reported them. */
export async function buildNativeCaptureFailureMessage(context: string, fallbackMessage: string) {
	if (typeof window.electronAPI?.getLastNativeCaptureDiagnostics !== "function") {
		return fallbackMessage;
	}

	try {
		const result = await window.electronAPI.getLastNativeCaptureDiagnostics();
		const diagnostics = result.success ? (result.diagnostics ?? null) : null;
		if (!diagnostics) {
			return fallbackMessage;
		}

		console.warn(`[NativeCaptureDiagnostics:${context}]`, diagnostics);

		const details: string[] = [];
		if (diagnostics.error) {
			details.push(diagnostics.error);
		}
		if (diagnostics.outputPath && (diagnostics.fileSizeBytes ?? 0) > 0) {
			details.push(`Saved file: ${diagnostics.outputPath}`);
		}

		return details.length > 0 ? `${fallbackMessage} ${details.join(". ")}` : fallbackMessage;
	} catch (error) {
		console.warn("Failed to load native capture diagnostics:", error);
		return fallbackMessage;
	}
}
