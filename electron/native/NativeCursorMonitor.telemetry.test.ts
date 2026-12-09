import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileSwiftProbe, type SwiftProbe, swiftcAvailable } from "./testing/swiftProbe";

const native = (file: string) =>
	readFileSync(new URL(`./NativeCursorMonitor/${file}.swift`, import.meta.url), "utf8");

it("uses Quartz global coordinates for hit testing and restores disabled mouse taps", () => {
	expect(native("CursorAccessibility")).toContain(
		"systemWideElement, Float(point.x), Float(point.y), &element",
	);
	expect(native("CursorAccessibility")).toContain("elementAtPosition($0.location)");
	expect(native("main")).not.toContain("totalScreenHeight");
	expect(native("InputEvents")).toMatch(
		/if type == \.tapDisabledByTimeout \|\| type == \.tapDisabledByUserInput \{\s*if let mouseEventTap \{\s*CGEvent.tapEnable\(tap: mouseEventTap, enable: true\)/,
	);
});

it("routes all NativeCursorMonitor stdout writes through writeStdoutLine", () => {
	for (const file of [
		"main",
		"InputEvents",
		"ScrollEventThrottler",
		"SemanticAccessibility",
		"CursorShapes",
	]) {
		const source = native(file);
		expect(source).not.toMatch(/\bprint\(/);
		expect(source).toContain("writeStdoutLine");
	}
});

describe.skipIf(!swiftcAvailable)("native input telemetry", () => {
	let probe: SwiftProbe;
	beforeAll(async () => {
		probe = await compileSwiftProbe(
			"cursor-telemetry",
			[
				"../NativeCursorMonitor/SemanticTargetQuery.swift",
				"../NativeCursorMonitor/ScrollEventThrottler.swift",
			],
			`
import Foundation
let frame = CGRect(x: -100, y: 50, width: 100, height: 100)
func node(_ role: String, _ height: Int, _ subrole: String? = nil) -> SemanticNode {
    SemanticNode(role: role, subrole: subrole, bounds: CGRect(x: -80, y: 30, width: 100, height: height))
}
let mode = CommandLine.arguments[1]
if mode == "scroll" {
    var scroll = ScrollEventThrottler()
    print(scroll.accumulate(dx: 0, dy: 0, time: 0))
    print(scroll.accumulate(dx: -3, dy: 2, time: 10))
    print(scroll.accumulate(dx: 3, dy: 4, time: 50))
    print(scroll.flush(at: 70) ?? "nil")
    print(scroll.flush(at: 80) ?? "nil")
    var typing = TypingQuerySchedule()
    print(typing.shouldQuery(at: 0, keyCode: 55))
    print([0, 100, 800, 1400, 1500, 2300].map { typing.shouldQuery(at: $0, keyCode: 8) })
} else if mode == "stdout" {
    let group = DispatchGroup()
    for thread in 0..<4 {
        DispatchQueue.global().async(group: group) {
            for i in 0..<25 {
                writeStdoutLine("THREAD:\\(thread):\\(i):\\(String(repeating: "x", count: 40))")
            }
        }
    }
    group.wait()
} else {
    let group = node("AXGroup", Int(CommandLine.arguments[2])!)
    let parents = mode == "priority" ? [group, node("AXScrollBar", 5), node("AXWindow", 90, "AXDialog")] : [group]
    let fields = semanticFields(node: node("AXButton", 8), ancestors: parents, reference: frame,
        caret: CGRect(x: 0, y: 3, width: 0, height: 10), pid: 42, ownPid: mode == "own" ? 42 : 100)
    print(telemetryLine("SEMANTIC", fields: fields)!)
}
`,
		);
	}, 240_000);
	afterAll(() => probe?.dispose());

	function target(mode: string, percent: number) {
		return JSON.parse(probe.output([mode, String(percent)]).slice("SEMANTIC:".length));
	}

	it("flushes the final scroll window and refreshes sustained typing", () => {
		expect(probe.output(["scroll"]).trim().split("\n")).toEqual([
			"false",
			"true",
			"false",
			"SCROLL:0.00:6.00:100.00:50.0",
			"nil",
			"false",
			"[true, false, false, false, true, true]",
		]);
	});

	it("prefers a dialog over a card and retains zero-width carets and scrollbar noise", () => {
		expect(target("priority", 20)).toMatchObject({
			role: "AXButton",
			pid: 42,
			containerRole: "AXDialog",
			isNoise: true,
			caretBounds: { x: 0, y: 3, width: 0, height: 10 },
		});
	});
	it("accepts only card-sized groups, and identifies the parent process", () => {
		for (const percent of [10, 65])
			expect(target("group", percent).containerRole).toBe("AXGroup");
		for (const percent of [9, 66])
			expect(target("group", percent)).not.toHaveProperty("containerBounds");
		expect(target("own", 10).isNoise).toBe(true);
		expect(target("group", 10)).not.toHaveProperty("isNoise");
	});
	it("writes concurrent stdout lines atomically without splicing", () => {
		const lines = probe.output(["stdout"]).trim().split("\n");
		expect(lines).toHaveLength(100);
		for (const line of lines) {
			expect(line).toMatch(/^THREAD:[0-3]:\d{1,2}:x{40}$/);
		}
	});
});
