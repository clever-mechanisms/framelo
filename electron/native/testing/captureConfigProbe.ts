import { compileSwiftProbe, type SwiftProbe } from "./swiftProbe";

const main = `
import CoreGraphics
import Foundation

func rect(_ frame: CGRect?) -> Any {
    frame.map { [$0.minX, $0.minY, $0.width, $0.height] } ?? NSNull()
}

func run(_ arguments: [String]) -> String {
    switch arguments[0] {
    case "config":
        let config = try! JSONDecoder().decode(CaptureConfig.self, from: Data(arguments[1].utf8))
        let resolved: [String: Any] = [
            "fps": config.resolvedFPS,
            "quality": config.resolvedVideoQuality,
            "bitrateScale": config.resolvedBitrateScale,
            "window": rect(config.visibleWindowFrame),
            "region": rect(config.regionFrame),
            "specificMicrophone": config.requestsSpecificMicrophone,
        ]
        return String(data: try! JSONSerialization.data(withJSONObject: resolved), encoding: .utf8)!
    case "roundtrip":
        let config = try! JSONDecoder().decode(CaptureConfig.self, from: Data(arguments[1].utf8))
        return String(data: try! JSONEncoder().encode(config), encoding: .utf8)!
    case "undecorated":
        return MicrophoneMatching.undecoratedMicrophoneName(forLabel: arguments[1]) ?? "<none>"
    default:
        return MicrophoneMatching.matchMicrophoneDeviceID(
            label: arguments[1],
            deviceId: arguments[2],
            devices: [
                (name: "Shure MV7", uniqueID: "usb-mv7"),
                (name: "MacBook Pro Microphone", uniqueID: "built-in"),
                (name: "Foo", uniqueID: "foo"),
                (name: "Foo (Pro)", uniqueID: "foo-pro"),
                (name: "Twin Mic", uniqueID: "twin-1"),
                (name: "Twin Mic", uniqueID: "twin-2"),
                (name: "Twin", uniqueID: "twin"),
                (name: "Twin (Studio)", uniqueID: "studio-1"),
                (name: "Twin (Studio)", uniqueID: "studio-2"),
            ]
        ) ?? "<none>"
    }
}
print(run(Array(CommandLine.arguments.dropFirst())))
`;

/**
 * The helper's `CaptureConfig.swift` with a `main` that decodes a config (`config <json>`
 * prints the resolved values, `roundtrip <json>` the decoded config encoded again) or
 * matches a microphone (`undecorated <label>`, `match <label> <deviceId>`) against a fixed
 * device list. Nothing here touches a real device.
 */
export function compileCaptureConfigProbe(): Promise<SwiftProbe> {
	return compileSwiftProbe("capture-config", ["CaptureConfig.swift"], main);
}
