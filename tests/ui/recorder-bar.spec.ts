import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, type Page, test } from "./test";

const DEFAULT_DEVICES = [
	{ deviceId: "mic-1", kind: "audioinput", label: "MacBook Pro Microphone" },
	{ deviceId: "mic-2", kind: "audioinput", label: "AirPods Pro" },
	{ deviceId: "cam-1", kind: "videoinput", label: "FaceTime HD Camera" },
];

async function installDevices(page: Page, devices = DEFAULT_DEVICES) {
	await page.addInitScript((deviceList) => {
		Object.defineProperties(navigator.mediaDevices, {
			enumerateDevices: {
				value: async () => deviceList,
			},
			getUserMedia: {
				value: async (constraints: MediaStreamConstraints) => {
					if (constraints.audio && !constraints.video) {
						return new AudioContext().createMediaStreamDestination().stream;
					}
					const canvas = document.createElement("canvas");
					canvas.width = 64;
					canvas.height = 64;
					canvas.getContext("2d")!.fillRect(0, 0, 64, 64);
					return canvas.captureStream(5);
				},
			},
		});
	}, devices);
}

test("More menu opens files, the library, Preferences, hides the bar and quits", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		const calls: string[] = [];
		const record = (call: string) => {
			calls.push(call);
			document.documentElement.dataset.calls = calls.join(",");
		};
		Object.assign(window.electronAPI, {
			openVideoFilePicker: async (options?: { includeProjects?: boolean }) => {
				record(`video-picker:${options?.includeProjects ? "projects" : "video-only"}`);
				return { success: true, kind: "media", path: "/videos/demo.mp4" };
			},
			setCurrentVideoPath: async (path: string) => {
				record(`video:${path}`);
				return { success: true };
			},
			loadProjectFile: async () => {
				record("project-picker");
				return { success: true, path: "/projects/demo.framelo" };
			},
			switchToEditor: async () => record("editor"),
			showProjectDashboard: async () => record("dashboard"),
			hudOverlayHide: () => record("hide"),
			hudOverlayClose: () => record("quit"),
		});
	});
	await page.goto("/?windowType=hud-overlay");
	const more = page
		.getByRole("group", { name: "Recording setup" })
		.getByRole("button", { name: "More", exact: true });
	const choose = async (name: string) => {
		await more.click();
		await page.getByRole("button", { name, exact: true }).click();
		await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
	};

	await choose("Open video file");
	await expect(page.locator("html")).toHaveAttribute(
		"data-calls",
		"video-picker:video-only,video:/videos/demo.mp4,editor",
	);
	await choose("Open project");
	await expect(page.locator("html")).toHaveAttribute("data-calls", /,project-picker,editor$/);
	await choose("Library");
	await expect(page.locator("html")).toHaveAttribute("data-calls", /,editor,dashboard$/);
	expect(await page.evaluate(() => localStorage.getItem("framelo.open-dashboard"))).toBeTruthy();
	await choose("Preferences");
	await expect(page.locator("html")).toHaveAttribute("data-calls", /,dashboard,dashboard$/);
	expect(
		await page.evaluate(() => localStorage.getItem("framelo.open-preferences")),
	).toBeTruthy();
	await choose("Hide recorder bar");
	await expect(page.locator("html")).toHaveAttribute("data-calls", /,hide$/);
	await choose("Quit");
	await expect(page.locator("html")).toHaveAttribute("data-calls", /,hide,quit$/);
});

test("microphone pill names the device, lists inputs with a level meter and turns off", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await installDevices(page);
	await page.goto("/?windowType=hud-overlay");
	const pill = page.getByRole("button", { name: /^Microphone: / });
	await expect(pill).toHaveAccessibleName("Microphone: off");
	await expect(pill).toHaveText("Mic off");
	await pill.click();
	// The chosen row also carries its level meter in its name ("AirPods Pro 0%").
	const airPods = page.getByRole("button", { name: /^AirPods Pro/ });
	await expect(airPods).toBeVisible();
	await expect(page.getByRole("button", { name: "No microphone" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	// System audio has its own toggle on the bar now.
	await expect(page.getByRole("button", { name: /system audio/i })).toHaveCount(1);
	await airPods.click();
	await expect(airPods).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByRole("meter", { name: "Microphone level" })).toBeVisible();
	await expect(pill).toHaveAccessibleName("Microphone: AirPods Pro");
	await expect(pill).toHaveText("AirPods Pro");
	await page.getByRole("button", { name: "No microphone" }).click();
	await expect(page.getByRole("button", { name: "No microphone" })).toHaveCount(0);
	await expect(pill).toHaveText("Mic off");
});

test("system default microphone rows name the device they follow", async ({ page }) => {
	await installDesktopBridge(page);
	// Chromium's extra role entries come first, then the real devices.
	await installDevices(page, [
		{
			deviceId: "default",
			kind: "audioinput",
			label: "Default - MacBook Pro Microphone (Built-in)",
		},
		{ deviceId: "mic-1", kind: "audioinput", label: "MacBook Pro Microphone (Built-in)" },
		{ deviceId: "mic-2", kind: "audioinput", label: "AirPods Pro" },
	]);
	await page.goto("/?windowType=hud-overlay");
	const pill = page.getByRole("button", { name: /^Microphone: / });
	await pill.click();
	const menu = page.getByRole("dialog");
	await expect(menu.locator("button span[title]")).toHaveText([
		"System default MacBook Pro Microphone",
		"MacBook Pro Microphone",
		"AirPods Pro",
	]);
	const systemDefault = menu.getByRole("button", {
		name: /^System default MacBook Pro Microphone/,
	});
	await systemDefault.click();
	await expect(systemDefault).toHaveAttribute("aria-pressed", "true");
	await expect(menu.getByRole("button", { name: /^MacBook Pro Microphone/ })).toHaveAttribute(
		"aria-pressed",
		"false",
	);
	await expect(pill).toHaveText("MacBook Pro");
});

test("system audio is a labeled toggle on the bar", async ({ page }) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.setRecordingPreferences = async (preferences) => {
			document.documentElement.dataset.saved = JSON.stringify(preferences);
			return { success: true };
		};
	});
	await page.goto("/?windowType=hud-overlay");
	const toggle = page.getByRole("button", { name: "System audio", exact: true });
	await expect(toggle).toHaveText("System audio");
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await expect(page.locator("html")).toHaveAttribute("data-saved", /"systemAudioEnabled":false/);
});

test("camera pill picks a camera with a preview and No camera turns it off", async ({ page }) => {
	await installDesktopBridge(page);
	await installDevices(page);
	await page.goto("/?windowType=hud-overlay");
	const pill = page.getByRole("button", { name: /^Camera: / });
	await expect(pill).toHaveText("Camera off");
	await pill.click();
	await page.getByRole("button", { name: "FaceTime HD Camera", exact: true }).click();
	await expect(pill).toHaveAccessibleName("Camera: FaceTime HD Camera");
	// The pill's icon already says "camera", so the bar drops the generic words.
	await expect(pill).toHaveText("FaceTime");
	await expect(page.getByRole("dialog").locator("video")).toBeVisible();
	// An on/off setting, not another camera to pick.
	const floating = page.getByRole("switch", { name: "Floating preview", exact: true });
	const wasOn = await floating.isChecked();
	// The whole row toggles it.
	await page.getByRole("dialog").getByText("Floating preview", { exact: true }).click();
	await expect(floating).toBeChecked({ checked: !wasOn });
	await page.getByRole("button", { name: "No camera", exact: true }).click();
	await expect(pill).toHaveText("Camera off");
});

test("countdown pill shows the delay and changes it", async ({ page }) => {
	await installDesktopBridge(page);
	await page.goto("/?windowType=hud-overlay");
	const pill = page.getByRole("button", { name: /^Countdown delay: / });
	await expect(pill).toHaveText("3s");
	const fill = () => pill.evaluate((element) => getComputedStyle(element).backgroundColor);
	const closedFill = await fill();
	await page.mouse.move(0, 0);
	await pill.click();
	// Open like the other menus: the pill takes the pressed fill, never a focus-like ring.
	await expect(pill).toHaveAttribute("aria-expanded", "true");
	await page.mouse.move(0, 0);
	await expect.poll(fill).not.toBe(closedFill);
	expect(await pill.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("none");
	// "Off" everywhere: the pill, its menu and Preferences > Recording.
	await page.getByRole("button", { name: "Off", exact: true }).click();
	await expect(pill).toHaveAccessibleName("Countdown delay: Off");
	await expect(pill).toHaveText("Off");
});

for (const action of ["Restart", "Discard recording"] as const) {
	test(`${action} throws the take away${action === "Restart" ? " and records again" : ""}`, async ({
		page,
	}) => {
		await installDesktopBridge(page);
		await installDesktopBridgeOverrides(page, () => {
			const events: string[] = [];
			const record = (event: string) => {
				events.push(event);
				document.documentElement.dataset.events = events.join(",");
			};
			let starts = 0;
			Object.assign(window.electronAPI, {
				getCountdownDelay: async () => ({ success: true, delay: 0 }),
				startNativeScreenRecording: async () => {
					record(`start-${++starts}`);
					return { success: true };
				},
				stopNativeScreenRecording: async () => {
					record("stop");
					return { success: true, path: `/recordings/take-${starts}.mp4` };
				},
				deleteRecordingFile: async (path: string) => {
					record(`delete:${path}`);
					return { success: true };
				},
				setRecordingState: async () => undefined,
				switchToEditor: async () => record("editor"),
			});
		});
		await page.goto("/?windowType=hud-overlay");
		await page.getByRole("button", { name: "Record", exact: true }).click();
		const controls = page.getByRole("group", { name: "Recording controls" });
		await expect(controls).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-events", "start-1");
		await controls.getByRole("button", { name: action, exact: true }).click();
		if (action === "Restart") {
			await expect(page.locator("html")).toHaveAttribute(
				"data-events",
				"start-1,stop,delete:/recordings/take-1.mp4,start-2",
			);
			await expect(controls).toBeVisible();
			await expect(controls.getByRole("timer")).toContainText("00:0");
		} else {
			await expect(page.getByRole("button", { name: "Record", exact: true })).toBeEnabled();
			await expect(page.locator("html")).toHaveAttribute(
				"data-events",
				"start-1,stop,delete:/recordings/take-1.mp4",
			);
		}
		expect(await page.locator("html").getAttribute("data-events")).not.toContain("editor");
	});
}

test("recorder bar fits a compact HUD window with long names and keeps every control", async ({
	page,
}) => {
	await page.setViewportSize({ width: 860, height: 560 });
	await installDesktopBridge(page);
	await installDevices(page);
	await installDesktopBridgeOverrides(page, () => {
		localStorage.setItem("framelo.locale", "fr");
		Object.assign(window.electronAPI, {
			getRecordingPreferences: async () => ({
				success: true,
				microphoneEnabled: true,
				microphoneDeviceId: "mic-1",
				webcamEnabled: true,
				webcamDeviceId: "cam-1",
				systemAudioEnabled: true,
			}),
			getSelectedSource: async () => ({
				id: "window:1:0",
				name: "A very long document window title that would never fit",
			}),
		});
	});
	await page.goto("/?windowType=hud-overlay");
	const setup = page.getByRole("group", { name: "Configuration de l'enregistrement" });
	await expect(setup.getByRole("button", { name: "Caméra: FaceTime HD Camera" })).toBeVisible();
	await expect(setup).not.toHaveAttribute("data-density", "full");
	// Polled: the bar animates its width after a density change.
	await expect
		.poll(async () => {
			const box = (await page.locator(".launch-theme").first().boundingBox())!;
			return box.x >= 16 && box.x + box.width <= 860 - 16;
		})
		.toBe(true);
	const bar = (await page.locator(".launch-theme").first().boundingBox())!;
	expect(bar.x).toBeGreaterThanOrEqual(16);
	expect(bar.x + bar.width).toBeLessThanOrEqual(860 - 16);
	// The bar stays centered: fitting labels never shifts it.
	expect(Math.abs(bar.x + bar.width / 2 - 430)).toBeLessThanOrEqual(1);
	await expect(setup.getByRole("group", { name: "Source d’enregistrement" })).toBeVisible();
	for (const name of [
		/^Écran$/,
		/^Fenêtre: /,
		/^Microphone: /,
		/^Audio système$/,
		/^Caméra: /,
		/^Délai du compte à rebours: /,
		/^Enregistrer$/,
		/^Plus$/,
	]) {
		const button = setup.getByRole("button", { name });
		await expect(button).toBeVisible();
		const box = (await button.boundingBox())!;
		expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width);
	}

	await page.setViewportSize({ width: 1600, height: 560 });
	await expect(setup).toHaveAttribute("data-density", "full");
	await expect(setup.getByRole("button", { name: /^Audio système$/ })).toHaveText(
		"Audio système",
	);
});

async function installBuiltInDevices(page: Page, { camera }: { camera: boolean }) {
	await page.addInitScript(() => {
		Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
			value: async () => [
				{
					deviceId: "mic-1",
					kind: "audioinput",
					label: "MacBook Pro Microphone (Built-in)",
				},
				{ deviceId: "cam-1", kind: "videoinput", label: "FaceTime HD Camera (Built-in)" },
			],
		});
	});
	await installDesktopBridgeOverrides(
		page,
		(camera) => {
			Object.assign(window.electronAPI, {
				getRecordingPreferences: async () => ({
					success: true,
					microphoneEnabled: true,
					microphoneDeviceId: "mic-1",
					webcamEnabled: camera,
					webcamDeviceId: "cam-1",
					systemAudioEnabled: true,
				}),
			});
		},
		camera,
	);
}

async function expectBarInside(page: Page, width: number) {
	// Polled: the bar animates its width after a density change.
	await expect
		.poll(async () => {
			const bar = (await page.locator(".launch-theme").first().boundingBox())!;
			return bar.x >= 16 && bar.x + bar.width <= width - 16;
		})
		.toBe(true);
}

// The HUD window is 1040 DIP wide; macOS names screens "Screen N (Primary)".
for (const camera of [false, true]) {
	test(`at the HUD width the bar keeps every label with a real screen name, the mic${camera ? " and the camera" : ""}`, async ({
		page,
	}) => {
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.setViewportSize({ width: 1040, height: 560 });
		await installDesktopBridge(page);
		await installBuiltInDevices(page, { camera });
		await page.goto("/?windowType=hud-overlay");
		const setup = page.getByRole("group", { name: "Recording setup" });
		const mic = setup.getByRole("button", { name: /^Microphone: / });
		const cameraPill = setup.getByRole("button", { name: /^Camera: / });
		// The icons say "microphone" and "camera"; the names keep the full device name.
		await expect(mic).toHaveText("MacBook Pro");
		await expect(mic).toHaveAccessibleName("Microphone: MacBook Pro Microphone");
		await expect(cameraPill).toHaveText(camera ? "FaceTime" : "Camera off");
		const screenName = setup
			.getByRole("button", { name: "Screen 1 (Primary)" })
			.locator("[data-bar-label-measure]");
		await expect(screenName).toHaveText("Screen 1 (Primary)");
		expect(await screenName.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(
			true,
		);
		await expect(setup.getByRole("button", { name: "Window", exact: true })).toHaveText(
			"Window",
		);
		await expect(setup.getByRole("button", { name: "System audio", exact: true })).toHaveText(
			"System audio",
		);
		await expect(setup).toHaveAttribute("data-density", "full");
		await expectBarInside(page, 1040);

		// The menu has room for the whole name next to the level meter.
		await mic.click();
		const row = page.getByRole("button", { name: /^MacBook Pro Microphone/ });
		await expect(row).toContainText("MacBook Pro Microphone");
		const name = row.getByText("MacBook Pro Microphone", { exact: true });
		expect(await name.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
		await page.keyboard.press("Escape");
		expect(errors).toEqual([]);
	});
}

test("on a narrower HUD window only toggle labels go; device names and status words stay whole", async ({
	page,
}) => {
	// With the toggle labels gone the bar is about 829 px wide, so it fits 870 with its margins.
	await page.setViewportSize({ width: 870, height: 560 });
	await installDesktopBridge(page);
	await installBuiltInDevices(page, { camera: false });
	await page.goto("/?windowType=hud-overlay");
	const setup = page.getByRole("group", { name: "Recording setup" });
	const mic = setup.getByRole("button", { name: /^Microphone: / });
	await expect(mic).toHaveText("MacBook Pro");
	await expect(setup).toHaveAttribute("data-density", "tight");
	const systemAudio = setup.getByRole("button", { name: "System audio", exact: true });
	await expect(systemAudio).toBeVisible();
	await expect(systemAudio.locator("[data-bar-label]")).toHaveAttribute("aria-hidden", "true");
	await expectBarInside(page, 870);
	for (const [pill, text] of [
		[mic, "MacBook Pro"],
		[setup.getByRole("button", { name: /^Camera: / }), "Camera off"],
		[setup.getByRole("button", { name: "Window", exact: true }), "Window"],
	] as const) {
		const label = pill.locator("[data-bar-label]");
		await expect(label).toHaveText(text);
		// Not truncated.
		expect(await label.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
	}
});

/** Text in the open menu that is cut short with an ellipsis. */
async function cutMenuText(page: Page) {
	return page
		.getByRole("dialog")
		.locator(".truncate")
		.evaluateAll((nodes) =>
			nodes
				.filter((node) => node.scrollWidth > node.clientWidth + 0.5)
				.map((node) => node.textContent),
		);
}

test("in French at the HUD width the bar keeps System audio labeled and its menus keep whole labels", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1040, height: 560 });
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
			value: async () => [
				{
					deviceId: "default",
					kind: "audioinput",
					label: "Default - MacBook Pro Microphone (Built-in)",
				},
				{
					deviceId: "mic-1",
					kind: "audioinput",
					label: "MacBook Pro Microphone (Built-in)",
				},
				{ deviceId: "cam-1", kind: "videoinput", label: "FaceTime HD Camera (Built-in)" },
			],
		});
	});
	await installDesktopBridgeOverrides(page, () => {
		localStorage.setItem("framelo.locale", "fr");
		const source = { id: "screen:1:0", name: "Built-in Retina Display", thumbnail: "" };
		Object.assign(window.electronAPI, {
			getSelectedSource: async () => source,
			getSources: async () => [source],
			getCountdownDelay: async () => ({ success: true, delay: 0 }),
			getRecordingPreferences: async () => ({
				success: true,
				microphoneEnabled: true,
				microphoneDeviceId: "default",
				webcamEnabled: true,
				webcamDeviceId: "cam-1",
				systemAudioEnabled: true,
			}),
		});
	});
	await page.goto("/?windowType=hud-overlay");
	const setup = page.getByRole("group", { name: "Configuration de l'enregistrement" });
	await expect(setup.getByRole("button", { name: "Caméra: FaceTime HD Camera" })).toBeVisible();
	await expectBarInside(page, 1040);
	// Names get shorter before the toggle loses its label.
	await expect(setup).not.toHaveAttribute("data-density", /^(tight|narrow|minimal)$/);
	const systemAudio = setup.getByRole("button", { name: "Audio système", exact: true });
	await expect(systemAudio.locator("[data-bar-label]")).not.toHaveAttribute(
		"aria-hidden",
		"true",
	);
	await expect(systemAudio).toHaveText("Audio système");

	// Menus grow with their longest label instead of cutting it short.
	await setup.getByRole("button", { name: "Plus", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "Masquer la barre d’enregistrement", exact: true }),
	).toBeVisible();
	expect(await cutMenuText(page)).toEqual([]);
	await page.keyboard.press("Escape");

	// The system default row names the device it follows on a line of its own.
	await setup.getByRole("button", { name: /^Microphone: / }).click();
	const systemDefault = page
		.getByRole("dialog")
		.getByRole("button", { name: /^Par défaut du système MacBook Pro Microphone/ });
	await expect(systemDefault).toHaveAttribute("aria-pressed", "true");
	expect(await cutMenuText(page)).toEqual([]);
	await page.keyboard.press("Escape");
});

test("the bar settles at the HUD width before a source is chosen", async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.setViewportSize({ width: 860, height: 560 });
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		Object.assign(window.electronAPI, { getSelectedSource: async () => null });
	});
	await page.goto("/?windowType=hud-overlay");
	const setup = page.getByRole("group", { name: "Recording setup" });
	const source = setup.getByRole("group", { name: "What to record" });
	// Nothing is chosen yet: both options are offered, neither is pressed.
	await expect(source.getByRole("button", { name: "Screen", exact: true })).toHaveAttribute(
		"aria-pressed",
		"false",
	);
	await expect(source.getByRole("button", { name: "Window", exact: true })).toHaveAttribute(
		"aria-pressed",
		"false",
	);
	await expect(setup.getByRole("button", { name: "Record", exact: true })).toBeVisible();
	await expectBarInside(page, 860);
	expect(errors).toEqual([]);
});

test("What to record switches between the screen and a window", async ({ page }) => {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		const calls: string[] = [];
		const record = (call: string) => {
			calls.push(call);
			document.documentElement.dataset.calls = calls.join(",");
		};
		Object.assign(window.electronAPI, {
			getSelectedSource: async () => ({
				id: "window:101:0",
				name: "Inbox — Mail",
				display_id: "2",
				sourceType: "window",
			}),
			getSources: async (options: { types: string[] }) => {
				record(`sources:${options.types.join("+")}`);
				return [
					{ id: "screen:1:0", name: "Screen 1 (Primary)", display_id: "1" },
					{ id: "screen:2:0", name: "Screen 2", display_id: "2" },
				];
			},
			selectSource: async (source: { id: string }) => {
				record(`select:${source.id}`);
				return source;
			},
			pickCaptureTarget: async () => {
				record("picker");
				return {
					success: true,
					source: { id: "window:202:0", name: "Notes", sourceType: "window" },
				};
			},
		});
	});
	await page.goto("/?windowType=hud-overlay");
	const source = page.getByRole("group", { name: "What to record" });
	const windowSegment = source.getByRole("button", { name: /^Window/ });
	await expect(windowSegment).toHaveAccessibleName("Window: Inbox — Mail");
	await expect(windowSegment).toHaveAttribute("aria-pressed", "true");

	// One click records the screen the window is on.
	await source.getByRole("button", { name: "Screen", exact: true }).click();
	const screen = source.getByRole("button", { name: "Screen 2", exact: true });
	await expect(screen).toHaveAttribute("aria-pressed", "true");
	await expect(windowSegment).toHaveAccessibleName("Window");
	await expect(page.locator("html")).toHaveAttribute(
		"data-calls",
		"sources:screen,select:screen:2:0",
	);

	// The window segment opens the on-screen picker.
	await windowSegment.click();
	await expect(windowSegment).toHaveAccessibleName("Window: Notes");
	await expect(page.locator("html")).toHaveAttribute("data-calls", /,picker$/);

	// Back to the remembered screen without listing sources again.
	await expect(screen).toHaveAttribute("aria-pressed", "false");
	await screen.click();
	await expect(screen).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("html")).toHaveAttribute("data-calls", /,picker,select:screen:2:0$/);

	// Clicked again, the chosen screen opens the picker to choose another screen or an area.
	await screen.click();
	await expect(page.locator("html")).toHaveAttribute("data-calls", /,select:screen:2:0,picker$/);
});

/** A mic that "speaks" a tone while `data-speaking` is set; counts opens and stops. */
async function installSpeakingMicrophone(page: Page, { missing = false } = {}) {
	await page.addInitScript((missing) => {
		const data = () => document.documentElement.dataset;
		const bump = (key: string) => {
			data()[key] = String(Number(data()[key] || 0) + 1);
		};
		Object.defineProperties(navigator.mediaDevices, {
			enumerateDevices: {
				value: async () => [
					{ deviceId: "mic-1", kind: "audioinput", label: "MacBook Pro Microphone" },
				],
			},
			getUserMedia: {
				value: async (constraints: MediaStreamConstraints) => {
					data().micConstraints = JSON.stringify(constraints.audio);
					if (missing) throw new DOMException("Device not found", "NotFoundError");
					const context = new AudioContext();
					const tone = context.createOscillator();
					const gain = context.createGain();
					gain.gain.value = 0;
					tone.connect(gain);
					const destination = context.createMediaStreamDestination();
					gain.connect(destination);
					tone.start();
					const timer = setInterval(() => {
						// A syllable-like envelope rather than a steady tone.
						const now = performance.now();
						gain.gain.value = data().speaking
							? 0.04 + 0.4 * Math.abs(Math.sin(now / 70) * Math.sin(now / 330))
							: 0;
					}, 20);
					const [track] = destination.stream.getAudioTracks();
					const stop = track.stop.bind(track);
					track.stop = () => {
						clearInterval(timer);
						void context.close();
						bump("micStops");
						stop();
					};
					bump("micOpens");
					return destination.stream;
				},
			},
		});
	}, missing);
}

async function startRecordingWithMicrophone(page: Page, microphoneEnabled = true) {
	await installDesktopBridgeOverrides(
		page,
		(microphoneEnabled) => {
			Object.assign(window.electronAPI, {
				getCountdownDelay: async () => ({ success: true, delay: 0 }),
				getRecordingPreferences: async () => ({
					success: true,
					microphoneEnabled,
					microphoneDeviceId: "mic-1",
				}),
				startNativeScreenRecording: async () => ({ success: true }),
				pauseNativeScreenRecording: async () => ({ success: true }),
				resumeNativeScreenRecording: async () => ({ success: true }),
				stopNativeScreenRecording: async () => ({
					success: true,
					path: "/recordings/a.mp4",
				}),
				deleteRecordingFile: async () => ({ success: true }),
				setRecordingState: async () => undefined,
			});
		},
		microphoneEnabled,
	);
	await page.goto("/?windowType=hud-overlay");
	await page.getByRole("button", { name: "Record", exact: true }).click();
	const controls = page.getByRole("group", { name: "Recording controls" });
	await expect(controls).toBeVisible();
	return controls;
}

/** Tallest bar drawn on the waveform canvas, in canvas pixels. */
function tallestWaveformBar(page: Page) {
	return page.locator("canvas[data-mic-waveform]").evaluate((canvas: HTMLCanvasElement) => {
		const { width, height } = canvas;
		const pixels = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
		let tallest = 0;
		for (let x = 0; x < width; x++) {
			let column = 0;
			for (let y = 0; y < height; y++) if (pixels[(y * width + x) * 4 + 3] > 0) column++;
			tallest = Math.max(tallest, column);
		}
		return tallest / (window.devicePixelRatio || 1);
	});
}

test("the mic waveform moves while speaking, goes flat and lets go of the mic while paused", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await installSpeakingMicrophone(page);
	const controls = await startRecordingWithMicrophone(page);
	const status = controls.getByRole("img", { name: "Microphone: on" });
	const waveform = status.locator("canvas[data-mic-waveform]");
	await expect(waveform).toHaveAttribute("data-mic-waveform", "live");
	// Idle bar runs a live mic meter while visible, stops it on Record, and recording opens its own.
	const opensWhileRecording = Number(await page.locator("html").getAttribute("data-mic-opens"));
	const stopsWhileRecording = Number(await page.locator("html").getAttribute("data-mic-stops"));
	expect(opensWhileRecording).toBeGreaterThanOrEqual(1);
	// The recording's device, raw: no gain control touching its input volume.
	expect(JSON.parse((await page.locator("html").getAttribute("data-mic-constraints"))!)).toEqual({
		echoCancellation: false,
		noiseSuppression: false,
		autoGainControl: false,
		latency: 0.1,
		deviceId: { exact: "mic-1" },
	});
	await expect.poll(() => tallestWaveformBar(page)).toBeLessThanOrEqual(3);
	await page.evaluate(() => {
		document.documentElement.dataset.speaking = "1";
	});
	await expect.poll(() => tallestWaveformBar(page)).toBeGreaterThan(8);

	await controls.getByRole("button", { name: "Pause", exact: true }).click();
	await expect(waveform).toHaveAttribute("data-mic-waveform", "paused");
	await expect(page.locator("html")).toHaveAttribute(
		"data-mic-stops",
		String(stopsWhileRecording + 1),
	);
	await expect.poll(() => tallestWaveformBar(page)).toBeLessThanOrEqual(3);

	await controls.getByRole("button", { name: "Resume", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-mic-opens",
		String(opensWhileRecording + 1),
	);
	await expect.poll(() => tallestWaveformBar(page)).toBeGreaterThan(8);

	await controls.getByRole("button", { name: "Discard recording", exact: true }).click();
	await expect(page.getByRole("button", { name: "Record", exact: true })).toBeEnabled();
	await expect(page.locator("html")).toHaveAttribute(
		"data-mic-stops",
		String(stopsWhileRecording + 2),
	);
	await expect(page.locator("canvas[data-mic-waveform]")).toHaveCount(1);
});

test("without a mic or with a missing device the bar shows just the mic icon", async ({ page }) => {
	await installDesktopBridge(page);
	await installSpeakingMicrophone(page, { missing: true });
	const controls = await startRecordingWithMicrophone(page);
	const status = controls.getByRole("img", { name: "Microphone: on" });
	await expect(status.locator("svg")).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-mic-constraints", /mic-1/);
	await expect(status.locator("canvas")).toHaveCount(0);
	await expect.poll(async () => (await status.boundingBox())?.width).toBe(24);

	const noMic = await page.context().newPage();
	await installDesktopBridge(noMic);
	await installSpeakingMicrophone(noMic);
	const noMicControls = await startRecordingWithMicrophone(noMic, false);
	await expect(noMicControls.getByRole("img", { name: "Microphone: off" })).toBeVisible();
	await expect(noMic.locator("canvas[data-mic-waveform]")).toHaveCount(0);
	expect(await noMic.locator("html").getAttribute("data-mic-opens")).toBeNull();
});
