import { Skeleton } from "@heroui/react";

/** The Library grid; the loading skeleton uses the same tracks and gaps. */
export const LIBRARY_GRID_CLASS =
	"grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-x-6 gap-y-8 lg:gap-x-8";

/** Skeleton fill for Home: visible on the light card and the dark one alike. */
export const HOME_SKELETON_CLASS = "bg-default dark:bg-default/60";

/** Cards while the library loads: the real tile, title line and meta line, nothing more. */
export function LibrarySkeleton() {
	return (
		<div aria-label="Loading projects" aria-busy="true" className={LIBRARY_GRID_CLASS}>
			{[0, 1, 2].map((key) => (
				<div key={key} className="flex flex-col">
					<Skeleton className={`aspect-[4/3] w-full rounded-lg ${HOME_SKELETON_CLASS}`} />
					{/* Caption: pt-2.5, a 20px title line and a 24px meta line, like ProjectCard. */}
					<div className="flex flex-col gap-0.5 pt-2.5">
						<div className="flex h-5 items-center">
							<Skeleton className={`h-3 w-2/3 rounded-full ${HOME_SKELETON_CLASS}`} />
						</div>
						<div className="flex h-6 items-center">
							<Skeleton
								className={`h-2.5 w-1/4 rounded-full ${HOME_SKELETON_CLASS}`}
							/>
						</div>
					</div>
				</div>
			))}
		</div>
	);
}
