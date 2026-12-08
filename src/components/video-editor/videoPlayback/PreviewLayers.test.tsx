import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CaptionLayout } from "@/lib/scene/compositor/captionLayer";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { PreviewBackground, PreviewCaption } from "./PreviewLayers";

const layout = {
	blockKey: "block",
	hasWordTimings: false,
	opacity: 1,
	translateY: 0,
	scale: 1,
	visibleLines: [
		{
			startWordIndex: 0,
			width: 120,
			words: [{ index: 0, text: "Hello", leadingSpace: false, state: "active" }],
		},
	],
} as unknown as CaptionLayout;

function renderCaption(options: { editable: boolean; editing?: boolean; hidden?: boolean }) {
	const noop = () => undefined;
	return renderToStaticMarkup(
		<PreviewCaption
			hidden={options.hidden ?? false}
			layout={layout}
			settings={DEFAULT_AUTO_CAPTION_SETTINGS}
			overlayWidth={960}
			editable={options.editable}
			editSession={
				options.editing
					? { target: { id: "cue", text: "Hello" } as never, draft: "Hello there" }
					: null
			}
			editMetrics={null}
			boxRef={createRef<HTMLDivElement>()}
			inputRef={createRef<HTMLTextAreaElement>()}
			onBeginEdit={noop}
			onCommitEdit={noop}
			onCancelEdit={noop}
			onDraftChange={noop}
		/>,
	);
}

describe("PreviewCaption", () => {
	it("is a button that starts an edit when captions are editable", () => {
		const html = renderCaption({ editable: true });
		expect(html).toMatch(/^<div[^>]*><div[^>]*><button type="button"/);
		expect(html).toContain('aria-label="Edit current caption"');
		expect(html).toContain("Hello");
		expect(html).toContain("cursor:text");
	});

	it("shows the draft in a labelled text box while editing", () => {
		const html = renderCaption({ editable: true, editing: true });
		expect(html).not.toContain("<button");
		expect(html).toContain("<textarea");
		expect(html).toContain('aria-label="Edit current caption"');
		expect(html).toContain("Hello there");
	});

	it("is plain text without an edit callback", () => {
		const html = renderCaption({ editable: false });
		expect(html).not.toContain("role=");
		expect(html).not.toContain("tabindex");
		expect(html).toContain("pointer-events:none");
	});

	it("renders nothing over an empty timeline gap", () => {
		expect(renderCaption({ editable: true, hidden: true })).toBe("");
	});
});

describe("PreviewBackground", () => {
	const videoRef = createRef<HTMLVideoElement>();

	it("draws a colour or gradient with CSS", () => {
		const html = renderToStaticMarkup(
			<PreviewBackground
				wallpaperUrl="#123456"
				wallpaperKind="style"
				blurPx={0}
				overscanPx={0}
				videoRef={videoRef}
			/>,
		);
		expect(html).toContain("background:#123456");
		expect(html).toContain("filter:none");
	});

	it("loops a video wallpaper, blurred and overscanned", () => {
		const html = renderToStaticMarkup(
			<PreviewBackground
				wallpaperUrl="file:///wallpaper.mp4"
				wallpaperKind="video"
				blurPx={4}
				overscanPx={8}
				videoRef={videoRef}
			/>,
		);
		expect(html).toContain("<video");
		expect(html).toContain("filter:blur(4px)");
		expect(html).toContain("width:calc(100% + 16px)");
	});
});
