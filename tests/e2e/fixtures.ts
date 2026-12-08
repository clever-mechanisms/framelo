/**
 * The real-Electron suite's `test`. Each test gets a throwaway profile and a `launch` that starts
 * the built app on it; every app a test launched is quit after it, and the profile is deleted
 * unless the test failed (its path is attached to the report then).
 *
 *   test("...", async ({ launch, profile }) => {
 *     const app = await launch();
 *     const hud = await app.window("hud-overlay");
 *     ...
 *   });
 */
import { test as base } from "@playwright/test";
import { FrameloApp, type LaunchOptions } from "./support/app";
import { FrameloProfile } from "./support/profile";

export { expect, type Page } from "@playwright/test";
export * from "./support/flows";
export { audioPeakDb, frameDigest, probeVideo, writeClip, writeTone } from "./support/media";
export { exists, listFiles } from "./support/profile";

type Fixtures = {
	profile: FrameloProfile;
	launch: (options?: LaunchOptions) => Promise<FrameloApp>;
};

export const test = base.extend<Fixtures>({
	// biome-ignore lint/correctness/noEmptyPattern: Playwright fixtures take their dependencies as an object pattern.
	profile: async ({}, use, testInfo) => {
		const profile = await FrameloProfile.create();
		await use(profile);
		if (testInfo.status === testInfo.expectedStatus) {
			await profile.dispose();
		} else {
			await testInfo.attach("profile", { body: profile.root });
		}
	},
	launch: async ({ profile }, use, testInfo) => {
		const apps: FrameloApp[] = [];
		await use(async (options) => {
			const app = await FrameloApp.launch(profile, options);
			apps.push(app);
			return app;
		});
		const failed = testInfo.status !== testInfo.expectedStatus;
		for (const app of apps) {
			if (failed) await app.attachScreenshots(testInfo);
			await app.close();
		}
	},
});
