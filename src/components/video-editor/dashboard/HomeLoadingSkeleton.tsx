import { Card, Skeleton } from "@heroui/react";
import { HOME_SKELETON_CLASS, LibrarySkeleton } from "./LibrarySkeleton";

/** A sidebar row: 36px with the icon and label where the real row puts them. */
function SidebarRow({ width }: { width: string }) {
	return (
		<div className="flex h-9 items-center gap-2.5 px-2.5">
			<Skeleton className="size-4.5 shrink-0 rounded-md bg-default" />
			<Skeleton className={`h-2.5 rounded-full bg-default ${width}`} />
		</div>
	);
}

/**
 * Home while startup loads. Mirrors the real geometry (sidebar rows, the 64px toolbar, the 28px
 * filter row and the card grid) so nothing moves when the dashboard takes over; the boot screen in
 * index.html draws the same layout before any script runs.
 */
export function HomeLoadingSkeleton() {
	return (
		<output
			aria-label="Loading home"
			aria-busy="true"
			className="dashboard-shell flex h-screen overflow-hidden bg-background text-foreground"
		>
			<span className="sr-only">Loading home…</span>
			<div aria-hidden="true" className="flex w-48 shrink-0 flex-col px-4 pb-5 pt-12 lg:w-56">
				<div className="mb-4 flex h-10 items-center gap-2.5 px-2">
					<Skeleton className="size-7 rounded-lg bg-default" />
					<Skeleton className="h-3 w-16 rounded-full bg-default" />
				</div>
				<Skeleton className="mb-4 h-10 w-full rounded-full bg-default" />
				<div className="flex flex-col gap-0.5">
					<SidebarRow width="w-18" />
					<SidebarRow width="w-24" />
				</div>
				<div className="mb-1 mt-6 flex h-6 items-center pl-2.5">
					<Skeleton className="h-2 w-12 rounded-full bg-default" />
				</div>
				<div className="flex flex-col gap-0.5">
					<SidebarRow width="w-18" />
					<SidebarRow width="w-18" />
				</div>
				<div className="mt-auto pt-6">
					<SidebarRow width="w-18" />
				</div>
			</div>
			<Card
				aria-hidden="true"
				className="my-3 mr-3 min-w-0 flex-1 gap-0 overflow-hidden rounded-2xl bg-background p-0 shadow-surface"
			>
				<div className="flex h-16 shrink-0 items-center gap-3 px-8 pt-4 lg:px-10">
					<Skeleton
						className={`h-9 min-w-0 flex-1 rounded-full ${HOME_SKELETON_CLASS}`}
					/>
					<Skeleton className={`h-9 w-24 rounded-full ${HOME_SKELETON_CLASS}`} />
				</div>
				<div className="shrink-0 px-8 pb-5 pt-2 lg:px-10">
					<div className="flex h-7 items-center gap-3">
						<Skeleton className={`h-7 w-52 rounded-lg ${HOME_SKELETON_CLASS}`} />
						<Skeleton
							className={`ml-auto h-7 w-24 rounded-full ${HOME_SKELETON_CLASS}`}
						/>
					</div>
				</div>
				<div className="overflow-hidden border-t border-transparent px-8 pb-10 pt-1.5 lg:px-10">
					<LibrarySkeleton />
				</div>
			</Card>
		</output>
	);
}
