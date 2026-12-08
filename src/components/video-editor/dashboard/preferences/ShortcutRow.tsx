import { Kbd } from "@heroui/react";

/** One shortcut row on the `PreferenceRow` rhythm (56px): a regular-weight label, its keys on the right. */
export const SHORTCUT_ROW_CLASS = "flex min-h-14 items-center justify-between gap-4 px-4 py-3";

/** A read-only list row: the label and its keys as quiet chips. */
export function ShortcutRow({ label, keys }: { label: string; keys: string | string[] }) {
	return (
		<div className={SHORTCUT_ROW_CLASS}>
			<span className="min-w-0 text-sm">{label}</span>
			<span className="flex shrink-0 items-center gap-1.5">
				{(Array.isArray(keys) ? keys : [keys]).map((key) => (
					<Kbd key={key} className="min-w-7 text-xs text-foreground">
						{key}
					</Kbd>
				))}
			</span>
		</div>
	);
}
