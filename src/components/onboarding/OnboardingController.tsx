import { Modal } from "@heroui/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/contexts/I18nContext";
import { loadAppSetting, saveAppSetting } from "@/lib/appSettings";
import { OnboardingLayout } from "./OnboardingLayout";
import { OnboardingPermissions } from "./OnboardingPermissions";

const SEEN_KEY = "framelo.onboarding.v1.seen";

/** True when screen recording and accessibility are already allowed, so the welcome has nothing to ask. */
async function hasRecordingPermissions() {
	try {
		const [screen, accessibility] = await Promise.all([
			window.electronAPI.getScreenRecordingPermissionStatus(),
			window.electronAPI.getAccessibilityPermissionStatus(),
		]);
		return (
			screen.success &&
			screen.status === "granted" &&
			accessibility.success &&
			accessibility.trusted
		);
	} catch {
		return false;
	}
}

export function OnboardingController({
	requestNonce,
	ready,
}: {
	requestNonce: number;
	ready: boolean;
}) {
	const { t } = useI18n();
	const [open, setOpen] = useState(false);
	const checked = useRef(false);
	useEffect(() => {
		if (requestNonce > 0) setOpen(true);
	}, [requestNonce]);
	const close = useCallback(() => {
		// Dismissing counts as seen; the recorder asks again if a permission is missing.
		saveAppSetting(SEEN_KEY, true);
		saveAppSetting("framelo.onboarding.permissionsRequested", false);
		setOpen(false);
	}, []);

	useEffect(() => {
		if (!ready || checked.current) return;
		checked.current = true;
		if (loadAppSetting<boolean>("framelo.onboarding.permissionsRequested")) {
			setOpen(true);
			return;
		}
		if (loadAppSetting<boolean>(SEEN_KEY)) return;
		void hasRecordingPermissions().then((granted) => {
			if (granted) saveAppSetting(SEEN_KEY, true);
			else setOpen(true);
		});
	}, [ready]);

	useEffect(() => window.electronAPI.onRecordingPermissionsRequested(() => setOpen(true)), []);

	const finish = () => {
		close();
		void window.electronAPI.showRecordingHud();
	};

	return (
		<Modal
			isOpen={open}
			onOpenChange={(value) => {
				if (!value) close();
			}}
		>
			<Modal.Backdrop>
				<Modal.Container size="cover" placement="center" className="p-4">
					<Modal.Dialog
						aria-label="Recording permissions"
						className="h-[min(760px,calc(100dvh-32px))] min-h-0 w-full max-w-[720px] gap-0 overflow-hidden rounded-3xl p-0"
					>
						<OnboardingLayout>
							<OnboardingPermissions onFinish={finish} />
						</OnboardingLayout>
						<Modal.CloseTrigger
							aria-label={t("common.actions.close")}
							className="z-20"
						/>
					</Modal.Dialog>
				</Modal.Container>
			</Modal.Backdrop>
		</Modal>
	);
}
