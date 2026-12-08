import { describe, expect, it } from "vitest";

import { getDefaultExportRenderBackend } from "./backendPolicy";

describe("backendPolicy", () => {
	it("keeps exports on the stable WebGL renderer by default", () => {
		expect(getDefaultExportRenderBackend()).toBe("webgl");
	});
});
