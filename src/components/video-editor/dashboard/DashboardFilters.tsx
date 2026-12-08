import { Dropdown } from "@heroui/react";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { CaretDown, Check } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import type { DashboardProps } from "./types";

import type { DashboardModel } from "./useDashboardModel";

export function DashboardFilters({
	isRaw,
	period,
	setPeriod,
	selecting,
	setSelecting,
	selected,
	setSelected,
	sort,
	setSort,
	visible,
	busy,
	deleteEntries,
	hideSelection = false,
}: Pick<
	DashboardModel & DashboardProps,
	| "isRaw"
	| "period"
	| "setPeriod"
	| "selecting"
	| "setSelecting"
	| "selected"
	| "setSelected"
	| "sort"
	| "setSort"
	| "visible"
	| "busy"
	| "deleteEntries"
> & { hideSelection?: boolean }) {
	const tCommon = useScopedT("common");
	const sortLabel = isRaw
		? tCommon("dashboard.unedited.sort", "Sort recordings")
		: tCommon("dashboard.projects.sort", "Sort projects");
	const lastEdited = tCommon("dashboard.sort.lastEdited", "Last edited");
	const lastCreated = tCommon("dashboard.sort.lastCreated", "Last created");
	const nameLabel = tCommon("dashboard.sort.name", "Name");
	const sortLabels: Record<string, string> = { created: lastCreated, name: nameLabel };
	const selectLabel = isRaw
		? tCommon("dashboard.unedited.selectToRemove", "Select recordings to remove")
		: tCommon("dashboard.projects.selectToDelete", "Select projects to delete");
	// Unedited recordings have no edit time: "recent" reads as "created" there.
	const currentSort = isRaw && sort === "recent" ? "created" : sort;
	// Selecting is only useful with something to select; keep it while selection is on.
	const showSelect = !hideSelection && (visible.length > 0 || selecting);
	const periods = [
		["all", tCommon("dashboard.filters.all", "All")],
		["week", tCommon("dashboard.filters.week", "Last 7 days")],
		["month", tCommon("dashboard.filters.month", "Last 30 days")],
	] as const;
	return (
		// One 28px row: the filters, or the selection controls in their place while selecting,
		// so the grid never moves. Long locales (fr, ru) wrap the end group at the 800px minimum.
		<div className="flex min-h-7 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-8 pb-5 pt-2 lg:px-10">
			{selecting ? (
				<SelectionControls
					isRaw={isRaw}
					selected={selected}
					setSelected={setSelected}
					setSelecting={setSelecting}
					visible={visible}
					busy={busy}
					deleteEntries={deleteEntries}
				/>
			) : (
				<>
					{/* The period filter is the shared segmented control: equal segments sized to the
					    longest label, the chosen one raised. 24px segments keep the track at the
					    row's 28px (xs) height. */}
					<ChoiceGroup
						variant="segmented"
						aria-label={tCommon("dashboard.filters.label", "Time filters")}
						value={period}
						onValueChange={setPeriod}
						className="inline-grid w-auto auto-cols-fr grid-flow-col"
					>
						{periods.map(([id, label]) => (
							<ChoiceItem
								key={id}
								value={id}
								className="h-6 min-h-6 whitespace-nowrap px-2.5"
							>
								{label}
							</ChoiceItem>
						))}
					</ChoiceGroup>
					<div className="ml-auto flex items-center gap-1">
						{showSelect && (
							<Button
								variant="ghost"
								size="xs"
								className="text-muted hover:text-foreground"
								aria-label={selectLabel}
								onClick={() => {
									setSelecting(true);
									setSelected([]);
								}}
							>
								{tCommon("dashboard.selection.select", "Select")}
							</Button>
						)}
						<Dropdown>
							<Button
								variant="ghost"
								size="xs"
								aria-label={sortLabel}
								className="text-muted hover:text-foreground aria-expanded:bg-default aria-expanded:text-foreground"
							>
								{sortLabels[currentSort] ?? lastEdited}
								<CaretDown className="size-3" />
							</Button>
							<Dropdown.Popover placement="bottom end">
								{/* Plain menu items (one action each) with a check on the current order. */}
								<Dropdown.Menu aria-label={sortLabel}>
									{(
										[
											...(isRaw ? [] : [["recent", lastEdited]]),
											["created", lastCreated],
											["name", nameLabel],
										] as const
									).map(([id, label]) => (
										<Dropdown.Item
											key={id}
											id={id}
											textValue={label}
											onAction={() => setSort(id)}
										>
											{label}
											{currentSort === id && (
												<Check
													aria-hidden="true"
													className="ms-auto size-4 shrink-0 text-accent"
												/>
											)}
										</Dropdown.Item>
									))}
								</Dropdown.Menu>
							</Dropdown.Popover>
						</Dropdown>
					</div>
				</>
			)}
		</div>
	);
}

/** The selection controls shown in the filters' place: count, select all, delete and cancel. */
function SelectionControls({
	isRaw,
	selected,
	setSelected,
	setSelecting,
	visible,
	busy,
	deleteEntries,
}: Pick<
	DashboardModel & DashboardProps,
	"isRaw" | "selected" | "setSelected" | "setSelecting" | "visible" | "busy" | "deleteEntries"
>) {
	const tCommon = useScopedT("common");
	const exitSelection = () => {
		setSelecting(false);
		setSelected([]);
	};
	return (
		<>
			<output className="whitespace-nowrap text-xs font-medium tabular-nums">
				{tCommon("dashboard.selection.count", "{{count}} selected", {
					count: selected.length,
				})}
			</output>
			<Button
				variant="ghost"
				size="xs"
				className="text-muted hover:text-foreground"
				onClick={() => setSelected(visible.map((e) => e.path))}
			>
				{tCommon("dashboard.selection.selectAll", "Select all")}
			</Button>
			<div className="ml-auto flex items-center gap-1.5">
				<Button
					variant="destructive-soft"
					size="xs"
					disabled={!selected.length || busy}
					onClick={() => void deleteEntries(selected)}
				>
					{isRaw
						? tCommon("dashboard.selection.remove", "Remove")
						: tCommon("actions.delete", "Delete")}
				</Button>
				<Button variant="ghost" size="xs" onClick={exitSelection}>
					{tCommon("actions.cancel", "Cancel")}
				</Button>
			</div>
		</>
	);
}
