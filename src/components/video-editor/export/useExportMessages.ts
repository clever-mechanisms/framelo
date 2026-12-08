import { useEffect, useMemo, useRef, useState } from "react";
import { loadEligibleAnnouncements } from "@/components/announcements/loadAnnouncements";
import type { Translator } from "@/contexts/I18nContext";
import { recordAnnouncementImpression } from "@/lib/announcementState";
import type { Announcement } from "@/lib/announcements";

const DEFAULT_MESSAGE_DURATION_SECONDS = 6;
const MAX_EXPORT_MESSAGE_LENGTH = 220;

export type ExportMessage = {
	id: string;
	text: string;
	durationSeconds: number;
	announcementId?: string;
};

function compactMessage(value: string): string {
	const compacted = value.replaceAll(/\s+/g, " ").trim();
	if (compacted.length <= MAX_EXPORT_MESSAGE_LENGTH) return compacted;
	return `${compacted.slice(0, MAX_EXPORT_MESSAGE_LENGTH - 1).trimEnd()}…`;
}

export function buildExportMessageStream(
	tips: ExportMessage[],
	announcements: ExportMessage[],
): ExportMessage[] {
	const stream: ExportMessage[] = [];
	const length = Math.max(tips.length, announcements.length);
	for (let index = 0; index < length; index += 1) {
		if (tips[index]) stream.push(tips[index]);
		if (announcements[index]) stream.push(announcements[index]);
	}
	return stream;
}

function toExportMessage(announcement: Announcement): ExportMessage {
	return {
		id: `announcement:${announcement.id}`,
		announcementId: announcement.id,
		text: compactMessage(`${announcement.title} — ${announcement.body}`),
		durationSeconds: announcement.displayDurationSeconds ?? DEFAULT_MESSAGE_DURATION_SECONDS,
	};
}

export function useExportMessages({
	t,
	active,
}: {
	t: Translator;
	active: boolean;
}): string | null {
	const [announcementMessages, setAnnouncementMessages] = useState<ExportMessage[]>([]);
	const [currentIndex, setCurrentIndex] = useState(0);
	const countedThisSessionRef = useRef(new Set<string>());
	const tips = useMemo<ExportMessage[]>(
		() => [
			{
				id: "tip:auto-zooms",
				text: t(
					"editor.exportTips.autoZooms",
					"Tip: Turn off automatic zooms for new recordings in the Zoom tab",
				),
				durationSeconds: DEFAULT_MESSAGE_DURATION_SECONDS,
			},
			{
				id: "tip:experimental-builds",
				text: t(
					"editor.exportTips.experimentalBuilds",
					"Tip: Try experimental builds from Preferences > Updates",
				),
				durationSeconds: DEFAULT_MESSAGE_DURATION_SECONDS,
			},
			{
				id: "tip:cursor-appearance",
				text: t(
					"editor.exportTips.cursorAppearance",
					"Tip: Change how your cursor looks in the Cursor tab",
				),
				durationSeconds: DEFAULT_MESSAGE_DURATION_SECONDS,
			},
		],
		[t],
	);
	const messages = useMemo(
		() => buildExportMessageStream(tips, announcementMessages),
		[tips, announcementMessages],
	);
	const current = messages[currentIndex % messages.length];

	useEffect(() => {
		let cancelled = false;
		const loadExportAnnouncements = async () => {
			const { announcements } = await loadEligibleAnnouncements("editor");
			if (cancelled) return;
			setAnnouncementMessages(
				announcements
					.filter((announcement) => announcement.presentation === "export")
					.map(toExportMessage),
			);
		};
		void loadExportAnnouncements();
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (!active || messages.length < 2 || !current) return;
		const timeout = window.setTimeout(
			() => setCurrentIndex((index) => (index + 1) % messages.length),
			current.durationSeconds * 1_000,
		);
		return () => window.clearTimeout(timeout);
	}, [active, current, messages.length]);

	useEffect(() => {
		const announcementId = active ? current?.announcementId : undefined;
		if (!announcementId || countedThisSessionRef.current.has(announcementId)) return;
		countedThisSessionRef.current.add(announcementId);
		recordAnnouncementImpression(announcementId);
	}, [active, current]);

	return active ? (current?.text ?? null) : null;
}
