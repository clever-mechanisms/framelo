import { type AnnotationRegion, BLUR_ANNOTATION_STRENGTH } from "@/lib/scene/model/annotations";
import { usesTextFx } from "@/lib/scene/textFx/textFx";
import { AnimatedTextCanvas } from "../textFx/AnimatedTextCanvas";
import { getArrowComponent } from "./ArrowSvgs";

/** Flex alignment for a text annotation's horizontal alignment. */
function textAlignToJustifyContent(textAlign: AnnotationRegion["style"]["textAlign"]) {
	if (textAlign === "left") return "flex-start";
	if (textAlign === "right") return "flex-end";
	return "center";
}

interface AnnotationContentProps {
	annotation: AnnotationRegion;
	/** Box size in preview px; `liveSize` overrides it while a resize drag runs. */
	width: number;
	height: number;
	liveSize: { width: number; height: number } | null;
	/** Recording width over the 1920-wide reference. */
	sizeScale: number;
	/** `sizeScale` times the zoom camera scale. */
	blurScaleFactor: number;
	interactionScale: number;
	playheadTimeMs: number;
}

function renderTextContent({
	annotation,
	width,
	height,
	liveSize,
	sizeScale,
	interactionScale,
	playheadTimeMs,
}: AnnotationContentProps) {
	if (usesTextFx(annotation)) {
		return (
			<div className="relative size-full">
				<AnimatedTextCanvas
					annotation={annotation}
					width={liveSize?.width ?? width}
					height={liveSize?.height ?? height}
					sizeScale={sizeScale}
					interactionScale={interactionScale}
					playheadTimeMs={playheadTimeMs}
				/>
			</div>
		);
	}
	return (
		<div
			className="w-full h-full flex items-center overflow-hidden"
			style={{
				justifyContent: textAlignToJustifyContent(annotation.style.textAlign),
				alignItems: "center",
				padding: `${8 * sizeScale}px`,
			}}
		>
			<span
				style={{
					color: annotation.style.color,
					backgroundColor: annotation.style.backgroundColor,
					fontSize: `${annotation.style.fontSize * sizeScale}px`,
					fontFamily: annotation.style.fontFamily,
					fontWeight: annotation.style.fontWeight,
					fontStyle: annotation.style.fontStyle,
					textDecoration: annotation.style.textDecoration,
					textAlign: annotation.style.textAlign,
					wordBreak: "break-word",
					whiteSpace: "pre-wrap",
					boxDecorationBreak: "clone",
					WebkitBoxDecorationBreak: "clone",
					padding: "0.1em 0.2em",
					borderRadius: `${4 * sizeScale}px`,
					lineHeight: "1.4",
				}}
			>
				{annotation.content}
			</span>
		</div>
	);
}

function renderImageContent({ annotation }: { annotation: AnnotationRegion }) {
	if (annotation.content?.startsWith("data:image")) {
		return (
			<img
				src={annotation.content}
				alt="Annotation"
				className="w-full h-full object-contain"
				draggable={false}
			/>
		);
	}
	return (
		<div className="w-full h-full flex items-center justify-center text-muted text-sm">
			No image
		</div>
	);
}

function renderArrowContent({
	annotation,
	sizeScale,
}: {
	annotation: AnnotationRegion;
	sizeScale: number;
}) {
	if (!annotation.figureData) {
		return (
			<div className="w-full h-full flex items-center justify-center text-muted text-sm">
				No arrow data
			</div>
		);
	}

	const direction = annotation.figureData?.arrowDirection || "right";
	const color = annotation.figureData?.color || "#2563EB";
	const strokeWidth = annotation.figureData?.strokeWidth || 4;
	const ArrowComponent = getArrowComponent(direction);
	return (
		<div
			className="w-full h-full flex items-center justify-center"
			style={{ padding: `${8 * sizeScale}px` }}
		>
			<ArrowComponent color={color} strokeWidth={strokeWidth} />
		</div>
	);
}

function renderBlurContent({
	annotation,
	blurScaleFactor,
}: {
	annotation: AnnotationRegion;
	blurScaleFactor: number;
}) {
	// Pixelate/blur masks are Pixi passes and spotlights a layer below (see VideoPlayback);
	// this box only carries selection and dragging.
	if (annotation.mask) return <div className="size-full" />;
	const currentBlurStrength = annotation.blurIntensity ?? BLUR_ANNOTATION_STRENGTH;
	const blurPx = currentBlurStrength * blurScaleFactor;
	const blurStyle = `blur(${blurPx}px)`;

	return (
		<div
			className="size-full bg-slate-400/10"
			style={{
				backdropFilter: blurStyle,
				WebkitBackdropFilter: blurStyle,
				backgroundColor: annotation.blurColor || "transparent",
				borderRadius: `${(annotation.style.borderRadius ?? 0) * blurScaleFactor}px`,
			}}
		/>
	);
}

/** What an annotation shows inside its preview box, by type. */
export function renderAnnotationContent(props: AnnotationContentProps) {
	switch (props.annotation.type) {
		case "text":
			return renderTextContent(props);
		case "image":
			return renderImageContent(props);
		case "figure":
			return renderArrowContent(props);
		case "blur":
			return renderBlurContent(props);
		default:
			return null;
	}
}
