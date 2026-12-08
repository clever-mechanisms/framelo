import { type ReactNode, useId } from "react";
import { FolderOpen } from "./icons";
import { SettingsRow } from "./SettingsRow";

/** One Preferences section: its title, an optional intro line and its groups. */
export function PreferencePage({
	title,
	description,
	children,
}: {
	title: string;
	description?: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className="flex flex-col gap-6">
			<header className="flex flex-col gap-1">
				<h2 className="text-base font-semibold tracking-tight">{title}</h2>
				{description && <p className="text-xs leading-snug text-muted">{description}</p>}
			</header>
			{children}
		</div>
	);
}

/**
 * A titled card of rows separated by hairlines, the way system preference panes group things.
 * The card is one step above the page in both themes; title and footer line up with row text.
 */
export function PreferenceGroup({
	title,
	footer,
	children,
}: {
	title?: string;
	footer?: ReactNode;
	children: ReactNode;
}) {
	const headingId = useId();
	return (
		<section aria-labelledby={title ? headingId : undefined} className="flex flex-col gap-2">
			{title && (
				<h3 id={headingId} className="px-4 text-xs font-semibold text-muted">
					{title}
				</h3>
			)}
			<div className="preference-group divide-y divide-separator rounded-xl border border-separator bg-surface dark:bg-surface-secondary">
				{children}
			</div>
			{footer && <div className="px-4 text-xs leading-snug text-muted">{footer}</div>}
		</section>
	);
}

/** A labeled row inside a group. Same contract as `SettingsRow`, with group padding. */
export function PreferenceRow(props: Parameters<typeof SettingsRow>[0]) {
	return (
		<div className="flex min-h-14 flex-col justify-center px-4 py-3">
			<SettingsRow {...props} />
		</div>
	);
}

/**
 * Folder path with its actions, e.g. "Show in Finder" and "Change…".
 * The actions wrap under the path when the row is too narrow for both.
 */
export function PreferenceFolderRow({
	label,
	path,
	placeholder,
	children,
}: {
	label: string;
	path: string;
	placeholder: string;
	children: ReactNode;
}) {
	return (
		<div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3">
			<div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
				<FolderOpen className="size-4.5 shrink-0 text-muted" aria-hidden="true" />
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span className="text-sm font-medium">{label}</span>
					<span className="truncate text-xs text-muted" title={path || undefined}>
						{path || placeholder}
					</span>
				</div>
			</div>
			<div className="flex max-w-full flex-wrap items-center gap-2">{children}</div>
		</div>
	);
}
