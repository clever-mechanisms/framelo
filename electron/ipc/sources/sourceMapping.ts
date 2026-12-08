export function getScreenSourceIdForDisplay({
	displayId,
	matchedSourceId,
}: {
	displayId: string;
	matchedSourceId?: string | null;
}) {
	return matchedSourceId || `screen:fallback:${displayId}`;
}

export async function resolveDisplayMediaSource({
	selectedSourceId,
	getSources,
}: {
	selectedSourceId: string | null | undefined;
	getSources: () => Promise<Array<{ id: string; name: string }>>;
}): Promise<{ id: string; name: string } | null> {
	if (!selectedSourceId) return null;
	const source = (await getSources()).find((source) => source.id === selectedSourceId);
	// A vanished source must never silently become a different window or the whole screen.
	return source ? { id: source.id, name: source.name } : null;
}
