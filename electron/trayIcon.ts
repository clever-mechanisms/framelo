import { deflateSync } from "node:zlib";
import { nativeImage } from "electron";

const HEIGHT = 36;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
	for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
	return value >>> 0;
});

function chunk(type: string, data: Buffer) {
	const bytes = Buffer.alloc(12 + data.length);
	bytes.writeUInt32BE(data.length);
	bytes.write(type, 4);
	data.copy(bytes, 8);
	let crc = 0xffffffff;
	for (const byte of bytes.subarray(4, -4)) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
	bytes.writeUInt32BE(~crc >>> 0, bytes.length - 4);
	return bytes;
}

function encode(width: number, ink: (x: number, y: number) => boolean) {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width);
	header.writeUInt32BE(HEIGHT, 4);
	header[8] = 8;
	header[9] = 6; // RGBA, black with transparent background
	const stride = width * 4 + 1;
	const rows = Buffer.alloc(stride * HEIGHT);
	for (let y = 0; y < HEIGHT; y++) {
		for (let x = 0; x < width; x++) {
			if (ink(x, y)) rows[y * stride + 4 + x * 4] = 255;
		}
	}
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(rows)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

export function renderIdleTrayIconPng() {
	return encode(36, (x, y) => {
		const dx = Math.abs(x - 17.5),
			dy = Math.abs(y - 17.5);
		const corner = Math.hypot(Math.max(0, dx - 10), Math.max(0, dy - 7));
		const lens = Math.hypot(dx, dy);
		return (corner >= 2 && corner <= 5) || (lens >= 4 && lens <= 7);
	});
}

const DIGITS = [
	[14, 17, 19, 21, 25, 17, 14],
	[4, 12, 4, 4, 4, 4, 14],
	[14, 17, 1, 2, 4, 8, 31],
	[30, 1, 1, 14, 1, 1, 30],
	[2, 6, 10, 18, 31, 2, 2],
	[31, 16, 16, 30, 1, 1, 30],
	[6, 8, 16, 30, 17, 17, 14],
	[31, 1, 2, 4, 8, 8, 8],
	[14, 17, 17, 14, 17, 17, 14],
	[14, 17, 17, 15, 1, 2, 12],
];
export function formatTrayTime(seconds: number) {
	const total = Number.isFinite(seconds)
		? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(seconds)))
		: 0;
	const mmss = [Math.floor(total / 60) % 60, total % 60]
		.map((n) => String(n).padStart(2, "0"))
		.join(":");
	return total < 3600 ? mmss : Math.floor(total / 3600) + ":" + mmss;
}

function indicator(x: number, y: number, paused: boolean) {
	if (!paused) return Math.hypot(x - 13, y - 17.5) <= 6.5;
	return y >= 11 && y < 25 && ((x >= 7 && x < 12) || (x >= 15 && x < 20));
}

export function renderRecordingTimerTrayIconPng(elapsedSeconds: number, paused: boolean) {
	const time = formatTrayTime(elapsedSeconds);
	const width = time.length > 5 ? 156 : 128;
	// Reserve the same canvas even for a multi-digit hour. All cells in each image are equal.
	const cellWidth = Math.min(15, Math.floor((width - 30) / time.length));
	const left = 26 + Math.floor((width - 26 - time.length * cellWidth) / 2);
	return encode(width, (x, y) => {
		if (x < 24) return indicator(x, y, paused);
		const row = Math.floor((y - 7) / 3);
		if (row < 0 || row >= 7 || x < left) return false;
		const glyph = time[Math.floor((x - left) / cellWidth)];
		if (!glyph) return false;
		const col = Math.floor((((x - left) % cellWidth) * 6) / cellWidth);
		if (glyph === ":") return col === 2 && (row === 2 || row === 5);
		return col < 5 && Boolean(DIGITS[Number(glyph)][row] & (16 >>> col));
	});
}

function template(bytes: Buffer) {
	const image = nativeImage.createFromBuffer(bytes, { scaleFactor: 2 });
	image.setTemplateImage(true);
	return image;
}
export const createIdleTrayIcon = () => template(renderIdleTrayIconPng());
export const createRecordingTimerTrayIcon = (seconds: number, paused: boolean) =>
	template(renderRecordingTimerTrayIconPng(seconds, paused));
