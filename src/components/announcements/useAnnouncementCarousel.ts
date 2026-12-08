import { useEffect, useRef, useState } from "react";
import { BUNDLED_ANNOUNCEMENT_FEED } from "@/content/announcements";
import { dismissAnnouncements, recordAnnouncementImpression } from "@/lib/announcementState";
import type { Announcement, AnnouncementAudience } from "@/lib/announcements";
import { loadEligibleAnnouncements } from "./loadAnnouncements";

/** The bundled and remote announcements this audience should see as a popup, and its aspect ratio. */
async function loadPopupAnnouncements(audience: AnnouncementAudience) {
	const { announcements, remoteSettings } = await loadEligibleAnnouncements(audience);
	const eligible = announcements.filter(
		(announcement) =>
			announcement.presentation !== "notification" &&
			announcement.presentation !== "banner" &&
			announcement.presentation !== "export",
	);
	const aspectRatio =
		remoteSettings.aspectRatio ?? BUNDLED_ANNOUNCEMENT_FEED.settings.aspectRatio;
	return { eligible, aspectRatio };
}

/**
 * The popup announcements and which one shows: loads them for `audience`, counts one impression
 * per announcement a session, advances timed ones, and dismisses the current one.
 */
export function useAnnouncementCarousel(audience: AnnouncementAudience) {
	const [announcements, setAnnouncements] = useState<Announcement[]>([]);
	const [currentIndex, setCurrentIndex] = useState(0);
	const [open, setOpen] = useState(false);
	const [popupAspectRatio, setPopupAspectRatio] = useState(
		BUNDLED_ANNOUNCEMENT_FEED.settings.aspectRatio,
	);
	const countedThisSessionRef = useRef(new Set<string>());

	useEffect(() => {
		let cancelled = false;

		void loadPopupAnnouncements(audience).then(({ eligible, aspectRatio }) => {
			if (cancelled) {
				return;
			}
			setPopupAspectRatio(aspectRatio);
			setAnnouncements(eligible);
			setCurrentIndex(0);
			setOpen(eligible.length > 0);
		});
		return () => {
			cancelled = true;
		};
	}, [audience]);

	const current: Announcement | undefined = announcements[currentIndex];
	const currentId = current?.id;

	useEffect(() => {
		if (!open || !currentId || countedThisSessionRef.current.has(currentId)) {
			return;
		}

		countedThisSessionRef.current.add(currentId);
		recordAnnouncementImpression(currentId);
	}, [currentId, open]);

	useEffect(() => {
		if (!open || !current?.displayDurationSeconds) {
			return;
		}

		const timeout = window.setTimeout(() => {
			if (currentIndex >= announcements.length - 1) {
				setOpen(false);
				return;
			}
			setCurrentIndex((index) => index + 1);
		}, current.displayDurationSeconds * 1_000);

		return () => window.clearTimeout(timeout);
	}, [announcements.length, current?.displayDurationSeconds, currentIndex, open]);

	const dismissCurrent = () => {
		if (!current) {
			setOpen(false);
			return;
		}

		dismissAnnouncements([current.id]);

		const remaining = announcements.filter((announcement) => announcement.id !== current.id);
		setAnnouncements(remaining);
		if (remaining.length === 0) {
			setOpen(false);
			setCurrentIndex(0);
			return;
		}

		setCurrentIndex((index) => Math.min(index, remaining.length - 1));
	};

	return {
		announcements,
		current,
		currentIndex,
		setCurrentIndex,
		open,
		setOpen,
		popupAspectRatio,
		dismissCurrent,
	};
}
