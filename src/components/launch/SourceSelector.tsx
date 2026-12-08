import { useEffect, useRef } from "react";

/**
 * The source-selector window: opens the on-screen capture picker, then closes. Main hands the
 * picked source to the recorder bar; this window renders nothing, so it shows no messages.
 */
export function SourceSelector() {
	const started = useRef(false);
	useEffect(() => {
		if (started.current) return;
		started.current = true;
		void window.electronAPI
			.pickCaptureTarget()
			.catch(() => undefined)
			.finally(() => window.close());
	}, []);
	return null;
}
