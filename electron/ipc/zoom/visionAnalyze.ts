import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import type {
	VisionAnalyzeRequest,
	VisionAnalyzeResult,
	VisionFrameAnalysis,
	VisionFrameInput,
	VisionRectangle,
	VisionTextBlock,
} from "../../../shared/ipc/contract/vision";
import { assertNativeHelperAllowed } from "../../e2eGuard";
import { getPrebundledNativeHelperPath } from "../paths/binaries";

const binaryName = "framelo-vision-analyzer";
const jobs = new Map<string, AbortController>();
let resolvingBinary: Promise<string> | undefined;

async function executableMtime(file: string) {
	try {
		await fs.access(file, constants.X_OK);
		const stat = await fs.stat(file);
		return stat.isFile() ? stat.mtimeMs : -Infinity;
	} catch {
		return -Infinity;
	}
}

async function locateBinary() {
	assertNativeHelperAllowed("Apple Vision analyzer");
	const bundled = getPrebundledNativeHelperPath(binaryName);
	const bundledTime = await executableMtime(bundled);
	if (app.isPackaged) {
		if (!Number.isFinite(bundledTime))
			throw new Error("Apple Vision analyzer is missing from this build.");
		return bundled;
	}
	const dir = path.join(app.getAppPath(), "electron", "native", "VisionAnalyzer");
	const sources = (await fs.readdir(dir))
		.filter((name) => name.endsWith(".swift"))
		.sort()
		.map((name) => path.join(dir, name));
	const stats = await Promise.all([dir, ...sources].map((file) => fs.stat(file)));
	const newest = Math.max(...stats.map((stat) => stat.mtimeMs));
	if (bundledTime >= newest) return bundled;
	const output = path.join(app.getPath("userData"), "native-tools", binaryName);
	if ((await executableMtime(output)) >= newest) return output;
	await fs.mkdir(path.dirname(output), { recursive: true });
	const temp = output + "-" + randomUUID();
	try {
		const arch = process.arch === "arm64" ? "arm64" : "x86_64";
		await promisify(execFile)(
			"/usr/bin/xcrun",
			["swiftc", "-O", "-wmo", "-target", arch + "-apple-macos14.0", ...sources, "-o", temp],
			{ timeout: 120000 },
		);
		await fs.rename(temp, output);
		return output;
	} finally {
		await fs.rm(temp, { force: true });
	}
}

export function resolveVisionAnalyzerBinaryPath() {
	resolvingBinary ??= locateBinary().finally(() => {
		resolvingBinary = undefined;
	});
	return resolvingBinary;
}

function bounded(value: unknown, min: number, max: number, fallback: number) {
	return typeof value === "number" && Number.isFinite(value)
		? Math.min(max, Math.max(min, value))
		: fallback;
}

function argumentsFor(request: VisionAnalyzeRequest, paths: string[]) {
	return [
		...(request.fast ? ["--fast"] : []),
		"--max-rects",
		String(Math.trunc(bounded(request.maxRects, 0, 64, 12))),
		"--max-text",
		String(Math.trunc(bounded(request.maxText, 0, 500, 120))),
		"--min-confidence",
		String(bounded(request.minConfidence, 0, 1, 0.3)),
		"--",
		...paths,
	];
}

function runHelper(binary: string, args: string[], signal: AbortSignal) {
	signal.throwIfAborted();
	return new Promise<{ stdout: string; error?: string; code: number | string | null }>(
		(resolve) => {
			let escalation: NodeJS.Timeout | undefined;
			const child = execFile(
				binary,
				args,
				{ encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
				(err, stdout, stderr) => {
					clearTimeout(escalation);
					signal.removeEventListener("abort", stop);
					resolve({
						stdout,
						code: err ? (err.code ?? null) : 0,
						error: stderr.trim() || err?.message,
					});
				},
			);
			function stop() {
				child.kill("SIGTERM");
				escalation = setTimeout(() => child.kill("SIGKILL"), 150);
			}
			signal.addEventListener("abort", stop, { once: true });
		},
	);
}

const maxImageBytes = 16 * 1024 * 1024;

function imagePayload(frame: VisionFrameInput) {
	if (frame.imageDataUrl !== undefined) {
		if (
			typeof frame.imageDataUrl !== "string" ||
			frame.imageDataUrl.length > (maxImageBytes * 4) / 3 + 32
		)
			throw new Error("Invalid image data URL.");
		const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
			frame.imageDataUrl,
		);
		if (!match || match[2].length % 4 !== 0) throw new Error("Expected a base64 PNG or JPEG.");
		return { data: Buffer.from(match[2], "base64"), extension: match[1] };
	}
	const bytes: unknown = frame.imageBytes;
	if (bytes === undefined) return null;
	if (!(bytes instanceof Uint8Array || bytes instanceof ArrayBuffer))
		throw new Error("Invalid image bytes.");
	const data = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
	return { data, extension: frame.mimeType === "image/jpeg" ? "jpeg" : "png" };
}

type ResolveFile = (file: string) => Promise<string | null>;

async function prepareFrame(
	frame: VisionFrameInput,
	dir: string,
	index: number,
	resolveFile: ResolveFile,
	signal: AbortSignal,
) {
	signal.throwIfAborted();
	if (!Number.isFinite(frame?.timeMs)) throw new Error("Expected a finite frame timestamp.");
	const image = imagePayload(frame);
	if (image) {
		if (!image.data.length || image.data.length > maxImageBytes)
			throw new Error("Invalid image size.");
		const file = path.join(dir, index + "." + image.extension);
		await fs.writeFile(file, image.data, { signal });
		return file;
	}
	if (!frame.filePath) throw new Error("Expected an image or file path.");
	const file = await untilAborted(resolveFile(frame.filePath), signal);
	if (!file || !(await fs.stat(file)).isFile()) throw new Error("Invalid image path.");
	await fs.access(file, constants.R_OK);
	return file;
}

function rectangle(block: VisionRectangle): VisionRectangle {
	const rect = block.rect;
	const x = bounded(rect.x, 0, 1, 0);
	const y = bounded(rect.y, 0, 1, 0);
	return {
		confidence: bounded(block.confidence, 0, 1, 0),
		rect: {
			x,
			y,
			width: bounded(rect.width, 0, 1 - x, 0),
			height: bounded(rect.height, 0, 1 - y, 0),
		},
	};
}

function parseFrames(stdout: string, inputs: VisionFrameInput[]): VisionFrameAnalysis[] {
	const parsed = JSON.parse(stdout);
	if (
		parsed.version !== 1 ||
		!Array.isArray(parsed.frames) ||
		parsed.frames.length !== inputs.length
	)
		throw new Error("Unexpected Vision response.");
	return inputs.map(({ id, timeMs }, index) => {
		const frame = parsed.frames[index];
		if (!Number.isFinite(frame.width) || !Number.isFinite(frame.height))
			throw new Error("Invalid frame dimensions.");
		return {
			id,
			timeMs,
			width: Math.max(0, frame.width),
			height: Math.max(0, frame.height),
			error: typeof frame.error === "string" ? frame.error : undefined,
			rectangles: frame.rectangles.map(rectangle),
			textBlocks: frame.textBlocks
				.filter((b: VisionTextBlock) => typeof b.text === "string" && b.text.trim())
				.map((b: VisionTextBlock) => ({ ...rectangle(b), text: b.text })),
		};
	});
}

type Reason = NonNullable<VisionAnalyzeResult["reason"]>;

function failure(reason: Reason, error: unknown): VisionAnalyzeResult {
	return {
		success: false,
		available: !["unsupported-platform", "binary-unavailable"].includes(reason),
		frames: [],
		reason,
		error: String(error),
		...(reason === "canceled" && { canceled: true }),
	};
}

interface Dependencies {
	platform?: NodeJS.Platform;
	resolveBinary?: () => Promise<string>;
	resolveFile?: ResolveFile;
	run?: typeof runHelper;
}

async function untilAborted<T>(work: Promise<T>, signal: AbortSignal) {
	signal.throwIfAborted();
	let abort!: () => void;
	try {
		return await Promise.race([
			work,
			new Promise<never>((_, reject) => {
				abort = () => reject(signal.reason);
				signal.addEventListener("abort", abort, { once: true });
			}),
		]);
	} finally {
		signal.removeEventListener("abort", abort);
	}
}

async function analyze(request: VisionAnalyzeRequest, deps: Dependencies, signal: AbortSignal) {
	let binary: string;
	try {
		binary = await untilAborted(
			(deps.resolveBinary ?? resolveVisionAnalyzerBinaryPath)(),
			signal,
		);
	} catch (error) {
		return failure("binary-unavailable", error);
	}
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-vision-"));
	try {
		const paths: string[] = [];
		try {
			for (const [index, frame] of request.frames.entries()) {
				paths.push(
					await prepareFrame(frame, dir, index, deps.resolveFile ?? fs.realpath, signal),
				);
			}
		} catch (error) {
			return failure("invalid-input", error);
		}
		const output = await (deps.run ?? runHelper)(binary, argumentsFor(request, paths), signal);
		signal.throwIfAborted();
		if (output.code === "ENOENT" || output.code === "EACCES")
			return failure("binary-unavailable", output.error);
		if (output.code !== 0 && output.code !== 1) return failure("failed", output.error);
		const frames = parseFrames(output.stdout, request.frames);
		if (output.code !== 0) return { ...failure("failed", output.error), frames };
		return { success: true, available: true, frames };
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

export async function analyzeVisionFrames(
	request: VisionAnalyzeRequest,
	deps: Dependencies = {},
): Promise<VisionAnalyzeResult> {
	if ((deps.platform ?? process.platform) !== "darwin")
		return failure("unsupported-platform", "Apple Vision analysis requires macOS 14 or later.");
	if (!Array.isArray(request?.frames) || !request.frames.length || request.frames.length > 24)
		return failure("invalid-input", "Provide 1 to 24 frames.");
	const id = request.requestId ?? randomUUID();
	if (jobs.has(id)) return failure("invalid-input", "Duplicate request ID.");
	if (jobs.size >= 2) return failure("failed", "Apple Vision analyzer is busy.");
	const controller = new AbortController();
	jobs.set(id, controller);
	const timeout = setTimeout(
		() => controller.abort("timeout"),
		bounded(request.timeoutMs, 1000, 30000, 10000),
	);
	try {
		const result = await analyze(request, deps, controller.signal).catch((error) =>
			failure("failed", error),
		);
		const reason = controller.signal.reason;
		return controller.signal.aborted ? failure(reason, reason) : result;
	} finally {
		clearTimeout(timeout);
		jobs.delete(id);
	}
}

export function cancelVisionAnalysis(requestId: string) {
	const controller = jobs.get(requestId);
	controller?.abort("canceled");
	return { success: true, canceled: !!controller };
}
