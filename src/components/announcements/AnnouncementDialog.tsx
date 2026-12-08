import { type Dispatch, type SetStateAction, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowSquareOut, Megaphone } from "@/components/ui/icons";
import { useI18n } from "@/contexts/I18nContext";
import type { Announcement, AnnouncementAudience, AnnouncementControls } from "@/lib/announcements";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { openAnnouncementAction } from "./openAnnouncementAction";
import { useAnnouncementCarousel } from "./useAnnouncementCarousel";

/** Ghost buttons drawn over cover media stay white. */
const COVER_GHOST_BUTTON_CLASS = "text-white hover:text-white hover:bg-white/15";

/** Every control an announcement can hide, shown unless it sets it to false. */
function resolveControls(
	controls: AnnouncementControls | undefined,
): Required<AnnouncementControls> {
	return {
		close: controls?.close !== false,
		dismiss: controls?.dismiss !== false,
		action: controls?.action !== false,
		navigation: controls?.navigation !== false,
		indicators: controls?.indicators !== false,
	};
}

function indicatorClassName(active: boolean, usesCoverMedia: boolean): string {
	if (active) {
		return `w-6 ${usesCoverMedia ? "bg-white" : "bg-primary"}`;
	}
	return `w-1.5 ${usesCoverMedia ? "bg-white/40" : "bg-foreground/25"}`;
}

function AnnouncementMediaBanner({
	announcement,
	cover = false,
}: {
	announcement: Announcement;
	cover?: boolean;
}) {
	const [failed, setFailed] = useState(false);
	const media = announcement.media;

	if (!media || failed) {
		return (
			<div className="flex h-32 items-center justify-center bg-gradient-to-br from-primary/25 via-primary/10 to-transparent">
				<Megaphone className="size-12 text-primary/70" weight="duotone" />
			</div>
		);
	}

	if (media.type === "video") {
		return (
			<video
				key={media.url}
				className={cn(
					"w-full bg-black",
					cover ? "h-full object-cover" : "max-h-72 object-contain",
				)}
				controls
				playsInline
				preload="metadata"
				poster={media.posterUrl}
				onError={() => setFailed(true)}
			>
				<source src={media.url} />
			</video>
		);
	}

	return (
		<img
			src={media.url}
			alt={media.alt || ""}
			className={cn("w-full bg-black/20 object-cover", cover ? "h-full" : "max-h-72")}
			onError={() => setFailed(true)}
		/>
	);
}

/** The announcement's media: full-bleed under the text with a scrim in cover mode, else a banner. */
function AnnouncementMedia({
	announcement,
	cover,
}: {
	announcement: Announcement;
	cover: boolean;
}) {
	if (!cover) {
		return <AnnouncementMediaBanner key={announcement.id} announcement={announcement} />;
	}
	return (
		<>
			<div className="absolute inset-0 z-0">
				<AnnouncementMediaBanner key={announcement.id} announcement={announcement} cover />
			</div>
			<div
				className="pointer-events-none absolute inset-0 z-[1] bg-black/15"
				aria-hidden="true"
			/>
		</>
	);
}

export function AnnouncementDialog({ audience }: { audience: AnnouncementAudience }) {
	const { t } = useI18n();
	const {
		announcements,
		current,
		currentIndex,
		setCurrentIndex,
		open,
		setOpen,
		popupAspectRatio,
		dismissCurrent,
	} = useAnnouncementCarousel(audience);

	if (!current) {
		return null;
	}

	const usesCoverMedia = current.mediaMode === "cover" && Boolean(current.media);
	const controls = resolveControls(current.controls);

	const openAction = () => openAnnouncementAction(current, t, dismissCurrent);

	return (
		<Dialog
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) {
					if (controls.dismiss) {
						dismissCurrent();
					} else {
						setOpen(false);
					}
				}
			}}
		>
			<DialogContent
				className={cn(
					"flex max-h-[90vh] max-w-xl flex-col gap-0 overflow-hidden bg-editor-dialog p-0 text-foreground",
					!controls.close && "[&>button]:hidden",
					usesCoverMedia &&
						"isolate min-h-80 text-white [&>button]:bg-black/35 [&>button]:text-white [&>button:hover]:bg-black/55",
				)}
				style={
					popupAspectRatio
						? { aspectRatio: popupAspectRatio.replace(":", " / ") }
						: undefined
				}
			>
				<AnnouncementMedia announcement={current} cover={usesCoverMedia} />
				<div
					className={cn(
						"flex flex-col gap-5 overflow-y-auto p-6",
						usesCoverMedia &&
							"relative z-10 mt-auto w-full bg-gradient-to-t from-black/90 via-black/65 to-transparent pt-20",
					)}
				>
					<DialogHeader>
						<DialogTitle className="cursor-text select-text text-xl">
							{current.title}
						</DialogTitle>
						<DialogDescription
							className={cn(
								"cursor-text select-text whitespace-pre-line pt-1",
								usesCoverMedia && "text-white/80",
							)}
						>
							{current.body}
						</DialogDescription>
					</DialogHeader>

					{announcements.length > 1 && (controls.navigation || controls.indicators) && (
						<AnnouncementCarouselNav
							announcements={announcements}
							currentIndex={currentIndex}
							setCurrentIndex={setCurrentIndex}
							controls={controls}
							usesCoverMedia={usesCoverMedia}
						/>
					)}

					<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
						{controls.dismiss && (
							<Button
								type="button"
								variant="ghost"
								className={usesCoverMedia ? COVER_GHOST_BUTTON_CLASS : undefined}
								onClick={dismissCurrent}
							>
								{t("announcements.dismiss", "Dismiss")}
							</Button>
						)}
						{current.action && controls.action && (
							<Button type="button" onClick={() => void openAction()}>
								{current.action.label}
								{current.action.url ? <ArrowSquareOut /> : <ArrowRight />}
							</Button>
						)}
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}

/** Previous/next arrows and the dot indicators of a multi-announcement popup. */
function AnnouncementCarouselNav({
	announcements,
	currentIndex,
	setCurrentIndex,
	controls,
	usesCoverMedia,
}: {
	announcements: Announcement[];
	currentIndex: number;
	setCurrentIndex: Dispatch<SetStateAction<number>>;
	controls: Required<AnnouncementControls>;
	usesCoverMedia: boolean;
}) {
	const { t } = useI18n();
	const arrowClassName = usesCoverMedia ? COVER_GHOST_BUTTON_CLASS : undefined;
	return (
		<div
			className={cn(
				"flex items-center",
				controls.navigation ? "justify-between" : "justify-center",
			)}
			aria-label={t("announcements.carousel", "Announcements")}
		>
			{controls.navigation && (
				<Button
					type="button"
					variant="ghost"
					size="icon"
					className={arrowClassName}
					onClick={() =>
						setCurrentIndex(
							(index) => (index - 1 + announcements.length) % announcements.length,
						)
					}
					aria-label={t("announcements.previous", "Previous announcement")}
				>
					<ArrowLeft />
				</Button>
			)}
			{controls.indicators && (
				<div className="flex gap-1.5">
					{announcements.map((announcement, index) => (
						<Button
							type="button"
							key={announcement.id}
							variant="ghost"
							className={`h-1.5 min-w-0 p-0 rounded-full ${indicatorClassName(
								index === currentIndex,
								usesCoverMedia,
							)} `}
							onClick={() => setCurrentIndex(index)}
							aria-label={`${t("announcements.show", "Show announcement")} ${index + 1}`}
						/>
					))}
				</div>
			)}
			{controls.navigation && (
				<Button
					type="button"
					variant="ghost"
					size="icon"
					className={arrowClassName}
					onClick={() => setCurrentIndex((index) => (index + 1) % announcements.length)}
					aria-label={t("announcements.next", "Next announcement")}
				>
					<ArrowRight />
				</Button>
			)}
		</div>
	);
}
