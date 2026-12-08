import { parseLocalMediaUrl } from "@/lib/localMediaUrl";

export function getAudioResourceVersionKey(resource: string, version = 0): string {
	const safeVersion = Number.isFinite(version) ? Math.max(0, Math.trunc(version)) : 0;
	return `${resource}::framelo-audio-v${safeVersion}`;
}

export function getAudioResourceCacheScope(resourceUrl: string): string {
	const url = parseLocalMediaUrl(resourceUrl);
	if (!url) {
		return resourceUrl;
	}

	url.searchParams.delete("frameloAudioVersion");
	return url.href;
}

export function getVersionedAudioResourceUrl(resourceUrl: string, version = 0): string {
	const safeVersion = Number.isFinite(version) ? Math.max(0, Math.trunc(version)) : 0;
	if (safeVersion === 0) {
		return resourceUrl;
	}

	const url = parseLocalMediaUrl(resourceUrl);
	if (!url) {
		return resourceUrl;
	}

	url.searchParams.set("frameloAudioVersion", String(safeVersion));
	return url.href;
}

export function isAudioResourceLoadCurrent(
	resources: ReadonlyMap<string, string>,
	resource: string,
	expectedKey: string,
): boolean {
	return resources.get(resource) === expectedKey;
}
