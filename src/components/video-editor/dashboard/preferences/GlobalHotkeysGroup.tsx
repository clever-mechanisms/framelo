// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/(window-chrome)/settings/hotkeys.tsx
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { WarningCircleIcon, X } from "@/components/ui/icons";
import { PreferenceGroup } from "@/components/ui/PreferenceLayout";
import { toast } from "@/components/ui/toast";
import { useScopedT } from "@/contexts/I18nContext";
import {
	formatGlobalHotkey,
	GLOBAL_HOTKEY_ACTIONS,
	GLOBAL_HOTKEY_LABELS,
	GLOBAL_HOTKEYS_CHANGED_EVENT,
	type GlobalHotkey,
	type GlobalHotkeyAction,
	type GlobalHotkeyProblem,
	type GlobalHotkeysState,
	hotkeyFromKeyboardEvent,
} from "@/lib/globalHotkeys";
import { cn } from "@/lib/utils";
import { HINT_CLASS } from "../../controls/primitives";
import { SHORTCUT_ROW_CLASS } from "./ShortcutRow";

const PROBLEM_FALLBACKS: Record<GlobalHotkeyProblem, string> = {
	unsupportedKey: "This key can't be used for a shortcut.",
	needsModifier: "Use ⌘ or Ctrl together with another modifier key, or a function key.",
	reserved: "The system already uses this shortcut.",
	duplicate: "Already used for {{action}}.",
	unavailable: "Another app is using this shortcut. Choose a different one.",
};

/** Recording shortcuts that work system-wide, recorded by pressing the keys. */
export function GlobalHotkeysGroup() {
	const tSettings = useScopedT("settings");
	const tShortcuts = useScopedT("shortcuts");
	const [state, setState] = useState<GlobalHotkeysState | null>(null);
	const [captureFor, setCaptureFor] = useState<GlobalHotkeyAction | null>(null);
	const supported = Boolean(window.electronAPI?.getGlobalHotkeys);

	const label = (action: GlobalHotkeyAction) =>
		tSettings(`preferences.shortcuts.global.actions.${action}`, GLOBAL_HOTKEY_LABELS[action]);
	const format = (hotkey: GlobalHotkey) =>
		formatGlobalHotkey(hotkey, tShortcuts("keys.space", "Space"));

	useEffect(() => {
		if (!supported) return;
		let active = true;
		void window.electronAPI
			.getGlobalHotkeys()
			.then((loaded) => {
				if (active) setState(loaded);
			})
			.catch((error) => toast.error(String(error)));
		return () => {
			active = false;
		};
	}, [supported]);

	const save = async (action: GlobalHotkeyAction, hotkey: GlobalHotkey | null) => {
		try {
			// Registration needs the shortcuts active again to tell whether another app owns one.
			await window.electronAPI.setGlobalHotkeysSuspended(false);
			const result = await window.electronAPI.setGlobalHotkey(action, hotkey);
			setState(result.state);
			window.dispatchEvent(new Event(GLOBAL_HOTKEYS_CHANGED_EVENT));
			if (!result.success) {
				toast.error(
					tSettings(
						`preferences.shortcuts.global.problems.${result.problem}`,
						PROBLEM_FALLBACKS[result.problem],
						result.conflictWith ? { action: label(result.conflictWith) } : undefined,
					),
				);
			}
		} catch (error) {
			toast.error(String(error));
		}
	};
	const saveRef = useRef(save);
	saveRef.current = save;

	useEffect(() => {
		if (!captureFor) return;
		// Otherwise pressing a combination that's already set would start or stop a recording.
		void window.electronAPI.setGlobalHotkeysSuspended(true);
		const handleKeyDown = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopPropagation();
			const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
			if (event.key === "Escape" && plain) {
				setCaptureFor(null);
				return;
			}
			const hotkey = hotkeyFromKeyboardEvent(event);
			if (!hotkey) return;
			setCaptureFor(null);
			void saveRef.current(captureFor, hotkey);
		};
		// Switching to another app ends the capture, so the shortcuts don't stay released there.
		const handleBlur = () => setCaptureFor(null);
		window.addEventListener("keydown", handleKeyDown, { capture: true });
		window.addEventListener("blur", handleBlur);
		return () => {
			window.removeEventListener("keydown", handleKeyDown, { capture: true });
			window.removeEventListener("blur", handleBlur);
			void window.electronAPI.setGlobalHotkeysSuspended(false);
		};
	}, [captureFor]);

	if (!supported) return null;

	return (
		<PreferenceGroup
			title={tSettings("preferences.shortcuts.global.title", "Recording, from any app")}
			footer={tSettings(
				"preferences.shortcuts.global.description",
				"These work even when Framelo isn't the active app. Click a shortcut, then press the keys; Esc cancels. If one doesn't respond, another app may already use it.",
			)}
		>
			{GLOBAL_HOTKEY_ACTIONS.map((action) => {
				const hotkey = state?.hotkeys[action];
				const capturing = captureFor === action;
				const inUse = Boolean(hotkey && state?.unavailable.includes(action));
				let keysLabel: string;
				if (capturing)
					keysLabel = tSettings("preferences.shortcuts.global.pressKeys", "Press keys…");
				else if (hotkey) keysLabel = format(hotkey);
				else keysLabel = tSettings("preferences.shortcuts.global.notSet", "Not set");
				return (
					<div key={action} className={SHORTCUT_ROW_CLASS}>
						<div className="flex min-w-0 flex-col gap-1">
							<span className="text-sm">{label(action)}</span>
							{inUse && (
								<span className={cn(HINT_CLASS, "flex items-start gap-1.5")}>
									<WarningCircleIcon
										aria-hidden="true"
										className="mt-px size-3.5 shrink-0 text-warning"
									/>
									{tSettings(
										"preferences.shortcuts.global.inUse",
										"Another app is using this shortcut, so it doesn't work right now.",
									)}
								</span>
							)}
						</div>
						{/* Clear sits before the keys so every shortcut lines up with the key chips below. */}
						<span className="flex shrink-0 items-center gap-1">
							{hotkey && !capturing && (
								<Button
									variant="ghost"
									size="icon-sm"
									className="text-muted hover:text-foreground"
									title={tSettings(
										"preferences.shortcuts.global.clear",
										"Clear the shortcut for {{action}}",
										{ action: label(action) },
									)}
									onClick={() => void save(action, null)}
								>
									<X />
								</Button>
							)}
							<Button
								variant="secondary"
								size="sm"
								disabled={!state}
								aria-pressed={capturing}
								aria-label={tSettings(
									"preferences.shortcuts.global.change",
									"Change the shortcut for {{action}}",
									{ action: label(action) },
								)}
								className={cn(
									"min-w-24 select-none whitespace-nowrap",
									capturing &&
										"text-accent shadow-[inset_0_0_0_1px_var(--accent)] motion-safe:animate-pulse",
								)}
								onClick={() => setCaptureFor(capturing ? null : action)}
							>
								{keysLabel}
							</Button>
						</span>
					</div>
				);
			})}
		</PreferenceGroup>
	);
}
