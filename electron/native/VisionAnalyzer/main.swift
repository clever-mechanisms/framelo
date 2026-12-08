import Foundation

let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]

func writeError(_ message: String) {
	if let data = try? encoder.encode(["error": message]) {
		FileHandle.standardError.write(data + Data([10]))
	}
}

do {
	let options = try Options(Array(CommandLine.arguments.dropFirst()))
	let frames = options.paths.map { path in autoreleasepool { analyze(path, options) } }
	FileHandle.standardOutput.write(try encoder.encode(Analysis(frames: frames)) + Data([10]))
	if frames.allSatisfy({ $0.error != nil }) {
		writeError("All frames failed analysis.")
		exit(1)
	}
} catch {
	writeError(error.localizedDescription)
	exit(2)
}
