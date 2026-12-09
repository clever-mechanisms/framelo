import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import { useScopedT } from "@/contexts/I18nContext";
import type { ProjectLibraryEntry } from "../state/useProjectState";
import type { DashboardProps } from "./types";
import { useDashboardMetadata } from "./useDashboardMetadata";
import { type ProjectFolder, useProjectFolders } from "./useProjectFolders";
import { useRawLibrary } from "./useRawLibrary";

const DAY_MS = 86400000;

/** `paths` without any of `removed`. */
function without(paths: string[], removed: string[]): string[] {
	return paths.filter((path) => !removed.includes(path));
}

/**
 * A folder's paths after assigning `path` to folder `id`: toggled in that folder, and removed
 * from every folder when `id` is "none".
 */
function assignedFolderPaths(folder: ProjectFolder, path: string, id: string): string[] {
	if (folder.id === id) {
		return folder.paths.includes(path)
			? without(folder.paths, [path])
			: [...folder.paths, path];
	}
	return id === "none" ? without(folder.paths, [path]) : folder.paths;
}

/** The oldest update time the period filter keeps (0 keeps everything). */
function periodCutoff(period: string, now: number): number {
	if (period === "week") return now - 7 * DAY_MS;
	if (period === "month") return now - 30 * DAY_MS;
	return 0;
}

function compareEntries(a: ProjectLibraryEntry, b: ProjectLibraryEntry, sort: string): number {
	if (sort === "name") return a.name.localeCompare(b.name);
	if (sort === "created") return (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt);
	return b.updatedAt - a.updatedAt;
}

export function useDashboardModel({
	entries,
	onOpenChange,
	onOpenProject,
	onRenameProject,
	onDeleteProjects,
	open,
	preferencesRequest = 0,
}: DashboardProps) {
	const tCommon = useScopedT("common");
	const { metadata, update } = useDashboardMetadata();
	const [selecting, setSelecting] = useState(false);
	const [selected, setSelected] = useState<string[]>([]);
	const toggleSelected = (path: string) =>
		setSelected((prev) =>
			prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
		);
	const { folders, save } = useProjectFolders();
	const assignFolder = (path: string, id: string) =>
		save(folders.map((f) => ({ ...f, paths: assignedFolderPaths(f, path, id) })));
	const [query, setQuery] = useState("");
	const [period, setPeriod] = useState("all");
	const [sort, setSort] = useState("recent");
	const [section, setSection] = useState("projects");
	const [library, setLibrary] = useState("projects");
	const wasOpen = useRef(false);
	const handledPreferencesRequest = useRef(preferencesRequest);
	useEffect(() => {
		const opened = open && !wasOpen.current;
		wasOpen.current = open;
		if (!open) return;
		// A request made while closed is kept until the dashboard opens.
		const wantsPreferences = preferencesRequest !== handledPreferencesRequest.current;
		handledPreferencesRequest.current = preferencesRequest;
		if (!opened && !wantsPreferences) return;
		setSection(wantsPreferences ? "settings" : "projects");
		if (opened) setLibrary("projects");
		setQuery("");
		setSelecting(false);
		setSelected([]);
	}, [open, preferencesRequest]);
	useEffect(() => {
		if (!open) return;
		return window.electronAPI?.onMenuLoadProject?.(() => {
			setLibrary("projects");
			setSection("projects");
			setQuery("");
			setSelecting(false);
			setSelected([]);
		});
	}, [open]);
	const raw = useRawLibrary(open && library === "raw");
	const [rawPreview, setRawPreview] = useState<ProjectLibraryEntry | null>(null);
	const isRaw = library === "raw";
	const selectSection = (next: string) => {
		if (next === "projects" || next === "raw") setLibrary(next);
		setSection(next);
		setQuery("");
		setSelecting(false);
		setSelected([]);
	};
	const libraryEntries = isRaw ? raw.entries : entries;
	const [busy, setBusy] = useState(false);
	const visible = useMemo(() => {
		const cutoff = periodCutoff(period, Date.now());
		const folder = folders.find((f) => f.id === section);
		const search = query.trim().toLocaleLowerCase();
		return libraryEntries
			.filter(
				(entry) =>
					entry.updatedAt >= cutoff &&
					entry.name.toLocaleLowerCase().includes(search) &&
					(!folder || folder.paths.includes(entry.path)),
			)
			.sort((a, b) => compareEntries(a, b, sort));
	}, [libraryEntries, query, period, sort, folders, section]);
	const run = async (action: () => Promise<void>) => {
		if (busy) return;
		setBusy(true);
		try {
			await action();
		} catch (e) {
			toast.error(
				e instanceof Error
					? e.message
					: tCommon("dashboard.errors.actionFailed", "Could not complete action"),
			);
		} finally {
			setBusy(false);
		}
	};
	const deleteEntries = (paths: string[]) =>
		run(async () => {
			const deleted = await (isRaw ? raw.remove : onDeleteProjects)(paths);
			save(folders.map((folder) => ({ ...folder, paths: without(folder.paths, deleted) })));
			setSelected((current) => without(current, deleted));
			if (selected.every((path) => deleted.includes(path))) setSelecting(false);
		});

	const openEntry = (entry: ProjectLibraryEntry) => {
		if (entry.rawSource) setRawPreview(entry);
		else if (entry.isCurrent) onOpenChange(false);
		else
			void run(async () => {
				await onOpenProject(entry.path);
			});
	};
	const navClass = sidebarRowClass;

	return {
		isRaw,
		rawPreview,
		setRawPreview,
		rawLoading: raw.loading,
		rawError: raw.error,
		refreshRaw: raw.refresh,
		onRenameProject: isRaw ? raw.rename : onRenameProject,
		onDeleteProjects: isRaw ? raw.remove : onDeleteProjects,
		metadata,
		update,
		selecting,
		setSelecting,
		selected,
		setSelected,
		deleteEntries,
		toggleSelected,
		assignFolder,
		query,
		hasActiveFilters:
			Boolean(query.trim()) || period !== "all" || folders.some((f) => f.id === section),
		setQuery,
		period,
		setPeriod,
		sort,
		setSort,
		section,
		setSection: selectSection,
		busy,
		folders,
		save,
		visible,
		run,
		openEntry,
		navClass,
	};
}
export type DashboardModel = ReturnType<typeof useDashboardModel>;

/**
 * The one sidebar row recipe (RULES.md "Lists and rows"): Library, Unedited recordings,
 * Preferences, folder rows and the Preferences section list. 36px, 8px corners, muted when
 * idle, a neutral fill and foreground text when current. One weight in both states, so a
 * label never reflows when it becomes current.
 */
const SIDEBAR_ROW_CLASS =
	"h-9 min-h-9 w-full min-w-0 justify-start gap-2.5 rounded-lg px-2.5 text-sm font-medium";
export function sidebarRowClass(active: boolean) {
	return `${SIDEBAR_ROW_CLASS} ${
		active
			? "bg-default text-foreground hover:bg-default"
			: "text-muted hover:bg-default/60 hover:text-foreground"
	}`;
}
