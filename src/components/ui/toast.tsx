import { Button, toast as heroToast, Toast } from "@heroui/react";
import { isValidElement, type ReactNode, useEffect } from "react";
import { useI18n } from "@/contexts/I18nContext";
import { copyTextToClipboard } from "@/lib/clipboard";
import { registerToastErrorHandler } from "@/lib/notifications/toastBus";

type Options = {
	id?: string | number;
	description?: ReactNode;
	duration?: number;
	action?: { label: ReactNode; onClick: () => void };
	/**
	 * A second, lesser choice next to `action` (e.g. Recover / Discard). The toast's trailing
	 * slot holds one button, so a pair sits as one row under the description instead: `action`
	 * as the usual small tertiary button, this one as a small ghost button after it.
	 */
	secondaryAction?: { label: ReactNode; onClick: () => void };
	/**
	 * `"below"` puts a lone `action` in that same row under the description instead of the
	 * trailing slot, so prompts that stack (some with a pair, some with one) line up alike.
	 */
	actionPlacement?: "below";
	onDismiss?: () => void;
};
type Variant = "default" | "accent" | "success" | "warning" | "danger";
const ids = new Map<string | number, string>();
/** A toast's action is a quiet small button; the toast is a notice, not a dialog. */
const ACTION_BUTTON = { size: "sm", variant: "tertiary" } as const;

/** Text of the built-in "Copy" action on error toasts; `Toaster` keeps it in the app's language. */
let copyLabels = {
	copy: "Copy",
	errorCopied: "Error copied",
	copyFailed: "Couldn't copy the error",
};

/**
 * Extracts plain text content from a ReactNode tree for clipboard operations.
 *
 * @param value - The ReactNode to extract text from.
 * @returns Plain text representation.
 */
function plainText(value: ReactNode): string {
	if (typeof value === "string" || typeof value === "number") return String(value);
	if (Array.isArray(value)) return value.map(plainText).join("");
	if (isValidElement<{ children?: ReactNode }>(value)) return plainText(value.props.children);
	return "";
}

/** How long a toast stays: `Infinity` keeps it until dismissed; errors stay longer. */
function toastTimeout(duration: number | undefined, variant: Variant): number {
	if (duration === Infinity) return 0;
	return duration ?? (variant === "danger" ? 8000 : 4000);
}

/** The toast's trailing button: its `action`, or "Copy" on an error toast with text. */
function trailingActionProps(action: Options["action"], variant: Variant, errorText: string) {
	if (action) {
		return { ...ACTION_BUTTON, children: action.label, onPress: action.onClick };
	}
	if (variant !== "danger" || !errorText) return undefined;
	return {
		...ACTION_BUTTON,
		children: copyLabels.copy,
		onPress: () => {
			void copyTextToClipboard(errorText).then((copied) => {
				if (copied) {
					heroToast.success(copyLabels.errorCopied);
				} else {
					heroToast.danger(copyLabels.copyFailed, {
						description: errorText,
					});
				}
			});
		},
	};
}

/**
 * Dispatches a toast notification compatible with HeroUI, including an optional error copy action.
 *
 * @param title - The title or primary content of the toast.
 * @param options - Notification options such as description, duration, and actions.
 * @param variant - Toast color and style variant.
 * @returns The toast identifier.
 */
function notify(title: ReactNode, options: Options = {}, variant: Variant = "default") {
	const errorText = [plainText(title), plainText(options.description)]
		.filter(Boolean)
		.join("\n\n");
	const action = options.action;
	const secondary = action && options.secondaryAction;
	const actionRow = action && (secondary || options.actionPlacement === "below") && (
		// The description's muted color must not reach the buttons (tertiary inherits it).
		<span className="mt-2 flex flex-wrap gap-2 text-popover-foreground">
			<Button {...ACTION_BUTTON} onPress={action.onClick}>
				{action.label}
			</Button>
			{secondary && (
				<Button size="sm" variant="ghost" onPress={secondary.onClick}>
					{secondary.label}
				</Button>
			)}
		</span>
	);
	const nativeOptions = {
		variant,
		description: actionRow ? (
			<>
				{options.description}
				{actionRow}
			</>
		) : (
			options.description
		),
		timeout: toastTimeout(options.duration, variant),
		onClose: () => {
			if (options.id !== undefined) ids.delete(options.id);
			options.onDismiss?.();
		},
		actionProps: actionRow ? undefined : trailingActionProps(action, variant, errorText),
	};
	const previous = options.id === undefined ? undefined : ids.get(options.id);
	const key = previous
		? heroToast.update(previous, title, nativeOptions)
		: heroToast(title, nativeOptions);
	if (options.id !== undefined) ids.set(options.id, key);
	return key;
}
export const toast = Object.assign(notify, {
	success: (message: ReactNode, options?: Options) => notify(message, options, "success"),
	error: (message: ReactNode, options?: Options) => notify(message, options, "danger"),
	info: (message: ReactNode, options?: Options) => notify(message, options, "accent"),
	warning: (message: ReactNode, options?: Options) => notify(message, options, "warning"),
	dismiss: (id?: string | number) => {
		if (id === undefined) {
			heroToast.clear();
			ids.clear();
		} else heroToast.close(ids.get(id) ?? String(id));
	},
});
registerToastErrorHandler((message, options) => {
	toast.error(message, options);
});
export function Toaster({ className }: { className?: string }) {
	const { t } = useI18n();
	useEffect(() => {
		copyLabels = {
			copy: t("common.toast.copy"),
			errorCopied: t("common.toast.errorCopied"),
			copyFailed: t("common.toast.copyFailed"),
		};
	}, [t]);
	// 360px: a notice beside the work, not a banner across it (RULES.md "Toasts").
	return <Toast.Provider placement="bottom end" width={360} className={className} />;
}
