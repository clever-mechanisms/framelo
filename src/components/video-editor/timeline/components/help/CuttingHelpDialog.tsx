import { Kbd } from "@heroui/react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { ArrowRight, Scissors } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import glass from "../../ItemGlass.module.css";

const PARTS = [
	{ id: "first", width: "34%", removed: false },
	{ id: "removed", width: "22%", removed: true },
	{ id: "last", width: "44%", removed: false },
];

/** Explains how the video track is cut: split, remove, trim the ends, change speed. */
export function CuttingHelpDialog({
	open,
	onOpenChange,
	splitShortcut,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	splitShortcut: string;
}) {
	const t = useScopedT("timeline");
	const steps = [
		{
			id: "split",
			title: t("cuttingHelp.splitTitle", "Split"),
			body: t(
				"cuttingHelp.splitBody",
				"Move the playhead to where a cut should start or end, then press {{key}} or click Split at playhead.",
				{ key: splitShortcut },
			),
		},
		{
			id: "remove",
			title: t("cuttingHelp.removeTitle", "Remove a part"),
			body: t(
				"cuttingHelp.removeBody",
				"Click the part you don't want and press Delete. Everything after it moves up to close the gap.",
			),
		},
		{
			id: "trim",
			title: t("cuttingHelp.trimTitle", "Shorten the ends"),
			body: t(
				"cuttingHelp.trimBody",
				"Drag the left or right edge of a part to start it later or end it sooner.",
			),
		},
		{
			id: "speed",
			title: t("cuttingHelp.speedTitle", "Change speed"),
			body: t(
				"cuttingHelp.speedBody",
				"Select a part to speed it up, slow it down or mute it in the panel on the left.",
			),
		},
	];

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-w-xl gap-5">
				<DialogHeader className="gap-1 pe-8">
					<DialogTitle className="flex items-center gap-2">
						<Scissors className="size-4 text-muted" />
						{t("cuttingHelp.title", "How cutting works")}
					</DialogTitle>
					<DialogDescription>
						{t(
							"cuttingHelp.description",
							"Cut out the parts of the recording you don't want. Your original file is never changed.",
						)}
					</DialogDescription>
				</DialogHeader>
				{/* A small timeline: the same clip blocks as the video track, on the timeline's background. */}
				<figure
					aria-hidden="true"
					className="pointer-events-none flex flex-col gap-2 rounded-xl bg-background p-4"
				>
					<div className="flex h-8 gap-1">
						{PARTS.map((part) =>
							part.removed ? (
								<div
									key={part.id}
									className="flex items-center justify-center rounded-lg border border-dashed border-danger bg-danger/10 text-2xs font-medium text-danger"
									style={{ width: part.width }}
								>
									{t("cuttingHelp.removed", "Removed")}
								</div>
							) : (
								<div
									key={part.id}
									className={cn(glass.block, glass.clip)}
									style={{ width: part.width }}
								/>
							),
						)}
					</div>
					<div className="flex items-center gap-1.5 text-2xs text-muted">
						<ArrowRight className="size-3.5" />
						{t("cuttingHelp.result", "Exported video")}
					</div>
					<div className="flex h-8 gap-1">
						<div className={cn(glass.block, glass.clip, "w-[34%]")} />
						<div className={cn(glass.block, glass.clip, "w-[44%]")} />
					</div>
				</figure>
				<ol className="grid grid-cols-1 gap-2 sm:grid-cols-2">
					{steps.map((step, index) => (
						<li
							key={step.id}
							className="flex flex-col gap-1.5 rounded-xl border border-separator p-3"
						>
							{/* Fixed height, so the Kbd in step 1 doesn't push its title off the others' baseline. */}
							<span className="flex h-5 items-center gap-2 text-sm font-semibold text-foreground">
								<span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-default text-2xs font-medium tabular-nums text-foreground">
									{index + 1}
								</span>
								{step.title}
								{step.id === "split" ? (
									<Kbd className="ms-auto">{splitShortcut}</Kbd>
								) : null}
							</span>
							<p className="text-xs leading-snug text-muted">{step.body}</p>
						</li>
					))}
				</ol>
			</DialogContent>
		</Dialog>
	);
}
