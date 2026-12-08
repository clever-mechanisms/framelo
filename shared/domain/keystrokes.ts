export type KeystrokeModifier = "shift" | "ctrl" | "alt" | "meta";

export interface KeystrokeEvent {
	timeMs: number;
	type: "down" | "up";
	code: string;
	key: string;
	modifiers: KeystrokeModifier[];
	rawCode?: number;
}
