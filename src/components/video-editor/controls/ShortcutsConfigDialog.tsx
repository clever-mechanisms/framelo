import { Description, Kbd, Modal } from "@heroui/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { ArrowCounterClockwise as RotateCcw, WarningCircleIcon } from "@/components/ui/icons";
import { toast } from "@/components/ui/toast";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import {
	DEFAULT_SHORTCUTS,
	FIXED_SHORTCUTS,
	type FixedShortcut,
	findConflict,
	formatBinding,
	formatFixedShortcut,
	getDefaultKeyName,
	SHORTCUT_ACTIONS,
	SHORTCUT_LABELS,
	type ShortcutAction,
	type ShortcutBinding,
	type ShortcutConflict,
	type ShortcutsConfig,
	WORD_KEYS,
} from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useScopedT } from "../../../contexts/I18nContext";
import { HINT_CLASS } from "./primitives";

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);

/** Section caption above a list (RULES.md "Type"). */
const SECTION_CAPTION_CLASS = "mb-1 text-xs font-semibold text-muted";
/** One row height for configurable and fixed shortcuts. */
const SHORTCUT_ROW_CLASS = "flex min-h-11 items-center justify-between gap-4 py-2";
/** One key chip for both lists: the quiet Kbd, 24px, wide enough to line the column up. */
const KEY_CHIP_CLASS = "h-6 min-w-16 justify-center px-2 text-xs";

/**
 * A key chip's text. The keys and the capture prompt are both laid out, invisibly, in the same
 * grid cell as the text shown (as generated content, so they stay out of the text and the
 * accessible name). Every chip is as wide as the prompt: the column lines up across both lists
 * and a chip does not grow when capture starts.
 */
function KeyChipText({
	keys,
	prompt,
	isCapturing = false,
}: {
	keys: string;
	prompt: string;
	isCapturing?: boolean;
}) {
	return (
		<span
			data-keys={keys}
			data-prompt={prompt}
			className={cn(
				"grid justify-items-center",
				"before:invisible before:col-start-1 before:row-start-1 before:content-[attr(data-keys)_/_'']",
				// Kbd tightens word spacing for key combos; the prompt is a phrase.
				"after:invisible after:col-start-1 after:row-start-1 after:content-[attr(data-prompt)_/_''] after:[word-spacing:normal]",
			)}
		>
			<span className={cn("col-start-1 row-start-1", isCapturing && "[word-spacing:normal]")}>
				{isCapturing ? prompt : keys}
			</span>
		</span>
	);
}

/**
 * Whether a scroller has content above or below what it shows, kept current on scroll and when
 * it or its content resizes. Drives the dialog's edge hairlines and bottom fade.
 */
function useScrollEdges() {
	const [edges, setEdges] = useState({ above: false, below: false });
	const update = useCallback((element: HTMLElement) => {
		const above = element.scrollTop > 0;
		const below = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
		setEdges((previous) =>
			previous.above === above && previous.below === below ? previous : { above, below },
		);
	}, []);
	const ref = useCallback(
		(element: HTMLDivElement | null) => {
			if (!element) return;
			const observer = new ResizeObserver(() => update(element));
			observer.observe(element);
			for (const child of element.children) observer.observe(child);
			return () => observer.disconnect();
		},
		[update],
	);
	const onScroll = useCallback(
		(event: React.UIEvent<HTMLDivElement>) => update(event.currentTarget),
		[update],
	);
	return { edges, ref, onScroll };
}

/** Translated name of a configurable shortcut, shared with the Preferences overview. */
export function useShortcutLabel() {
	const tShortcuts = useScopedT("shortcuts");
	return useCallback(
		(action: ShortcutAction) => tShortcuts(`actions.${action}`, SHORTCUT_LABELS[action]),
		[tShortcuts],
	);
}

/** Translated names of the keys named with a word ("Space", "Del", "Scroll"). */
function useShortcutKeyNames() {
	const tShortcuts = useScopedT("shortcuts");
	return useMemo(
		() =>
			Object.fromEntries(
				Object.entries(WORD_KEYS).map(([id, key]) => [
					key,
					tShortcuts(`keys.${id}`, getDefaultKeyName(key)),
				]),
			),
		[tShortcuts],
	);
}

/** Formats a binding with translated key names, shared with the Preferences overview. */
export function useFormatBinding() {
	const keyNames = useShortcutKeyNames();
	return useCallback((binding: ShortcutBinding) => formatBinding(binding, keyNames), [keyNames]);
}

/** Translated name and keys of a fixed shortcut, shared with the Preferences overview. */
export function useFixedShortcutText() {
	const tShortcuts = useScopedT("shortcuts");
	const keyNames = useShortcutKeyNames();
	return useMemo(
		() => ({
			label: (shortcut: FixedShortcut) =>
				tShortcuts(`actions.${shortcut.id}`, shortcut.label),
			keys: (shortcut: FixedShortcut) => formatFixedShortcut(shortcut, keyNames),
		}),
		[keyNames, tShortcuts],
	);
}

export function ShortcutsConfigDialog() {
	const t = useScopedT("dialogs");
	const shortcutLabel = useShortcutLabel();
	const { shortcuts, isConfigOpen, closeConfig, setShortcuts, persistShortcuts } = useShortcuts();
	const fixedShortcut = useFixedShortcutText();
	const formatKeys = useFormatBinding();

	const [draft, setDraft] = useState<ShortcutsConfig>(shortcuts);
	const scrollEdges = useScrollEdges();
	const [captureFor, setCaptureFor] = useState<ShortcutAction | null>(null);
	const [conflict, setConflict] = useState<{
		forAction: ShortcutAction;
		pending: ShortcutBinding;
		conflictWith: ShortcutConflict;
	} | null>(null);

	useEffect(() => {
		if (isConfigOpen) {
			setDraft(shortcuts);
			setCaptureFor(null);
			setConflict(null);
		}
	}, [isConfigOpen, shortcuts]);

	useEffect(() => {
		if (!captureFor) return;

		const handleCapture = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopPropagation();

			if (e.key === "Escape") {
				setCaptureFor(null);
				return;
			}

			if (MODIFIER_KEYS.has(e.key)) return;

			const binding: ShortcutBinding = {
				key: e.key.toLowerCase(),
				...(e.ctrlKey || e.metaKey ? { ctrl: true } : {}),
				...(e.shiftKey ? { shift: true } : {}),
				...(e.altKey ? { alt: true } : {}),
			};

			const found = findConflict(binding, captureFor, draft);
			setCaptureFor(null);

			if (found?.type === "fixed") {
				toast.error(
					t("shortcutsConfig.reserved", undefined, {
						label: fixedShortcut.label(found.shortcut),
					}),
				);
				return;
			}

			if (found?.type === "configurable") {
				setConflict({ forAction: captureFor, pending: binding, conflictWith: found });
				return;
			}

			setDraft((prev: ShortcutsConfig) => ({ ...prev, [captureFor]: binding }));
		};

		window.addEventListener("keydown", handleCapture, { capture: true });
		return () => window.removeEventListener("keydown", handleCapture, { capture: true });
	}, [captureFor, draft, fixedShortcut, t]);

	const handleSwap = useCallback(() => {
		if (conflict?.conflictWith.type !== "configurable") return;
		const { forAction, pending, conflictWith } = conflict;
		setDraft((prev: ShortcutsConfig) => ({
			...prev,
			[forAction]: pending,
			[conflictWith.action]: prev[forAction],
		}));
		setConflict(null);
	}, [conflict]);

	const handleCancelConflict = useCallback(() => setConflict(null), []);

	const handleSave = useCallback(async () => {
		setShortcuts(draft);
		await persistShortcuts(draft);
		toast.success(t("shortcutsConfig.saved"));
		closeConfig();
	}, [draft, setShortcuts, persistShortcuts, closeConfig, t]);

	const handleReset = useCallback(() => {
		setDraft({ ...DEFAULT_SHORTCUTS });
		toast.info(t("shortcutsConfig.resetNotice"));
	}, [t]);

	const handleClose = useCallback(() => {
		setCaptureFor(null);
		setConflict(null);
		closeConfig();
	}, [closeConfig]);

	return (
		<Dialog
			open={isConfigOpen}
			onOpenChange={(open: boolean) => {
				if (!open) handleClose();
			}}
		>
			<DialogContent className="max-h-[85vh] max-w-lg overflow-hidden">
				<DialogHeader className="shrink-0 pe-8">
					<DialogTitle>{t("shortcutsConfig.title")}</DialogTitle>
				</DialogHeader>

				{/* On a short window the list scrolls: the rows fade out at the bottom and a
				    hairline marks each edge that has more rows past it. */}
				<Modal.Body
					ref={scrollEdges.ref}
					onScroll={scrollEdges.onScroll}
					className={cn(
						"-mx-6 flex min-h-0 flex-col gap-6 overflow-y-auto border-t px-6 pb-4 transition-colors duration-150",
						scrollEdges.edges.above ? "border-separator" : "border-transparent",
						scrollEdges.edges.below &&
							"[mask-image:linear-gradient(to_bottom,black_calc(100%-24px),transparent)]",
					)}
				>
					<section className="flex flex-col">
						<h3 className={SECTION_CAPTION_CLASS}>
							{t("shortcutsConfig.configurable")}
						</h3>
						{SHORTCUT_ACTIONS.map((action) => {
							const isCapturing = captureFor === action;
							const hasConflict = conflict?.forAction === action;
							return (
								<div
									key={action}
									className="border-b border-separator last:border-0"
								>
									<div className={SHORTCUT_ROW_CLASS}>
										<span className="text-sm text-foreground">
											{shortcutLabel(action)}
										</span>
										<button
											type="button"
											aria-label={
												isCapturing
													? `${shortcutLabel(action)}: ${t("shortcutsConfig.pressAKey")}`
													: t(
															"shortcutsConfig.changeShortcut",
															undefined,
															{
																action: shortcutLabel(action),
																keys: formatKeys(draft[action]),
															},
														)
											}
											onClick={() => {
												setConflict(null);
												setCaptureFor(isCapturing ? null : action);
											}}
											title={
												isCapturing
													? t("shortcutsConfig.pressEscToCancel")
													: t("shortcutsConfig.clickToChange")
											}
											className="group shrink-0 select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus"
										>
											<Kbd
												className={cn(
													KEY_CHIP_CLASS,
													"cursor-pointer transition-[color,background-color,box-shadow] duration-100 group-hover:bg-default group-hover:text-foreground",
													isCapturing &&
														"text-accent shadow-[inset_0_0_0_1px_var(--accent)] motion-safe:animate-pulse",
													hasConflict &&
														!isCapturing &&
														"text-foreground shadow-[inset_0_0_0_1px_var(--warning)]",
												)}
											>
												<KeyChipText
													keys={formatKeys(draft[action])}
													prompt={t("shortcutsConfig.pressAKey")}
													isCapturing={isCapturing}
												/>
											</Kbd>
										</button>
									</div>
									{hasConflict &&
										conflict?.conflictWith.type === "configurable" && (
											<div className="mb-2.5 flex items-center justify-between gap-2 rounded-lg bg-warning-soft py-1 ps-2.5 pe-1">
												<span className="flex min-w-0 items-center gap-1.5 text-xs text-foreground">
													<WarningCircleIcon className="size-3.5 shrink-0 text-warning" />
													{/* The string marks the action with <strong>, which plain text would print. */}
													{t("shortcutsConfig.alreadyUsedBy", undefined, {
														action: shortcutLabel(
															conflict.conflictWith.action,
														),
													}).replaceAll(/<\/?strong>/g, "")}
												</span>
												<div className="flex shrink-0 gap-1">
													<Button
														variant="ghost"
														size="2xs"
														type="button"
														onClick={handleCancelConflict}
													>
														{t("shortcutsConfig.cancel")}
													</Button>
													<Button
														variant="secondary"
														size="2xs"
														type="button"
														onClick={handleSwap}
													>
														{t("shortcutsConfig.swap")}
													</Button>
												</div>
											</div>
										)}
								</div>
							);
						})}
					</section>

					<section className="flex flex-col">
						<h3 className={SECTION_CAPTION_CLASS}>{t("shortcutsConfig.fixed")}</h3>
						{FIXED_SHORTCUTS.map((shortcut) => (
							<div
								key={shortcut.id}
								className={cn(
									SHORTCUT_ROW_CLASS,
									"border-b border-separator last:border-0",
								)}
							>
								<span className="text-sm text-foreground">
									{fixedShortcut.label(shortcut)}
								</span>
								<Kbd className={KEY_CHIP_CLASS}>
									<KeyChipText
										keys={fixedShortcut.keys(shortcut)}
										prompt={t("shortcutsConfig.pressAKey")}
									/>
								</Kbd>
							</div>
						))}
					</section>

					<Description className={HINT_CLASS}>
						{t("shortcutsConfig.instructions")}
					</Description>
				</Modal.Body>

				<DialogFooter
					className={cn(
						"-mx-6 -mt-4 shrink-0 border-t px-6 pt-4 transition-colors duration-150",
						scrollEdges.edges.below ? "border-separator" : "border-transparent",
					)}
				>
					<Button
						title={t("shortcutsConfig.resetToDefaults")}
						variant="ghost"
						// Pulled out by its padding so the icon lines up with the rows above.
						className="-ms-4 me-auto min-w-0"
						onClick={handleReset}
					>
						<RotateCcw className="size-4" />
						<span className="truncate">{t("shortcutsConfig.resetToDefaults")}</span>
					</Button>
					<Button variant="ghost" onClick={handleClose}>
						{t("shortcutsConfig.cancel")}
					</Button>
					<Button onClick={handleSave}>{t("shortcutsConfig.save")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
