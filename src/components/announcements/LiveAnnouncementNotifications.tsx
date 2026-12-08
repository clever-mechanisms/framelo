import { useEffect, useRef } from "react";
import { toast } from "@/components/ui/toast";
import { useI18n } from "@/contexts/I18nContext";
import { runAnnouncementAction } from "@/lib/announcementActions";
import { dismissAnnouncements, recordAnnouncementImpression } from "@/lib/announcementState";
import type { AnnouncementAction, AnnouncementAudience } from "@/lib/announcements";
import { loadEligibleAnnouncements } from "./loadAnnouncements";

const DEFAULT_NOTIFICATION_DURATION_SECONDS = 10;
const MAX_NOTIFICATIONS_PER_LOAD = 5;

function runNotificationAction(
	action: AnnouncementAction,
	dismiss: () => void,
	t: ReturnType<typeof useI18n>["t"],
): void {
	void runAnnouncementAction(action)
		.then((result) => {
			if (result.success) {
				dismiss();
				return;
			}
			toast.error(result.error || t("announcements.openFailed", "Failed to open link."));
		})
		.catch((error) => {
			toast.error(
				`${t("announcements.openFailed", "Failed to open link.")} ${String(error)}`,
			);
		});
}

export function LiveAnnouncementNotifications({ audience }: { audience: AnnouncementAudience }) {
	const { t } = useI18n();
	const shownThisSessionRef = useRef(new Set<string>());

	useEffect(() => {
		let cancelled = false;

		const showNotifications = async () => {
			const { announcements } = await loadEligibleAnnouncements(audience);
			if (cancelled) {
				return;
			}

			const notifications = announcements
				.filter((announcement) => announcement.presentation === "notification")
				.slice(0, MAX_NOTIFICATIONS_PER_LOAD);

			for (const announcement of notifications) {
				if (shownThisSessionRef.current.has(announcement.id)) {
					continue;
				}

				shownThisSessionRef.current.add(announcement.id);
				recordAnnouncementImpression(announcement.id);
				const dismiss = () => dismissAnnouncements([announcement.id]);
				const controls = {
					action: announcement.controls?.action !== false,
				};
				const action = announcement.action;

				toast(<span className="cursor-text select-text">{announcement.title}</span>, {
					id: `live-announcement:${announcement.id}`,
					description: (
						<div className="cursor-text select-text">
							<p className="whitespace-pre-line">{announcement.body}</p>
						</div>
					),
					duration:
						(announcement.displayDurationSeconds ??
							DEFAULT_NOTIFICATION_DURATION_SECONDS) * 1_000,
					onDismiss: dismiss,
					action:
						action && controls.action
							? {
									label: action.label,
									onClick: () => runNotificationAction(action, dismiss, t),
								}
							: undefined,
				});
			}
		};

		void showNotifications();
		return () => {
			cancelled = true;
		};
	}, [audience, t]);

	return null;
}
