import fs from "node:fs/promises";

/**
 * The comment the macOS capture helper writes into a recording whose own audio track holds
 * only the microphone (system audio off: no sidecar is written then). Kept in sync with
 * `inlineAudioMetadata` in electron/native/ScreenCaptureKitRecorder/WriterSettings.swift.
 */
export const INLINE_MICROPHONE_AUDIO_COMMENT = "framelo:inline-audio=microphone";

/** `udta` holds a few small tags; anything larger is not ours. */
const MAX_USER_DATA_BYTES = 1024 * 1024;

type BoxHeader = { type: string; start: number; contentStart: number; end: number };

async function readBoxHeader(
	handle: fs.FileHandle,
	offset: number,
	end: number,
): Promise<BoxHeader | null> {
	if (offset + 8 > end) return null;
	const header = Buffer.alloc(16);
	const { bytesRead } = await handle.read(header, 0, 16, offset);
	if (bytesRead < 8) return null;
	let size = header.readUInt32BE(0);
	let headerSize = 8;
	if (size === 1) {
		if (bytesRead < 16) return null;
		size = Number(header.readBigUInt64BE(8));
		headerSize = 16;
	} else if (size === 0) {
		size = end - offset;
	}
	if (size < headerSize || offset + size > end) return null;
	return {
		type: header.toString("latin1", 4, 8),
		start: offset,
		contentStart: offset + headerSize,
		end: offset + size,
	};
}

async function findBox(
	handle: fs.FileHandle,
	start: number,
	end: number,
	type: string,
): Promise<BoxHeader | null> {
	for (let offset = start; ; ) {
		const box = await readBoxHeader(handle, offset, end);
		if (!box) return null;
		if (box.type === type) return box;
		offset = box.end;
	}
}

function findChild(buffer: Buffer, start: number, end: number, type: string) {
	for (let offset = start; offset + 8 <= end; ) {
		const size = buffer.readUInt32BE(offset);
		if (size < 8 || offset + size > end) return null;
		if (buffer.toString("latin1", offset + 4, offset + 8) === type) {
			return { contentStart: offset + 8, end: offset + size };
		}
		offset += size;
	}
	return null;
}

/** The iTunes-style (`moov/udta/meta/ilst/©cmt`) or ISO user-data (`moov/udta/©cmt`) comment, or null. */
function readComment(userData: Buffer): string | null {
	const meta = findChild(userData, 0, userData.length, "meta");
	// `meta` is a full box: version and flags precede its children.
	const list = meta && findChild(userData, meta.contentStart + 4, meta.end, "ilst");
	const comment = list && findChild(userData, list.contentStart, list.end, "©cmt");
	const data = comment && findChild(userData, comment.contentStart, comment.end, "data");
	// `data`: type indicator and locale (4 bytes each), then the UTF-8 value.
	if (data && data.contentStart + 8 <= data.end) {
		return userData.toString("utf8", data.contentStart + 8, data.end);
	}
	const direct = findChild(userData, 0, userData.length, "©cmt");
	if (direct && direct.contentStart <= direct.end) {
		return userData.toString("utf8", direct.contentStart, direct.end);
	}
	return null;
}

/**
 * Whether the recording's own audio track is the microphone alone (a native macOS recording
 * made without system audio). Reads box headers and the movie's small `udta` box only, so it
 * costs about a millisecond and decodes nothing. False for anything it cannot vouch for.
 */
export async function hasInlineMicrophoneAudio(videoPath: string): Promise<boolean> {
	let handle: fs.FileHandle;
	try {
		handle = await fs.open(videoPath, "r");
	} catch {
		return false;
	}
	try {
		const { size } = await handle.stat();
		const movie = await findBox(handle, 0, size, "moov");
		const userData = movie && (await findBox(handle, movie.contentStart, movie.end, "udta"));
		if (!userData || userData.end - userData.contentStart > MAX_USER_DATA_BYTES) return false;
		const content = Buffer.alloc(userData.end - userData.contentStart);
		await handle.read(content, 0, content.length, userData.contentStart);
		return readComment(content) === INLINE_MICROPHONE_AUDIO_COMMENT;
	} catch {
		return false;
	} finally {
		await handle.close();
	}
}
