export async function acquireBrowserScreenCapture({
	request,
	audio,
	onAudioFallback,
}: {
	request: (audio: boolean) => Promise<MediaStream>;
	audio: boolean;
	onAudioFallback: () => void;
}): Promise<MediaStream> {
	try {
		return await request(audio);
	} catch (error) {
		if (!audio) throw error;
		onAudioFallback();
		return request(false);
	}
}
