import { BUNDLED_ANNOUNCEMENT_FEED } from "@/content/announcements";
import {
	readAnnouncementImpressionCounts,
	readDismissedAnnouncementIds,
} from "@/lib/announcementState";
import {
	type Announcement,
	type AnnouncementAudience,
	type AnnouncementFeedSettings,
	parseAnnouncementFeed,
	selectAnnouncements,
} from "@/lib/announcements";

/**
 * The bundled and remote announcements `audience` may see now (every presentation; callers keep
 * the ones they show), plus the remote feed's settings. Dismissals and impression counts are read
 * before the app version and the remote feed are fetched.
 */
export async function loadEligibleAnnouncements(audience: AnnouncementAudience): Promise<{
	announcements: Announcement[];
	remoteSettings: AnnouncementFeedSettings;
}> {
	const dismissedIds = new Set(readDismissedAnnouncementIds());
	const impressionCounts = readAnnouncementImpressionCounts();
	const [appVersion, remoteFeed] = await Promise.all([
		window.electronAPI.getAppVersion().catch(() => "0.0.0"),
		window.electronAPI.getAnnouncements().catch(() => null),
	]);
	const parsedRemoteFeed = parseAnnouncementFeed(remoteFeed);
	const announcements = selectAnnouncements({
		bundled: BUNDLED_ANNOUNCEMENT_FEED.announcements,
		remote: parsedRemoteFeed.announcements,
		dismissedIds,
		impressionCounts,
		appVersion,
		audience,
	});
	return { announcements, remoteSettings: parsedRemoteFeed.settings };
}
