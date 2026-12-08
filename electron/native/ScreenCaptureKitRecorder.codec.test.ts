import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileSwiftProbe, type SwiftProbe, swiftcAvailable } from "./testing/swiftProbe";

type Size = [number, number];
type WrittenFile = {
	canAdd: boolean;
	status: number;
	error: string | null;
	codec: string | null;
	colour?: { primaries: string; transfer: string; matrix: string };
};
type CodecReport = {
	sizes: {
		width: number;
		height: number;
		h264: boolean;
		hevc: boolean;
		chosen: string;
		encodable: { width: number; height: number; codec: string | null };
	}[];
	downscaled: (Size | null)[];
	hevcSettings: Record<string, unknown>;
	screenSettings: {
		codec: string;
		width: number;
		height: number;
		compression: Record<string, unknown>;
		colour: Record<string, string>;
	};
	screenFile: WrittenFile;
	hevcFile: WrittenFile | null;
	fragmentInterval: number;
};

const sizes: Size[] = [
	[1920, 1080],
	[3840, 2160],
	[4096, 2656],
	[4112, 2658],
	[6016, 3384],
];

const downscaleCases: Size[] = [
	[1280, 720],
	[1920, 1080],
	[3440, 1440],
	[3840, 2160],
	[4096, 4096],
	[4096, 2304],
	[4112, 2658],
	[5120, 2880],
	[5120, 2160],
	[6016, 3384],
	[7680, 2160],
	[2160, 7680],
	[4097, 3],
];

const swiftSizes = (list: Size[]) =>
	list.map(([width, height]) => `(${width}, ${height})`).join(", ");

// Compile the writer settings against the real VideoToolbox, ask it which hardware encoders
// exist at each size and write real files with the settings. A key an encoder rejects raises
// an Objective-C exception there, as in the helper. CI runners may have no hardware encoder
// at all, so the expectations follow what this machine reports. No capture APIs are used.
describe.skipIf(!swiftcAvailable)("video writer settings", () => {
	let probe: SwiftProbe | undefined;
	let report: CodecReport;
	beforeAll(async () => {
		probe = await compileSwiftProbe(
			"writer-settings",
			["WriterSettings.swift", "CaptureConfig.swift"],
			String.raw`
import AVFoundation
import VideoToolbox

func fourCC(_ type: FourCharCode) -> String {
    String(bytes: [24, 16, 8, 0].map { UInt8((type >> $0) & 0xff) }, encoding: .ascii) ?? "?"
}

/// Writes 10 frames with these settings and reads back the codec and colour tags.
func writeSample(settings: [String: Any], width: Int, height: Int, to url: URL) -> [String: Any] {
    let format = try! CMVideoFormatDescription(
        videoCodecType: CMFormatDescription.MediaSubType(rawValue: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange),
        width: width, height: height)
    let writer = try! makeCrashSafeWriter(url: url, fileType: .mp4)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings, sourceFormatHint: format)
    input.expectsMediaDataInRealTime = true
    guard writer.canAdd(input) else {
        return ["canAdd": false, "status": writer.status.rawValue, "error": NSNull(), "codec": NSNull()]
    }
    writer.add(input)
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    for frame in 0..<10 {
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, nil, &buffer)
        while !input.isReadyForMoreMediaData { usleep(1_000) }
        adaptor.append(buffer!, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: 30))
    }
    input.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
    let description = AVURLAsset(url: url).tracks(withMediaType: .video).first?.formatDescriptions.first
        .map { $0 as! CMFormatDescription }
    var result: [String: Any] = [
        "canAdd": true, "status": writer.status.rawValue,
        "error": writer.error.map { String(describing: $0) } ?? NSNull(),
        "codec": description.map { fourCC(CMFormatDescriptionGetMediaSubType($0)) } ?? NSNull(),
    ]
    if let description {
        let extensions = CMFormatDescriptionGetExtensions(description) as? [String: Any] ?? [:]
        result["colour"] = [
            "primaries": extensions[kCMFormatDescriptionExtension_ColorPrimaries as String] as? String ?? "",
            "transfer": extensions[kCMFormatDescriptionExtension_TransferFunction as String] as? String ?? "",
            "matrix": extensions[kCMFormatDescriptionExtension_YCbCrMatrix as String] as? String ?? "",
        ]
    }
    return result
}

/// Writes 5 s of frames to a crash-safe writer and exits without finishing the file,
/// as a killed helper would.
func writeUnfinished(to url: URL) -> Never {
    let writer = try! makeCrashSafeWriter(url: url, fileType: .mp4)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: videoOutputSettings(
        width: 320, height: 240, fps: 30, quality: constantQualityEncodingLevel, bitrateScale: 1))
    input.expectsMediaDataInRealTime = true
    writer.add(input)
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    for frame in 0..<150 {
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(nil, 320, 240, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, nil, &buffer)
        while !input.isReadyForMoreMediaData { usleep(1_000) }
        adaptor.append(buffer!, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: 30))
    }
    sleep(1)
    exit(0)
}

let arguments = CommandLine.arguments
if arguments[1] == "unfinished" {
    writeUnfinished(to: URL(fileURLWithPath: arguments[2]))
}
let directory = arguments[1]

let sizes = [${swiftSizes(sizes)}].map { size -> [String: Any] in
    let encodable = encodableCaptureSize(width: size.0, height: size.1)
    return [
        "width": size.0,
        "height": size.1,
        "h264": hardwareVideoEncoderAvailable(kCMVideoCodecType_H264, width: size.0, height: size.1),
        "hevc": hardwareVideoEncoderAvailable(kCMVideoCodecType_HEVC, width: size.0, height: size.1),
        "chosen": preferredVideoCodec(width: size.0, height: size.1).rawValue,
        "encodable": [
            "width": encodable.width, "height": encodable.height,
            "codec": encodable.hardwareCodec?.rawValue ?? NSNull(),
        ] as [String: Any],
    ]
}
let downscaled: [Any] = [${swiftSizes(downscaleCases)}].map { size in
    gpuCompatibleCaptureSize(width: size.0, height: size.1, maxDimension: h264MaxDimension)
        .map { [$0.width, $0.height] as Any } ?? NSNull()
}

let h264Settings: [String: Any] = [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: 4112,
    AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: 25_000_000,
        AVVideoMaxKeyFrameIntervalKey: 30,
        AVVideoH264EntropyModeKey: AVVideoH264EntropyModeCABAC,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
    ],
]
var hevc = hevcVideoSettings(from: h264Settings)
hevc[AVVideoCodecKey] = (hevc[AVVideoCodecKey] as! AVVideoCodecType).rawValue

let screen = videoOutputSettings(width: 1920, height: 1080, fps: 30, quality: 0.6, bitrateScale: 1)
let screenReport: [String: Any] = [
    "codec": (screen[AVVideoCodecKey] as! AVVideoCodecType).rawValue,
    "width": screen[AVVideoWidthKey]!,
    "height": screen[AVVideoHeightKey]!,
    "compression": screen[AVVideoCompressionPropertiesKey]!,
    "colour": screen[AVVideoColorPropertiesKey]!,
]
let screenFile = writeSample(
    settings: videoOutputSettings(width: 1280, height: 720, fps: 60, quality: constantQualityEncodingLevel, bitrateScale: 1),
    width: 1280, height: 720, to: URL(fileURLWithPath: directory + "/screen.mp4"))

// The real assistant settings at 4112x2658, switched to HEVC, as startCapture would.
func hevcFile() -> Any {
    guard hardwareVideoEncoderAvailable(kCMVideoCodecType_HEVC, width: 4112, height: 2658) else { return NSNull() }
    let assistant = AVOutputSettingsAssistant(preset: .preset3840x2160)!
    assistant.sourceVideoFormat = try! CMVideoFormatDescription(
        videoCodecType: CMFormatDescription.MediaSubType(rawValue: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange),
        width: 4112, height: 2658)
    var settings = assistant.videoSettings!
    settings[AVVideoWidthKey] = 4112
    settings[AVVideoHeightKey] = 2658
    return writeSample(settings: hevcVideoSettings(from: settings), width: 4112, height: 2658,
                       to: URL(fileURLWithPath: directory + "/hevc.mp4"))
}

let fragmentWriter = try! makeCrashSafeWriter(url: URL(fileURLWithPath: directory + "/interval.mp4"), fileType: .mp4)
let report: [String: Any] = [
    "sizes": sizes, "downscaled": downscaled, "hevcSettings": hevc,
    "screenSettings": screenReport, "screenFile": screenFile, "hevcFile": hevcFile(),
    "fragmentInterval": fragmentWriter.movieFragmentInterval.seconds,
]
print(String(data: try! JSONSerialization.data(withJSONObject: report), encoding: .utf8)!)
`,
		);
		report = JSON.parse(probe.output([probe.directory]));
	}, 300_000);
	afterAll(() => probe?.dispose());

	// This restates the rule; what it checks is that the probe runs and gives a codec per size.
	it("keeps H.264 where its hardware encoder works, else uses hardware HEVC", () => {
		for (const size of report.sizes) {
			const expected = size.h264 ? "avc1" : size.hevc ? "hvc1" : "avc1";
			expect(size.chosen, `${size.width}x${size.height}`).toBe(expected);
		}
	});

	it("downscales only when no hardware encoder takes the full size", () => {
		for (const size of report.sizes) {
			const label = `${size.width}x${size.height}`;
			if (size.h264 || size.hevc) {
				expect(size.encodable, label).toEqual({
					width: size.width,
					height: size.height,
					codec: size.h264 ? "avc1" : "hvc1",
				});
			} else if (Math.max(size.width, size.height) > 4096) {
				expect(Math.max(size.encodable.width, size.encodable.height), label).toBe(4096);
			}
		}
	});

	it("leaves sizes within 4096 px alone", () => {
		downscaleCases.forEach(([width, height], index) => {
			if (width <= 4096 && height <= 4096) {
				expect(report.downscaled[index], `${width}x${height}`).toBeNull();
			}
		});
	});

	it("fits larger sizes within 4096 px at an even size and the same aspect ratio", () => {
		downscaleCases.forEach(([width, height], index) => {
			if (width <= 4096 && height <= 4096) return;
			const result = report.downscaled[index];
			expect(result, `${width}x${height}`).not.toBeNull();
			const [outWidth, outHeight] = result as Size;
			expect(Math.max(outWidth, outHeight)).toBe(4096);
			expect(outWidth % 2).toBe(0);
			expect(outHeight % 2).toBe(0);
			expect(outHeight).toBeGreaterThanOrEqual(2);
			if (Math.min(width, height) > 100) {
				expect(Math.abs(outWidth / outHeight - width / height)).toBeLessThan(0.01);
			}
		});
		const at = (w: number, h: number) =>
			report.downscaled[downscaleCases.findIndex(([cw, ch]) => cw === w && ch === h)];
		expect(at(5120, 2880)).toEqual([4096, 2304]);
		expect(at(6016, 3384)).toEqual([4096, 2304]);
	});

	it("keeps the H.264 bit rate and key frame interval when switching to HEVC", () => {
		expect(report.hevcSettings).toEqual({
			AVVideoCodecKey: "hvc1",
			AVVideoWidthKey: 4112,
			AVVideoCompressionPropertiesKey: {
				AverageBitRate: 25_000_000,
				MaxKeyFrameInterval: 30,
				ProfileLevel: "HEVC_Main_AutoLevel",
			},
		});
	});

	it("records H.264 without B-frames, a key frame every 60 frames or 2 s, at constant quality where supported", () => {
		const { codec, width, height, compression } = report.screenSettings;
		expect({ codec, width, height }).toEqual({ codec: "avc1", width: 1920, height: 1080 });
		expect(compression).toMatchObject({
			AllowFrameReordering: false,
			MaxKeyFrameInterval: 60,
			MaxKeyFrameIntervalDuration: 2,
			ExpectedFrameRate: 30,
			H264EntropyMode: "CABAC",
		});
		if ("Quality" in compression) {
			expect(compression.Quality).toBe(0.6);
			expect(compression).not.toHaveProperty("AverageBitRate");
		} else {
			expect(compression.AverageBitRate).toBe(Math.trunc(1920 * 1080 * 30 * 0.08));
		}
		if (process.arch === "arm64") expect(compression.Quality).toBe(0.6);
	});

	it("writes a playable H.264 screen file tagged BT.709", () => {
		expect(report.screenSettings.colour).toEqual({
			ColorPrimaries: "ITU_R_709_2",
			TransferFunction: "ITU_R_709_2",
			YCbCrMatrix: "ITU_R_709_2",
		});
		expect(report.screenFile).toEqual({
			canAdd: true,
			status: 2,
			error: null,
			codec: "avc1",
			colour: { primaries: "ITU_R_709_2", transfer: "ITU_R_709_2", matrix: "ITU_R_709_2" },
		});
	});

	it("writes a playable HEVC file from the real H.264 preset at 4112x2658", () => {
		if (report.hevcFile === null) {
			// No hardware HEVC encoder on this machine (e.g. a CI VM): nothing to write.
			return;
		}
		expect(report.hevcFile).toMatchObject({
			canAdd: true,
			status: 2,
			error: null,
			codec: "hvc1",
		});
	});

	it("gives capture files a movie fragment every 2 s, so a killed helper leaves a readable file", () => {
		expect(report.fragmentInterval).toBe(2);
		const file = join(probe!.directory, "unfinished.mp4");
		probe!.output(["unfinished", file]);
		const bytes = readFileSync(file).toString("latin1");
		expect(bytes).toContain("moov");
		expect(bytes).toContain("moof");
	});
});
