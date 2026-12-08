import { type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { MagnifyingGlass, UploadSimple } from "@/components/ui/icons";

import { Input } from "@/components/ui/input";
import { useScopedT } from "@/contexts/I18nContext";

import type { DashboardProps } from "./types";

import type { DashboardModel } from "./useDashboardModel";

export function DashboardToolbar({
	onImportFile,
	isRaw,
	query,
	setQuery,
	run,
	busy,
}: Pick<
	DashboardProps & DashboardModel,
	"onImportFile" | "query" | "setQuery" | "run" | "busy" | "isRaw"
>) {
	const tCommon = useScopedT("common");
	return (
		<header
			className="flex h-16 shrink-0 items-center gap-3 px-8 pt-4 lg:px-10"
			style={{ WebkitAppRegion: "drag" } as CSSProperties}
		>
			<div
				className="relative min-w-0 flex-1"
				style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
			>
				<MagnifyingGlass className="pointer-events-none absolute left-3.5 top-1/2 z-10 size-4 -translate-y-1/2 text-muted" />
				<Input
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					aria-label={
						isRaw
							? tCommon("dashboard.unedited.search", "Search unedited recordings")
							: tCommon("dashboard.projects.search", "Search projects")
					}
					placeholder={
						isRaw
							? tCommon(
									"dashboard.unedited.searchPlaceholder",
									"Search unedited recordings…",
								)
							: tCommon("dashboard.projects.searchPlaceholder", "Search projects…")
					}
					// One toolbar height (36px) and one shape: the search pill matches Import.
					className="h-9 w-full rounded-full pl-10"
				/>
			</div>
			<div style={{ WebkitAppRegion: "no-drag" } as CSSProperties}>
				<Button
					variant="secondary"
					disabled={busy}
					onClick={() => void run(onImportFile)}
					className="shrink-0"
				>
					<UploadSimple className="size-4" />
					{tCommon("dashboard.import", "Import")}
				</Button>
			</div>
		</header>
	);
}
