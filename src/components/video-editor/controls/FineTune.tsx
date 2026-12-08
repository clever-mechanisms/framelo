import { Disclosure } from "@heroui/react";
import { type ReactNode, useState } from "react";

// Open disclosures stay open while the editor is running, across tab switches.
const openFineTunes = new Set<string>();

/**
 * The disclosure trigger recipe (RULES.md "Primitives"): 12/500 muted label with its chevron right
 * after it, the whole row clickable, foreground on hover. Shared by FineTune and "More styles".
 */
export const DISCLOSURE_TRIGGER_CLASS =
	"flex min-h-7 items-center gap-1 rounded-md text-left text-xs font-medium text-muted transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/**
 * The one place for rarely used controls of a group ("Fine-tune timing", "Padding per side").
 * Replaces the old global Advanced switch: each group discloses its own extras.
 */
export function FineTune({
	id,
	label,
	children,
	defaultOpen = false,
	className,
}: {
	/** Stable id; remembers whether the disclosure is open while the editor runs. */
	id: string;
	label: ReactNode;
	children: ReactNode;
	defaultOpen?: boolean;
	className?: string;
}) {
	const [open, setOpen] = useState(() => openFineTunes.has(id) || defaultOpen);
	return (
		<Disclosure
			isExpanded={open}
			onExpandedChange={(expanded) => {
				setOpen(expanded);
				if (expanded) openFineTunes.add(id);
				else openFineTunes.delete(id);
			}}
			className={className}
			data-fine-tune={id}
		>
			<Disclosure.Heading>
				<Disclosure.Trigger className={`w-full ${DISCLOSURE_TRIGGER_CLASS}`}>
					{label}
					<Disclosure.Indicator className="ms-0 size-3.5" />
				</Disclosure.Trigger>
			</Disclosure.Heading>
			{/* The content clips while it animates. It reaches 8px past the column on both
			    sides (padded back in), so focus rings and row hover fills that bleed into the
			    gutter are not cut flat at the column edge. */}
			<Disclosure.Content className="-mx-2 px-2">
				{/* Flush with the rows above; rows inside keep the group's 16px rhythm. */}
				<Disclosure.Body className="flex flex-col gap-4 pb-1 pt-4">
					{children}
				</Disclosure.Body>
			</Disclosure.Content>
		</Disclosure>
	);
}
