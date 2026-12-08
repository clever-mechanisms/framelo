import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * One empty-state block (RULES.md "Empty and loading states"): a 48px icon tile, a 13/500 title,
 * an optional 12px muted description and an optional small action. By default it fills its
 * scroller and sits at about a third of the height; `className` adjusts the placement only.
 * Its parts never shrink: in a short area the block keeps its shape and the scroller scrolls.
 */
export function EmptyState({
	icon,
	title,
	description,
	action,
	className,
	role,
}: {
	icon: ReactNode;
	title: string;
	description?: string;
	action?: ReactNode;
	className?: string;
	role?: "alert" | "status";
}) {
	return (
		<div
			role={role}
			className={cn(
				"flex min-h-full flex-col items-center justify-center gap-2 pb-[22vh] text-center [&>*]:shrink-0",
				className,
			)}
		>
			<span className="mb-1 flex size-12 items-center justify-center rounded-2xl bg-default/50 text-muted [&_svg]:size-6">
				{icon}
			</span>
			<p className="max-w-xs text-sm font-medium">{title}</p>
			{description && (
				// Two lines at most (a load error can be long); the full text stays in `title`.
				<p
					title={description}
					className="line-clamp-2 max-w-xs text-xs leading-snug break-words text-muted"
				>
					{description}
				</p>
			)}
			{action && <div className="mt-2">{action}</div>}
		</div>
	);
}
