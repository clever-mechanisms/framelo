import type { EditTimeline } from "./editTimeline";

/** The region kinds whose ids the editor allocates (`<kind>-<n>`, persisted with the project). */
export type EditorIdKind = "zoom" | "clip" | "audio" | "annotation";

/** The region lists `EditorIds.syncFrom` reads; a missing list leaves its counter alone. */
export type EditorIdSource = Partial<
	Pick<EditTimeline, "zoomRegions" | "clipRegions" | "audioRegions" | "annotationRegions">
>;

const REGIONS_OF_KIND = {
	zoom: "zoomRegions",
	clip: "clipRegions",
	audio: "audioRegions",
	annotation: "annotationRegions",
} as const satisfies Record<EditorIdKind, keyof EditorIdSource>;

/** One more than the largest `<prefix>-<n>` among `ids` (1 when none matches). */
export function deriveNextId(prefix: string, ids: string[]): number {
	const pattern = new RegExp(String.raw`^${prefix}-(\d+)$`);
	const max = ids.reduce((acc, id) => {
		const match = pattern.exec(id);
		if (!match) return acc;
		const value = Number(match[1]);
		return Number.isFinite(value) ? Math.max(acc, value) : acc;
	}, 0);
	return max + 1;
}

/**
 * The editor's id allocator: the next `<kind>-<n>` id per region kind and the next annotation
 * stacking order. Counters start at 1, `syncFrom` moves them past a loaded or restored timeline
 * (project load, undo/redo) and `reset` starts a new source over.
 */
export class EditorIds {
	private readonly counters: Record<EditorIdKind, number> = {
		zoom: 1,
		clip: 1,
		audio: 1,
		annotation: 1,
	};
	private annotationZIndex = 1;

	/** A new id of `kind` (`zoom-3`); each call allocates the next one. */
	next(kind: EditorIdKind): string {
		return `${kind}-${this.counters[kind]++}`;
	}

	/** The stacking order of a new annotation, above every annotation allocated so far. */
	nextAnnotationZIndex(): number {
		return this.annotationZIndex++;
	}

	/** Moves the counters past the regions `source` holds; kinds it leaves out keep counting. */
	syncFrom(source: EditorIdSource): void {
		this.moveCounters(source, (_current, past) => past);
		if (source.annotationRegions)
			this.annotationZIndex =
				source.annotationRegions.reduce((max, region) => Math.max(max, region.zIndex), 0) +
				1;
	}

	/** Moves the counters past the regions `source` holds, never back: ids stay unique. */
	countPast(source: EditorIdSource): void {
		this.moveCounters(source, Math.max);
	}

	private moveCounters(
		source: EditorIdSource,
		choose: (current: number, past: number) => number,
	): void {
		for (const kind of Object.keys(REGIONS_OF_KIND) as EditorIdKind[]) {
			const regions = source[REGIONS_OF_KIND[kind]];
			if (regions)
				this.counters[kind] = choose(
					this.counters[kind],
					deriveNextId(
						kind,
						regions.map(({ id }) => id),
					),
				);
		}
	}

	/** Starts every counter over, for a new source. */
	reset(): void {
		for (const kind of Object.keys(this.counters) as EditorIdKind[]) this.counters[kind] = 1;
		this.annotationZIndex = 1;
	}
}
