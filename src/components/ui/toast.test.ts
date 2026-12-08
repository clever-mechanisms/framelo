import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() =>
	Object.assign(
		vi.fn(() => "toast-key"),
		{
			success: vi.fn(),
			danger: vi.fn(),
			update: vi.fn(() => "toast-key"),
			clear: vi.fn(),
			close: vi.fn(),
		},
	),
);
vi.mock("@heroui/react", () => ({
	Button: () => null,
	Toast: { Provider: () => null },
	toast: native,
}));

import { notifyToastError } from "@/lib/notifications/toastBus";
import { toast } from "./toast";

afterEach(() => {
	toast.dismiss();
	vi.clearAllMocks();
	vi.unstubAllGlobals();
});
it("copies the error title and details through the native action", async () => {
	const writeText = vi.fn().mockResolvedValue(undefined);
	vi.stubGlobal("navigator", { clipboard: { writeText } });
	toast.error("Export failed", { description: "Encoder unavailable" });
	const options = (
		native.mock.calls as unknown as [
			string,
			{ variant: string; actionProps: { children: string; onPress: () => void } },
		][]
	)[0][1];
	expect(options.variant).toBe("danger");
	expect(options.actionProps.children).toBe("Copy");
	options.actionProps.onPress();
	await vi.waitFor(() => expect(native.success).toHaveBeenCalledWith("Error copied"));
	expect(writeText).toHaveBeenCalledWith("Export failed\n\nEncoder unavailable");
});
it("copies the error via electronAPI.writeClipboardText when available", async () => {
	const writeClipboardText = vi.fn().mockResolvedValue({ success: true });
	vi.stubGlobal("window", {
		electronAPI: { writeClipboardText },
	});
	toast.error("Export failed", { description: "Encoder unavailable" });
	const options = (
		native.mock.calls as unknown as [
			string,
			{ variant: string; actionProps: { children: string; onPress: () => void } },
		][]
	)[0][1];
	options.actionProps.onPress();
	await vi.waitFor(() => expect(native.success).toHaveBeenCalledWith("Error copied"));
	expect(writeClipboardText).toHaveBeenCalledWith("Export failed\n\nEncoder unavailable");
});
it("preserves explicit actions and updates named notifications", () => {
	const onClick = vi.fn();
	toast.error("Retry", { id: "job", action: { label: "Retry", onClick } });
	toast.success("Done", { id: "job" });
	expect(native.update).toHaveBeenCalledWith(
		"toast-key",
		"Done",
		expect.objectContaining({ variant: "success" }),
	);
	expect(native).toHaveBeenCalledWith(
		"Retry",
		expect.objectContaining({
			actionProps: {
				size: "sm",
				variant: "tertiary",
				children: "Retry",
				onPress: onClick,
			},
		}),
	);
});
it("puts a pair of actions in one row under the description", () => {
	const recover = vi.fn();
	const discard = vi.fn();
	toast.warning("A recording didn't finish saving", {
		description: "Recorded today",
		action: { label: "Recover", onClick: recover },
		secondaryAction: { label: "Discard", onClick: discard },
	});
	const options = (
		native.mock.calls as unknown as [
			string,
			{ actionProps?: unknown; description: ReactNode },
		][]
	)[0][1];
	// The trailing slot stays empty, so the title keeps the toast's full width.
	expect(options.actionProps).toBeUndefined();
	const [text, row] = (options.description as ReactElement<{ children: ReactNode[] }>).props
		.children;
	expect(text).toBe("Recorded today");
	const buttons = (row as ReactElement<{ children: ReactElement[] }>).props.children;
	expect(
		buttons.map((button) => {
			if (!isValidElement<{ variant: string; size: string; onPress: () => void }>(button)) {
				throw new Error("not a button");
			}
			return [button.props.variant, button.props.size, button.props.onPress];
		}),
	).toEqual([
		["tertiary", "sm", recover],
		["ghost", "sm", discard],
	]);
});
it("puts a lone action in that row when asked, so stacked prompts line up", () => {
	const discard = vi.fn();
	toast.warning("A recording didn't finish saving", {
		description: "Nothing was saved",
		action: { label: "Discard", onClick: discard },
		actionPlacement: "below",
	});
	const options = (
		native.mock.calls as unknown as [
			string,
			{ actionProps?: unknown; description: ReactNode },
		][]
	)[0][1];
	expect(options.actionProps).toBeUndefined();
	const [text, row] = (options.description as ReactElement<{ children: ReactNode[] }>).props
		.children;
	expect(text).toBe("Nothing was saved");
	const buttons = (row as ReactElement<{ children: ReactNode[] }>).props.children.filter(
		isValidElement<{ variant: string; size: string; onPress: () => void }>,
	);
	expect(
		buttons.map((button) => [button.props.variant, button.props.size, button.props.onPress]),
	).toEqual([["tertiary", "sm", discard]]);
});
it("routes notifyToastError through the registered danger toast handler", () => {
	notifyToastError("Recorder stopped", { id: "rec", duration: 10000 });
	expect(native).toHaveBeenCalledWith(
		"Recorder stopped",
		expect.objectContaining({ variant: "danger", timeout: 10000 }),
	);
});
