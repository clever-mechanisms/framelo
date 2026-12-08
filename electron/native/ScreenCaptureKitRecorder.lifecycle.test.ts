import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileSwiftProbe, type SwiftProbe, swiftcAvailable } from "./testing/swiftProbe";

// Exercise the production service and stdin reader in a real Swift process.
// Only the device backend is simulated: CI must not request screen/mic access.
describe.skipIf(!swiftcAvailable)("recorder process lifecycle", () => {
	let probe: SwiftProbe | undefined;
	beforeAll(async () => {
		probe = await compileSwiftProbe(
			"lifecycle",
			["RecorderService.swift"],
			`
import Foundation
final class ScreenCaptureRecorder {
    var output = ""
    func startCapture(configJSON: String) async throws {
        try await Task.sleep(nanoseconds: 50_000_000)
        if configJSON == "fail" { throw NSError(domain: "startup", code: 1) }
        output = configJSON
        try "recording".write(toFile: output, atomically: true, encoding: .utf8)
    }
    func stopCapture() async throws -> String {
        print("BACKEND_STOP")
        fflush(stdout)
        if output.isEmpty { throw NSError(domain: "inactive", code: 2) }
        try "finalized".write(toFile: output, atomically: true, encoding: .utf8)
        return output
    }
    var pauses = 0
    func pauseCapture() async -> Bool {
        pauses += 1
        if pauses > expectedPauses { drained.signal(); return false }
        return true
    }
    func resumeCapture() async -> Bool { true }
}
// The pause after the ones sent on stdin marks the end of the serialized operations.
let expectedPauses = Int(CommandLine.arguments[2])!
let drained = DispatchSemaphore(value: 0)
let commandsFinished = DispatchSemaphore(value: 0)
let service = RecorderService()
service.start(configJSON: CommandLine.arguments[1])
DispatchQueue.global(qos: .utility).async {
    readCommands(into: service)
    service.pause()
    drained.wait()
    commandsFinished.signal()
}
let success = service.waitUntilFinished()
// Wait for the reader to enqueue stop AND for the serialized operations to finish.
commandsFinished.wait()
exit(success ? 0 : 1)
`,
		);
	}, 240_000);
	afterAll(() => probe?.dispose());

	/** Runs the helper with this stdin; it is told how many pauses the reader will pass on. */
	const runWith = (output: string, input: string) => {
		const read = input.toLowerCase().split("\n");
		const stop = read.indexOf("stop");
		const pauses = (stop === -1 ? read : read.slice(0, stop)).filter(
			(line) => line === "pause",
		);
		return probe!.run([output, String(pauses.length)], { input, timeout: 5_000 });
	};

	it.each([
		"",
		"stop\n",
		"pause\nresume\n",
		"stop\nstop\n",
		"PAUSE\nstop\npause\n",
	])("finalizes once with stdin %j", (input) => {
		const output = join(probe!.directory, "recording");
		const result = runWith(output, input);
		expect(result.status, result.stderr).toBe(0);
		expect(result.stdout.match(/BACKEND_STOP/g)).toHaveLength(1);
		expect(readFileSync(output, "utf8")).toBe("finalized");
	});

	it("reports pause and resume, and the output path once stopped", () => {
		const output = join(probe!.directory, "paused");
		const result = runWith(output, "pause\nresume\nstop\n");
		expect(result.stdout.split("\n").filter(Boolean)).toEqual([
			"Recording paused",
			"Recording resumed",
			"BACKEND_STOP",
			`Recording stopped. Output path: ${output}`,
		]);
	});

	it.each(["", "stop\n"])("exits cleanly after failed startup with stdin %j", (input) => {
		const result = runWith("fail", input);
		expect(result.signal, result.stderr).toBeNull();
		expect(result.status, result.stderr).toBe(1);
		expect(result.stderr).toContain("Error starting capture");
		expect(result.stdout).not.toContain("BACKEND_STOP");
	});
});
