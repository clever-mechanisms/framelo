import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	FilmStrip,
	FolderSimple,
	MagnifyingGlass,
	VideoCamera,
	WarningCircleIcon,
} from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { DashboardSettings } from "./DashboardSettings";
import { EmptyState } from "./EmptyState";
import { LIBRARY_GRID_CLASS, LibrarySkeleton } from "./LibrarySkeleton";
import { ProjectCard } from "./ProjectCard";
import { RawPreview } from "./RawRecordings";
import { RecordNewButton } from "./RecordNewButton";
import type { DashboardProps } from "./types";

import type { DashboardModel } from "./useDashboardModel";

export function DashboardGrid({
	loading,
	isRaw,
	rawPreview,
	setRawPreview,
	rawLoading,
	rawError,
	refreshRaw,
	error,
	section,
	visible,
	busy,
	selecting,
	toggleSelected,
	onRenameProject,
	folders,
	save,
	assignFolder,
	selected,
	openEntry,
	query,
	period,
	hasActiveFilters,
	setQuery,
	run,
	deleteEntries,
}: Pick<
	DashboardProps & DashboardModel,
	| "loading"
	| "isRaw"
	| "rawPreview"
	| "setRawPreview"
	| "rawLoading"
	| "rawError"
	| "refreshRaw"
	| "error"
	| "section"
	| "visible"
	| "busy"
	| "selecting"
	| "toggleSelected"
	| "onRenameProject"
	| "folders"
	| "save"
	| "assignFolder"
	| "selected"
	| "openEntry"
	| "query"
	| "period"
	| "hasActiveFilters"
	| "setQuery"
	| "deleteEntries"
	| "run"
>) {
	const tCommon = useScopedT("common");
	const tEditor = useScopedT("editor");
	const [scrolled, setScrolled] = useState(false);
	const settings = section === "settings";
	const folderView = folders.some((folder) => folder.id === section);
	const searching = Boolean(query.trim());
	const empty = (() => {
		if (isRaw && rawError)
			return {
				icon: <WarningCircleIcon />,
				title: tCommon("dashboard.unedited.loadFailed", "Couldn't load recordings"),
				description: rawError,
				action: (
					<Button variant="secondary" size="sm" onClick={() => void refreshRaw()}>
						{tCommon("dashboard.retry", "Retry")}
					</Button>
				),
			};
		if (folderView && !searching && period === "all")
			return {
				icon: <FolderSimple />,
				title: tCommon("dashboard.folders.emptyTitle", "This folder is empty"),
				description: tCommon(
					"dashboard.folders.emptyHint",
					"Anything you add to this folder appears here.",
				),
			};
		if (hasActiveFilters)
			return {
				icon: <MagnifyingGlass />,
				title: isRaw
					? tCommon("dashboard.unedited.noMatches", "No matching recordings")
					: tCommon("dashboard.projects.noMatches", "No matching projects"),
				description: tEditor("library.noMatchesHint", "Try another search."),
				action: searching ? (
					<Button variant="secondary" size="sm" onClick={() => setQuery("")}>
						{tCommon("dashboard.clearSearch", "Clear search")}
					</Button>
				) : undefined,
			};
		return {
			icon: isRaw ? <FilmStrip /> : <VideoCamera />,
			title: isRaw
				? tCommon("dashboard.unedited.empty", "No unedited recordings yet")
				: tCommon("dashboard.projects.empty", "It's looking empty in here..."),
			description: tEditor("library.emptyHint", "Record a video to get started."),
			action: isRaw ? undefined : <RecordNewButton busy={busy} run={run} first />,
		};
	})();
	let content: ReactNode;
	if (settings) content = <DashboardSettings />;
	else if (isRaw ? rawLoading : loading) content = <LibrarySkeleton />;
	else if (visible.length)
		content = (
			<ul
				aria-label={
					isRaw
						? tCommon("dashboard.unedited.list", "Unedited recordings")
						: tCommon("dashboard.projects.list", "Your projects")
				}
				className={LIBRARY_GRID_CLASS}
			>
				{visible.map((entry) => (
					<ProjectCard
						key={entry.path}
						onDelete={() => void deleteEntries([entry.path])}
						{...{
							entry,
							busy,
							selecting,
							selected,
							toggleSelected,
							openEntry,
							run,
							onRenameProject,
							folders,
							save,
							assignFolder,
						}}
					/>
				))}
			</ul>
		);
	else content = <EmptyState {...empty} />;
	return (
		<main
			onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 0)}
			// A hairline under the toolbar once content scrolls beneath it; 6px of top padding keeps
			// the first row's focus and selection rings inside the scroller.
			className={cn(
				"min-h-0 flex-1 overflow-y-auto border-t pb-10 pl-8 pr-5.5 pt-1.5 transition-colors duration-150 [scrollbar-gutter:stable] lg:pl-10 lg:pr-7.5",
				scrolled && !settings ? "border-separator" : "border-transparent",
				// Preferences has no toolbar above it: rows fade out under the card's top edge instead.
				scrolled &&
					settings &&
					"[mask-image:linear-gradient(to_bottom,transparent,black_1.5rem)]",
			)}
		>
			{error && (
				<p role="alert" className="mb-4 text-sm text-danger">
					{error}
				</p>
			)}
			{content}
			<RawPreview entry={rawPreview} onClose={() => setRawPreview(null)} />
		</main>
	);
}
