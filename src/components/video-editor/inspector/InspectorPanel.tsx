import { Card } from "@heroui/react";
import { motion } from "motion/react";
import { type ReactNode, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Layout of every inspector tab and item panel: a fixed header, a scrolling body and an
 * optional footer (usually the item's Delete button). Once the body scrolls, a hairline under
 * the header marks the edge content slides under; the body's last 16px fade out instead of
 * cutting a control in half.
 */
export function InspectorPanel({
	header,
	children,
	footer,
	scrollBody = true,
	tab,
}: {
	header: ReactNode;
	children: ReactNode;
	footer?: ReactNode;
	/** Pass false when the body scrolls on its own (the annotation editor does). */
	scrollBody?: boolean;
	/** Marks the panel for styling and tests (`data-inspector-panel`). */
	tab: string;
}) {
	const [scrolled, setScrolled] = useState(false);
	return (
		<div className="flex min-h-0 flex-1 flex-col" data-inspector-panel={tab}>
			<div
				className={cn(
					"shrink-0 border-b transition-colors duration-150",
					scrolled ? "border-separator" : "border-transparent",
				)}
			>
				{header}
			</div>
			{scrollBody ? (
				<Card className="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden rounded-none bg-transparent p-0 shadow-none">
					{/* The scrollbar's 10px are always reserved; pr-2.5 plus that gutter matches pl-5. */}
					<div
						className="min-h-0 flex-1 overflow-y-auto pb-6 pl-5 pr-2.5 pt-1 [mask-image:linear-gradient(to_bottom,black_calc(100%-16px),transparent)]"
						style={{ scrollbarGutter: "stable" }}
						onScroll={(event) => {
							const next = event.currentTarget.scrollTop > 0;
							if (next !== scrolled) setScrolled(next);
						}}
					>
						<motion.div
							key={tab}
							initial={{ opacity: 0 }}
							animate={{ opacity: 1 }}
							transition={{ duration: 0.15, ease: "easeOut" }}
						>
							{children}
						</motion.div>
					</div>
				</Card>
			) : (
				children
			)}
			{footer ? (
				<div className="shrink-0 border-t border-separator px-5 py-3">{footer}</div>
			) : null}
		</div>
	);
}
