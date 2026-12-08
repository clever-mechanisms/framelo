import { toast } from "@/components/ui/toast";
import type { useI18n } from "@/contexts/I18nContext";
import { runAnnouncementAction } from "@/lib/announcementActions";
import type { Announcement } from "@/lib/announcements";

/** Runs the announcement's action, then `onOpened`; a failure shows a toast instead. */
export async function openAnnouncementAction(
	announcement: Announcement,
	t: ReturnType<typeof useI18n>["t"],
	onOpened: () => void,
): Promise<void> {
	if (!announcement.action) {
		return;
	}

	try {
		const result = await runAnnouncementAction(announcement.action);
		if (!result.success) {
			toast.error(result.error || t("announcements.openFailed", "Failed to open link."));
			return;
		}
		onOpened();
	} catch (error) {
		toast.error(`${t("announcements.openFailed", "Failed to open link.")} ${String(error)}`);
	}
}
