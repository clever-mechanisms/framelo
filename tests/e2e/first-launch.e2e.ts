import { exists, expect, test } from "./fixtures";

test("a first launch shows the recorder bar and asks for recording permissions", async ({
	launch,
	profile,
}) => {
	const app = await launch();

	const hud = await app.window("hud-overlay");
	const recorder = hud.getByRole("group", { name: "Recording setup" });
	await expect(recorder.getByRole("button", { name: "Record", exact: true })).toBeVisible();
	await expect(recorder.getByRole("button", { name: "Microphone: off" })).toBeVisible();
	await expect(recorder.getByRole("button", { name: "Camera: off" })).toBeVisible();

	// Without Screen Recording access the Library opens with the permission setup on top.
	const editor = await app.window("editor");
	const permissions = editor.getByRole("dialog", { name: "Recording permissions" });
	await expect(
		permissions.getByRole("heading", { name: "Allow Framelo to record" }),
	).toBeVisible();
	await expect(permissions.getByRole("button", { name: "Allow Screen Recording" })).toBeVisible();
	await expect(permissions.getByRole("button", { name: "Start recording" })).toBeDisabled();

	await permissions.getByRole("button", { name: "Close" }).click();
	const library = editor.getByRole("dialog", { name: "Projects dashboard" });
	await expect(library.getByText("It's looking empty in here...")).toBeVisible();
	await expect(library.getByRole("button", { name: "Record your first video" })).toBeVisible();

	// Everything the app keeps lives in the run's own profile.
	expect(await exists(profile.recordingsDir)).toBe(true);
});
