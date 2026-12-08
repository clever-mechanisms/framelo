import { Button } from "@heroui/react";
import { ArrowRightIcon, CheckIcon, CursorIcon, MonitorIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { OnboardingBody, OnboardingFooter, OnboardingHeader } from "./OnboardingLayout";
import { onWindowReturn } from "./onWindowReturn";
import { PermissionsConfetti } from "./PermissionsConfetti";
import { requestRecordingPermission } from "./requestRecordingPermission";

/** What went wrong, for the alert under the permissions. */
function describeError(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

export function OnboardingPermissions({ onFinish }: { onFinish: () => void }) {
	const [checking, setChecking] = useState(true);
	const [screenGranted, setScreenGranted] = useState(false);
	const [accessibilityGranted, setAccessibilityGranted] = useState(false);
	const [busy, setBusy] = useState<string>();
	const [error, setError] = useState<string>();
	const refresh = useCallback(async () => {
		const [screen, accessibility] = await Promise.all([
			window.electronAPI.getScreenRecordingPermissionStatus(),
			window.electronAPI.getAccessibilityPermissionStatus(),
		]);
		if (!screen.success || !accessibility.success)
			throw new Error("Could not check permissions. Try again.");
		setScreenGranted(screen.status === "granted");
		setAccessibilityGranted(accessibility.trusted);
		setError(undefined);
		return screen.status === "granted" && accessibility.trusted;
	}, []);

	useEffect(() => {
		let disposed = false;
		void (async () => {
			try {
				await refresh();
			} catch (error) {
				if (!disposed) setError(describeError(error));
			}
			if (!disposed) setChecking(false);
		})();
		return () => {
			disposed = true;
		};
	}, [refresh]);

	useEffect(() => {
		if (checking) return;
		return onWindowReturn(() => {
			void refresh().catch((error) => setError(describeError(error)));
		});
	}, [checking, refresh]);
	const allow = async (permission: "screen" | "accessibility") => {
		if (busy) return;
		setBusy(permission);
		try {
			await requestRecordingPermission(permission, {
				openFailed: "Could not open System Settings.",
				requestFailed: "Could not request Accessibility access.",
			});
			await refresh();
		} catch (error) {
			setError(describeError(error));
		} finally {
			setBusy(undefined);
		}
	};

	return (
		<div className="onboarding-permissions relative flex min-h-0 flex-col">
			<PermissionsConfetti
				ready={!checking && screenGranted && accessibilityGranted && !error}
			/>
			<OnboardingBody scrollable={false}>
				{checking ? (
					<output className="block py-12 text-center text-sm text-muted">
						Checking permissions…
					</output>
				) : (
					<>
						<OnboardingHeader
							title="Allow Framelo to record"
							description="Enable these permissions in macOS System Settings."
						/>
						<div className="flex flex-col gap-3">
							{[
								{
									key: "screen" as const,
									name: "Screen Recording",
									description: "Capture a screen, window or selected area.",
									granted: screenGranted,
									icon: MonitorIcon,
								},
								{
									key: "accessibility" as const,
									name: "Accessibility",
									description: "Track your cursor and highlight clicks.",
									granted: accessibilityGranted,
									icon: CursorIcon,
								},
							].map(({ key, name, description, granted, icon: Icon }) => (
								<div
									key={key}
									className="onboarding-permission-row flex items-center gap-3 rounded-2xl border border-separator p-4"
								>
									<div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-secondary text-accent">
										<Icon size={22} aria-hidden="true" />
									</div>
									<div className="min-w-0 flex-1">
										<h3 className="text-sm font-semibold">{name}</h3>
										<p className="mt-1 text-xs leading-snug text-muted">
											{description}
										</p>
									</div>
									{granted ? (
										<span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-success">
											<CheckIcon size={16} aria-hidden="true" />
											Allowed
										</span>
									) : (
										<Button
											variant="secondary"
											className="h-11 shrink-0 rounded-xl"
											isDisabled={Boolean(busy)}
											onPress={() => void allow(key)}
											aria-label={`Allow ${name}`}
										>
											{busy === key ? "Opening…" : "Allow"}
										</Button>
									)}
								</div>
							))}
						</div>
						<div className="onboarding-permission-help flex items-center gap-3">
							<p className="flex-1 text-xs leading-snug text-muted">
								{screenGranted && accessibilityGranted
									? "Your screen is captured only when you start recording. Microphone and camera access are requested when you use them."
									: "Return after enabling access. macOS may require restarting Framelo."}
							</p>
							{(!screenGranted || !accessibilityGranted) && (
								<Button
									variant="ghost"
									size="sm"
									className="shrink-0"
									isDisabled={Boolean(busy)}
									onPress={() =>
										void refresh().catch((error) =>
											setError(describeError(error)),
										)
									}
								>
									Check again
								</Button>
							)}
						</div>
						{error && (
							<p role="alert" className="text-sm text-danger">
								{error}
							</p>
						)}
					</>
				)}
			</OnboardingBody>
			<OnboardingFooter>
				<Button
					className="ml-auto"
					isDisabled={
						checking || !screenGranted || !accessibilityGranted || Boolean(busy)
					}
					onPress={onFinish}
				>
					Start recording <ArrowRightIcon size={16} />
				</Button>
			</OnboardingFooter>
		</div>
	);
}
