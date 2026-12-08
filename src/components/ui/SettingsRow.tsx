import { Description, Label } from "@heroui/react";
import type { ReactNode } from "react";

/**
 * One spacing and typography contract for roomy settings rows (Preferences): a 13/500 label,
 * a 12px muted hint, the control on the right. Dense inspector rows use `FieldRow`/`ToggleRow`.
 * Side by side when there is room; when the label would get narrower than 10rem
 * (narrow windows, long locales) the control wraps under it instead.
 */
export function SettingsRow({
	title,
	description,
	children,
	stacked = false,
}: {
	title: ReactNode;
	description?: ReactNode;
	children: ReactNode;
	stacked?: boolean;
}) {
	return (
		<section
			className={
				stacked
					? "flex flex-col gap-3"
					: "flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5"
			}
		>
			<div className={`flex min-w-0 flex-col gap-1 ${stacked ? "" : "flex-1 basis-40"}`}>
				<Label className="text-sm font-medium">{title}</Label>
				{description && (
					<Description className="text-xs leading-snug text-muted">
						{description}
					</Description>
				)}
			</div>
			<div className={stacked ? "w-full" : "shrink-0"}>{children}</div>
		</section>
	);
}
