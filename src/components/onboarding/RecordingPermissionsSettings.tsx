import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PreferenceGroup, PreferencePage, PreferenceRow } from "@/components/ui/PreferenceLayout";
import { useScopedT } from "@/contexts/I18nContext";
import { onWindowReturn } from "./onWindowReturn";
import { type RecordingPermission, requestRecordingPermission } from "./requestRecordingPermission";

type PermissionKey = RecordingPermission;
/** `onDemand`: the system asks the first time a device is used (no settings to check). */
type PermissionState = "granted" | "notDetermined" | "denied" | "onDemand";
type Statuses = Partial<Record<PermissionKey, PermissionState>>;

const MEDIA_KINDS = ["microphone", "camera"] as const;

function mediaState(status: string | undefined): PermissionState {
	if (status === "granted") return "granted";
	return status === "denied" || status === "restricted" ? "denied" : "notDetermined";
}

/** Live status of every permission Framelo uses, with a way to grant what is missing. */
export function RecordingPermissionsSettings({ onReview }: { onReview?: () => void }) {
	const tSettings = useScopedT("settings");
	const [statuses, setStatuses] = useState<Statuses>();
	const [busy, setBusy] = useState<PermissionKey | "refresh">();
	const [error, setError] = useState<string>();
	const checkFailed = tSettings(
		"preferences.permissions.checkFailed",
		"Could not check permissions. Please try again.",
	);

	const refresh = useCallback(async () => {
		try {
			const next: Statuses = {};
			const [screen, accessibility] = await Promise.all([
				window.electronAPI.getScreenRecordingPermissionStatus(),
				window.electronAPI.getAccessibilityPermissionStatus(),
			]);
			if (!screen.success || !accessibility.success) throw new Error(checkFailed);
			next.screen = mediaState(screen.status);
			next.accessibility = accessibility.trusted ? "granted" : "notDetermined";
			const media = window.electronAPI.getMediaAccessStatus
				? await Promise.all(
						MEDIA_KINDS.map((kind) => window.electronAPI.getMediaAccessStatus(kind)),
					)
				: [];
			MEDIA_KINDS.forEach((kind, index) => {
				const result = media[index];
				next[kind] = result?.success ? mediaState(result.status) : "onDemand";
			});
			setStatuses(next);
			setError(undefined);
		} catch (error) {
			setError(error instanceof Error ? error.message : String(error));
		}
	}, [checkFailed]);

	useEffect(() => {
		void refresh();
		return onWindowReturn(() => void refresh());
	}, [refresh]);

	const allow = async (key: PermissionKey) => {
		if (busy) return;
		setBusy(key);
		try {
			await requestRecordingPermission(key, {
				openFailed: tSettings(
					"preferences.permissions.openFailed",
					"Could not open System Settings.",
				),
			});
			await refresh();
		} catch (error) {
			setError(error instanceof Error ? error.message : String(error));
		} finally {
			setBusy(undefined);
		}
	};

	const rows: Array<{ key: PermissionKey; title: string; description: string }> = [
		{
			key: "screen",
			title: tSettings("preferences.permissions.screen", "Screen recording"),
			description: tSettings(
				"preferences.permissions.screenDescription",
				"Capture your screen, windows and selected areas.",
			),
		},
		{
			key: "accessibility",
			title: tSettings("preferences.permissions.accessibility", "Accessibility (cursor)"),
			description: tSettings(
				"preferences.permissions.accessibilityDescription",
				"Track your cursor and highlight clicks.",
			),
		},
		{
			key: "microphone",
			title: tSettings("preferences.permissions.microphone", "Microphone"),
			description: tSettings(
				"preferences.permissions.microphoneDescription",
				"Record your voice with a microphone.",
			),
		},
		{
			key: "camera",
			title: tSettings("preferences.permissions.camera", "Camera"),
			description: tSettings(
				"preferences.permissions.cameraDescription",
				"Record yourself with a camera.",
			),
		},
	];

	return (
		<PreferencePage
			title={tSettings("preferences.sections.permissions", "Permissions")}
			description={tSettings(
				"preferences.permissions.descriptionMac",
				"Framelo needs these to record. After you allow one in System Settings, come back here; macOS may ask you to restart Framelo.",
			)}
		>
			<PreferenceGroup
				footer={
					<div className="flex flex-wrap items-center gap-2">
						<Button
							variant="secondary"
							size="sm"
							disabled={Boolean(busy)}
							onClick={() => {
								setBusy("refresh");
								void refresh().finally(() => setBusy(undefined));
							}}
						>
							{tSettings("preferences.permissions.checkAgain", "Check again")}
						</Button>
						{onReview && (
							<Button variant="secondary" size="sm" onClick={onReview}>
								{tSettings(
									"preferences.permissions.openSetup",
									"Open permission setup…",
								)}
							</Button>
						)}
					</div>
				}
			>
				{rows.map(({ key, title, description }) => {
					const state = statuses?.[key];
					return (
						<PreferenceRow key={key} title={title} description={description}>
							{/* The status sits with the action on the right, so titles line up with their descriptions. */}
							<PermissionControl
								state={state}
								title={title}
								busy={Boolean(busy)}
								opening={busy === key}
								onAllow={() => void allow(key)}
								tSettings={tSettings}
							/>
						</PreferenceRow>
					);
				})}
			</PreferenceGroup>
			{error && (
				<p role="alert" className="text-xs text-danger">
					{error}
				</p>
			)}
		</PreferencePage>
	);
}

/** A permission's status, and an Allow button while it is missing. */
function PermissionControl({
	state,
	title,
	busy,
	opening,
	onAllow,
	tSettings,
}: {
	state: PermissionState | undefined;
	title: string;
	busy: boolean;
	opening: boolean;
	onAllow: () => void;
	tSettings: ReturnType<typeof useScopedT>;
}) {
	if (state === undefined) {
		return (
			<output className="text-xs text-muted">
				{tSettings("preferences.permissions.checking", "Checking…")}
			</output>
		);
	}
	if (state === "granted") {
		return (
			<PermissionStatus tone="bg-success">
				{tSettings("preferences.permissions.allowed", "Allowed")}
			</PermissionStatus>
		);
	}
	if (state === "onDemand") {
		return (
			<PermissionStatus tone="bg-muted/40">
				{tSettings("preferences.permissions.onDemand", "Asked when first used")}
			</PermissionStatus>
		);
	}
	return (
		<div className="flex items-center gap-3">
			<PermissionStatus tone={state === "denied" ? "bg-danger" : "bg-warning"}>
				{state === "denied" && tSettings("preferences.permissions.blocked", "Blocked")}
			</PermissionStatus>
			<Button
				variant="secondary"
				size="sm"
				disabled={busy}
				aria-label={tSettings("preferences.permissions.allowNamed", "Allow {{name}}", {
					name: title,
				})}
				onClick={onAllow}
			>
				{opening
					? tSettings("preferences.permissions.opening", "Opening…")
					: tSettings("preferences.permissions.allow", "Allow…")}
			</Button>
		</div>
	);
}

/** A status dot (the only colored part) and an optional muted word, e.g. "● Allowed". */
function PermissionStatus({ tone, children }: { tone: string; children?: ReactNode }) {
	return (
		<span className="flex items-center gap-1.5 whitespace-nowrap text-xs text-muted">
			<span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${tone}`} />
			{children}
		</span>
	);
}
