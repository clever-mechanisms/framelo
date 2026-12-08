import { useEffect } from "react";

export function useLaunchWindowSystemState(preparePermissions: () => Promise<unknown>) {
	useEffect(() => {
		window.electronAPI.hudOverlayRendererReady();
	}, []);

	useEffect(() => {
		void preparePermissions();
	}, [preparePermissions]);
}
