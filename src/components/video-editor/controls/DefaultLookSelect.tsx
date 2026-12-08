import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { FIELD_32_CLASS } from "./primitives";

/** Select value for "no default look": new recordings keep the last-used settings. */
const LAST_USED_VALUE = "__last-used__";

/** Picks the saved look new recordings open with, or "Last used settings". */
export function DefaultLookSelect({
	looks,
	value,
	onChange,
	ariaLabel,
	className,
}: {
	looks: ReadonlyArray<{ id: string; name: string }>;
	value: string | null;
	onChange: (lookId: string | null) => void;
	ariaLabel: string;
	className?: string;
}) {
	const tSettings = useScopedT("settings");
	const selected = value && looks.some((look) => look.id === value) ? value : LAST_USED_VALUE;
	return (
		<Select
			aria-label={ariaLabel}
			value={selected}
			onValueChange={(next) => {
				if (next) onChange(next === LAST_USED_VALUE ? null : next);
			}}
			className={cn("w-full", className)}
		>
			{/* 32px like every field in a panel or a Preferences row (RULES.md "Controls"). */}
			<SelectTrigger className={cn("w-full", FIELD_32_CLASS)}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				<SelectItem value={LAST_USED_VALUE}>
					{tSettings("looks.newRecordingsLastUsed", "Last used settings")}
				</SelectItem>
				{looks.map((look) => (
					<SelectItem key={look.id} value={look.id}>
						{look.name}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
