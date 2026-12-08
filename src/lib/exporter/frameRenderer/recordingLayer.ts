import type { Rectangle, Texture } from "pixi.js";
import type { SceneCompositor } from "@/lib/scene/compositor/SceneCompositor";
import { isPixelMaskAnnotation } from "@/lib/scene/frame/annotationMask";
import { isColorGradeActive } from "@/lib/scene/frame/colorGrade";
import { ColorGradePass } from "@/lib/scene/frame/colorGradePass";
import { AnnotationMaskPasses, getMaskFrameGeometry } from "@/lib/scene/frame/maskPass";
import {
	applyShadowLayerDetail,
	VIDEO_SHADOW_LAYER_PROFILES,
} from "@/lib/scene/frame/shadowProfile";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import type { FrameStyle } from "@/lib/scene/sceneSettings";
import {
	createShadowLayers,
	layoutVideoShadowLayers,
	type ShadowLayer,
	type VideoShadowLayout,
} from "./shadowLayers";
import {
	createTextureFromSource,
	type MutableVideoTextureSource,
	replaceSpriteTexture,
} from "./textureSources";

/**
 * The recording on the export stage: its video texture in the compositor's video layer, its
 * drop shadow, and the effect filters on it (annotation mask passes and the colour grade).
 */
export class RecordingLayer {
	private textureSource: MutableVideoTextureSource | null = null;
	private textureUsesStartupStaging = false;
	private shadowLayers: ShadowLayer[];
	private colorGradePass: ColorGradePass | null = null;
	private readonly maskPasses = new AnnotationMaskPasses();

	constructor(
		private readonly compositor: SceneCompositor,
		private readonly frame: FrameStyle,
		private readonly annotations: AnnotationRegion[] | undefined,
		private readonly outputWidth: number,
		outputHeight: number,
	) {
		// The shadow sits under the video layer and zooms with the camera; the device frame
		// chrome and the frame border join between them with the first frame.
		this.shadowLayers = createShadowLayers(
			compositor.cameraContainer,
			applyShadowLayerDetail(VIDEO_SHADOW_LAYER_PROFILES, frame.shadow),
			0,
		);
		compositor.setFilterArea(outputWidth, outputHeight);
	}

	/** Creates the colour grade when one is set and attaches the video filters. */
	setupEffects(): void {
		if (isColorGradeActive(this.frame.colorGrade)) {
			this.colorGradePass = new ColorGradePass();
		}

		this.syncFilters();
	}

	/** Shows `source` as the recording's frame. */
	upload(source: CanvasImageSource | VideoFrame, usesStartupStaging: boolean): void {
		const videoSprite = this.compositor.videoSprite;
		if (!videoSprite) {
			const texture = createTextureFromSource(source);
			this.compositor.attachVideo(texture);
			this.textureSource = texture.source as unknown as MutableVideoTextureSource;
			this.textureUsesStartupStaging = usesStartupStaging;
		} else if (this.textureUsesStartupStaging !== usesStartupStaging) {
			this.textureSource = replaceSpriteTexture(videoSprite, source);
			this.textureUsesStartupStaging = usesStartupStaging;
		} else if (this.textureSource) {
			this.textureSource.resource = source;
			this.textureSource.update();
		}
	}

	/** Rasterizes the shadow under `layout` (none without a layout). */
	layOutShadow(layout: VideoShadowLayout | null): void {
		layoutVideoShadowLayers(this.shadowLayers, layout, this.frame, this.outputWidth);
	}

	/** Colour grade, mask passes and blur filters for this frame's time, once the camera moved. */
	updateEffects(screen: Rectangle, timeMs: number): void {
		if (this.colorGradePass) {
			this.colorGradePass.update(this.frame.colorGrade, screen, timeMs);
		}
		if (this.annotations?.some(isPixelMaskAnnotation)) {
			this.maskPasses.sync(
				this.annotations ?? [],
				timeMs,
				getMaskFrameGeometry(screen, this.compositor.maskRect, this.compositor.camera),
			);
		}
		// After the camera set this frame's blur: idle blur filters are detached.
		this.syncFilters();
	}

	/** Adds the textures to destroy once the Pixi application is gone. */
	collectTextures(textures: Set<Texture>): void {
		for (const sprite of [
			this.compositor.videoSprite,
			...this.shadowLayers.map((layer) => layer.sprite),
		]) {
			if (sprite?.texture) textures.add(sprite.texture);
		}
	}

	/** Destroys the effect filters (before the Pixi application goes). */
	destroyEffects(): void {
		this.colorGradePass?.destroy();
		this.maskPasses.destroy();
	}

	/** Forgets the texture and the layers (their textures are destroyed by the renderer). */
	dispose(): void {
		this.textureSource = null;
		this.textureUsesStartupStaging = false;
		this.colorGradePass = null;
		this.shadowLayers = [];
	}

	private syncFilters(): void {
		this.compositor.syncVideoFilters(
			this.maskPasses.filters,
			this.colorGradePass?.filter ?? null,
		);
	}
}
