import { FilmStrip } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";

/** What the timeline shows before a video is loaded. */
export function TimelineEmptyState() {
	const t = useScopedT("timeline");
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
			<div className="mb-1 flex size-12 items-center justify-center rounded-2xl bg-default/50">
				<FilmStrip aria-hidden="true" className="size-6 text-muted" />
			</div>
			<p className="text-sm font-medium text-foreground">
				{t("empty.title", "No video loaded")}
			</p>
			<p className="max-w-xs text-xs text-muted">
				{t("empty.description", "Drag and drop a video to start editing")}
			</p>
		</div>
	);
}
