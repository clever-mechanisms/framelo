import { pathToFileURL } from "node:url";
import { desktopCapturer, webContents as electronWebContents, session } from "electron";
import { RENDERER_INDEX_HTML, VITE_DEV_SERVER_URL } from "./appWindow";
import { IS_E2E_RUN, installE2eSessionGuards } from "./e2eGuard";
import { beginHudCaptureProtection } from "./hudOverlayCaptureProtection";
import { getHudOverlayWindow } from "./hudOverlayState";
import { getSelectedSourceId } from "./ipc/handlers";
import { resolveDisplayMediaSource } from "./ipc/sources/sourceMapping";
import { shouldGrantDisplayCapture, shouldGrantMediaPermission } from "./permissionPolicy";
import { getPackagedRendererBaseUrl } from "./rendererServer";

function getTrustedCaptureDocumentBaseUrls(): string[] {
	const trustedUrls = [pathToFileURL(RENDERER_INDEX_HTML).href];

	if (VITE_DEV_SERVER_URL) {
		trustedUrls.push(VITE_DEV_SERVER_URL);
	}

	const packagedRendererBaseUrl = getPackagedRendererBaseUrl();
	if (packagedRendererBaseUrl) {
		trustedUrls.push(new URL("/", packagedRendererBaseUrl).href);
	}

	return trustedUrls;
}

function isHudWebContents(webContents: Electron.WebContents | null): boolean {
	if (!webContents || webContents.isDestroyed()) {
		return false;
	}

	return getHudOverlayWindow()?.webContents === webContents;
}

function toSecurityOrigins(securityOrigin: string | undefined): string[] {
	return securityOrigin === undefined ? [] : [securityOrigin];
}

/** Media permissions go only to the HUD's own documents; device APIs are never granted. */
export function installSessionPermissionHandlers() {
	session.defaultSession.setPermissionCheckHandler(
		(webContents, permission, requestingOrigin, details) => {
			return shouldGrantMediaPermission(
				{
					permission,
					isTrustedCaptureWindow: isHudWebContents(webContents),
					isMainFrame: details.isMainFrame,
					currentDocumentUrl: webContents?.getURL() ?? "",
					// Electron 39 may supply the last committed document URL, including its
					// query, in the requestingOrigin argument for media checks.
					requestingUrl: details.requestingUrl ?? requestingOrigin,
					securityOrigins: toSecurityOrigins(details.securityOrigin),
				},
				getTrustedCaptureDocumentBaseUrls(),
			);
		},
	);

	session.defaultSession.setPermissionRequestHandler(
		(webContents, permission, callback, details) => {
			const securityOrigin = "securityOrigin" in details ? details.securityOrigin : undefined;

			callback(
				shouldGrantMediaPermission(
					{
						permission,
						isTrustedCaptureWindow: isHudWebContents(webContents),
						isMainFrame: details.isMainFrame,
						currentDocumentUrl: webContents.getURL(),
						requestingUrl: details.requestingUrl,
						securityOrigins: toSecurityOrigins(securityOrigin),
					},
					getTrustedCaptureDocumentBaseUrls(),
				),
			);
		},
	);

	// Framelo does not use WebHID, Web Serial, or WebUSB. Do not grant devices by default.
	session.defaultSession.setDevicePermissionHandler(() => false);
	// Under FRAMELO_E2E (the Playwright Electron suite) every media request is denied instead.
	installE2eSessionGuards();
}

/** Whether `frame` is the top-level frame of the HUD window. */
function isHudMainFrame(frame: Electron.WebFrameMain | null): boolean {
	if (!frame) {
		return false;
	}
	const owner = electronWebContents.fromFrame(frame);
	return Boolean(owner && isHudWebContents(owner) && frame === owner.mainFrame);
}

function shouldGrantDisplayMediaRequest(
	request: Electron.DisplayMediaRequestHandlerHandlerRequest,
) {
	const frame = request.frame;
	const liveFrame = frame && !frame.isDestroyed() ? frame : null;

	return shouldGrantDisplayCapture(
		{
			isTrustedCaptureWindow: isHudMainFrame(liveFrame),
			isMainFrame: liveFrame?.parent === null,
			currentDocumentUrl: liveFrame?.url ?? "",
			securityOrigin: request.securityOrigin,
			videoRequested: request.videoRequested,
		},
		getTrustedCaptureDocumentBaseUrls(),
	);
}

/**
 * Lands the renderer's getDisplayMedia() calls on the pre-selected source without showing a
 * system picker.
 *
 * IMPORTANT: The callback must receive a plain { id, name } Video object.
 * Passing the full DesktopCapturerSource (with thumbnail, appIcon, etc.)
 * via an unsafe cast breaks Electron's internal cursor-constraint
 * propagation and causes cursor: 'never' from the renderer to be silently
 * ignored by the native capture pipeline.
 */
export function installDisplayMediaRequestHandler() {
	session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
		if (IS_E2E_RUN) {
			callback({});
			return;
		}
		try {
			if (!shouldGrantDisplayMediaRequest(request)) {
				callback({});
				return;
			}

			// Browser capture starts as soon as this callback
			// resolves, before recording-state-changed is emitted.
			beginHudCaptureProtection();

			const video = await resolveDisplayMediaSource({
				selectedSourceId: getSelectedSourceId(),
				getSources: () =>
					desktopCapturer.getSources({
						types: ["screen", "window"],
						thumbnailSize: { width: 0, height: 0 },
					}),
			});
			callback(video ? { video } : {});
		} catch (error) {
			console.error("setDisplayMediaRequestHandler error:", error);
			callback({});
		}
	});
}
