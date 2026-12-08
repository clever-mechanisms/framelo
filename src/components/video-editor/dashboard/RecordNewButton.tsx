import { Button } from "@/components/ui/button";
import { Plus } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";

export function RecordNewButton({
	busy,
	run,
	className,
	first = false,
}: {
	busy: boolean;
	run: (action: () => Promise<void>) => Promise<void>;
	className?: string;
	first?: boolean;
}) {
	const tCommon = useScopedT("common");
	const record = () => void run(() => window.electronAPI.showRecordingHud());
	// The empty library's action is a small secondary button (RULES.md "Empty states"): the
	// sidebar's Record new stays the view's one primary.
	if (first)
		return (
			<Button
				variant="secondary"
				size="sm"
				disabled={busy}
				onClick={record}
				className={cn("gap-2", className)}
			>
				<Plus className="size-4 shrink-0" />
				{tCommon("dashboard.nav.recordFirst", "Record your first video")}
			</Button>
		);
	return (
		<Button
			variant="default"
			disabled={busy}
			onClick={record}
			// Long labels (e.g. French in the 192px sidebar) wrap onto a second line
			// instead of running out of the button.
			className={cn(
				"h-auto min-h-10 shrink-0 gap-2 whitespace-normal py-2 text-sm leading-tight",
				className,
			)}
		>
			<Plus className="size-4 shrink-0" />
			<span className="min-w-0 text-balance">
				{tCommon("dashboard.nav.recordNew", "Record new")}
			</span>
		</Button>
	);
}
