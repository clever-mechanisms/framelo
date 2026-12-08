import { describe, expect, it, vi } from "vitest";

import { createHudOverlayIgnoreMouseSender } from "./hudOverlayMouseIgnore";

function createSender() {
	let time = 0;
	const send = vi.fn();
	const sender = createHudOverlayIgnoreMouseSender({
		send,
		now: () => time,
		dedupeWindowMs: 200,
	});
	return {
		send,
		sender,
		advance: (ms: number) => {
			time += ms;
		},
	};
}

describe("createHudOverlayIgnoreMouseSender", () => {
	it("drops repeated hover requests inside the dedupe window", () => {
		const { send, sender, advance } = createSender();

		sender(false, { dedupe: true });
		advance(16);
		sender(false, { dedupe: true });
		advance(16);
		sender(false, { dedupe: true });

		expect(send).toHaveBeenCalledTimes(1);
	});

	it("re-sends a repeated value once the window has passed", () => {
		const { send, sender, advance } = createSender();

		sender(false, { dedupe: true });
		advance(200);
		sender(false, { dedupe: true });

		expect(send).toHaveBeenCalledTimes(2);
	});

	it("always sends a changed value", () => {
		const { send, sender } = createSender();

		sender(false, { dedupe: true });
		sender(true, { dedupe: true });
		sender(false, { dedupe: true });

		expect(send.mock.calls).toEqual([[false], [true], [false]]);
	});

	it("never drops non-deduped requests and tracks them for later dedupe", () => {
		const { send, sender } = createSender();

		sender(true);
		sender(true);
		sender(true, { dedupe: true });

		expect(send).toHaveBeenCalledTimes(2);
	});
});
