import { Label } from "@heroui/react";
import type { ReactNode } from "react";

/** A group title of the export sheet (RULES.md "Type"), with an optional readout on its right. */
export function ExportFieldLabel({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
	return (
		<div className="flex items-baseline justify-between gap-3">
			<Label className="text-sm font-semibold text-foreground">{children}</Label>
			{aside ? (
				<span className="whitespace-nowrap text-xs tabular-nums text-muted">{aside}</span>
			) : null}
		</div>
	);
}
