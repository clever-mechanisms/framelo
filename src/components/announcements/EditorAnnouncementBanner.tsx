import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ArrowRight, ArrowSquareOut, Megaphone, X } from "@/components/ui/icons";
import { useI18n } from "@/contexts/I18nContext";
import { dismissAnnouncements, recordAnnouncementImpression } from "@/lib/announcementState";
import type { Announcement } from "@/lib/announcements";
import { loadEligibleAnnouncements } from "./loadAnnouncements";
import { openAnnouncementAction } from "./openAnnouncementAction";

export function EditorAnnouncementBanner() {
	const { t } = useI18n();
	const [announcements, setAnnouncements] = useState<Announcement[]>([]);
	const countedThisSessionRef = useRef(new Set<string>());
	const current = announcements[0];

	useEffect(() => {
		let cancelled = false;

		const loadBanners = async () => {
			const { announcements: eligible } = await loadEligibleAnnouncements("editor");
			if (cancelled) {
				return;
			}

			setAnnouncements(
				eligible.filter((announcement) => announcement.presentation === "banner"),
			);
		};

		void loadBanners();
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (!current || countedThisSessionRef.current.has(current.id)) {
			return;
		}

		countedThisSessionRef.current.add(current.id);
		recordAnnouncementImpression(current.id);
	}, [current]);

	useEffect(() => {
		if (!current?.displayDurationSeconds) {
			return;
		}

		const timeout = window.setTimeout(() => {
			setAnnouncements((items) => items.slice(1));
		}, current.displayDurationSeconds * 1_000);
		return () => window.clearTimeout(timeout);
	}, [current]);

	if (!current) {
		return null;
	}

	const dismissCurrent = () => {
		dismissAnnouncements([current.id]);
		setAnnouncements((items) => items.slice(1));
	};

	const openAction = () => openAnnouncementAction(current, t, dismissCurrent);

	const showClose = current.controls?.close !== false;
	const showAction = current.action && current.controls?.action !== false;

	return (
		// A quiet band on the panel surface between hairlines: the title in foreground, the body
		// muted, the action as an accent link (RULES.md "Surfaces", "Text color").
		<div className="relative z-40 flex flex-shrink-0 items-center justify-center gap-3 border-y border-separator bg-surface px-12 py-2 text-foreground">
			<div className="flex min-w-0 cursor-text select-text items-center gap-2 text-xs leading-snug">
				<Megaphone className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
				<p className="min-w-0">
					<span className="font-semibold text-foreground">{current.title}</span>
					<span className="mx-1.5 text-muted" aria-hidden="true">
						—
					</span>
					<span className="text-muted">{current.body}</span>
				</p>
			</div>
			{showAction ? (
				<Button
					type="button"
					variant="link"
					size="sm"
					onClick={() => void openAction()}
					className="h-auto shrink-0 gap-1 px-1 py-0 text-xs font-medium text-accent no-underline hover:underline hover:underline-offset-2"
				>
					{current.action?.label}
					{current.action?.url ? (
						<ArrowSquareOut className="size-3.5" />
					) : (
						<ArrowRight className="size-3.5" />
					)}
				</Button>
			) : null}
			{showClose ? (
				<Button
					variant="ghost"
					size="icon-2xs"
					type="button"
					onClick={dismissCurrent}
					className="absolute end-4 text-muted hover:text-foreground"
					aria-label={t("announcements.dismiss", "Dismiss")}
				>
					<X className="size-3.5" />
				</Button>
			) : null}
		</div>
	);
}
