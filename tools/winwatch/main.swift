import CoreGraphics
import Foundation
let seconds = Double(CommandLine.arguments.dropFirst().first ?? "10") ?? 10
let end = Date().addingTimeInterval(seconds)
var seen = Set<String>()
var electronWindows = 0
while Date() < end {
    if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] {
        for w in list {
            let owner = w[kCGWindowOwnerName as String] as? String ?? ""
            guard owner == "Electron" || owner == "Framelo" else { continue }
            electronWindows += 1
            let alpha = w[kCGWindowAlpha as String] as? Double ?? 1
            let layer = w[kCGWindowLayer as String] as? Int ?? 0
            if alpha > 0.01 {
                let b = w[kCGWindowBounds as String] as? [String: Double] ?? [:]
                seen.insert("\(owner) alpha=\(alpha) layer=\(layer) \(Int(b["Width"] ?? 0))x\(Int(b["Height"] ?? 0))")
            }
        }
    }
    Thread.sleep(forTimeInterval: 0.1)
}
print("electron window samples: \(electronWindows); visible (alpha>0.01): \(seen.isEmpty ? "none" : seen.sorted().joined(separator: ", "))")
