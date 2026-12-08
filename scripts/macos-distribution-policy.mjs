const TEAM_ID_PATTERN = /^[A-Z0-9]{10}$/;

const MACH_O_MAGIC_NUMBERS = new Set([
	0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xcafebabf, 0xbebafeca, 0xbfbafeca,
]);

const REQUIRED_MACOS_ENTITLEMENTS = Object.freeze([
	"com.apple.security.cs.allow-jit",
	"com.apple.security.cs.allow-unsigned-executable-memory",
	"com.apple.security.cs.disable-library-validation",
	"com.apple.security.device.audio-input",
	"com.apple.security.device.camera",
]);

const ALLOWED_MACOS_ENTITLEMENTS = new Set(REQUIRED_MACOS_ENTITLEMENTS);

function readCodeSignValue(details, key) {
	const prefix = `${key}=`;
	return details
		.split(/\r?\n/)
		.find((line) => line.startsWith(prefix))
		?.slice(prefix.length)
		.trim();
}

export function assertValidAppleTeamId(teamId) {
	if (!TEAM_ID_PATTERN.test(teamId)) {
		throw new Error("APPLE_TEAM_ID must be exactly 10 uppercase letters or digits");
	}
}

export function hasMachOMagic(header) {
	if (!(header instanceof Uint8Array) || header.byteLength < 4) {
		return false;
	}

	const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
	return MACH_O_MAGIC_NUMBERS.has(view.getUint32(0, false));
}

export function collectCodeSigningMetadataErrors(details, expectedTeamId) {
	const errors = [];
	const authorities = details
		.split(/\r?\n/)
		.filter((line) => line.startsWith("Authority="))
		.map((line) => line.slice("Authority=".length).trim());
	const identifier = readCodeSignValue(details, "Identifier");
	const teamIdentifier = readCodeSignValue(details, "TeamIdentifier");
	const timestamp = readCodeSignValue(details, "Timestamp");
	const codeDirectory = details.split(/\r?\n/).find((line) => line.startsWith("CodeDirectory "));

	if (identifier !== "dev.clevermechanisms.Framelo") {
		errors.push(`unexpected bundle identifier: ${identifier ?? "missing"}`);
	}

	if (!authorities[0]?.startsWith("Developer ID Application:")) {
		errors.push("the leaf signing authority is not Developer ID Application");
	}

	if (teamIdentifier !== expectedTeamId) {
		errors.push(`unexpected TeamIdentifier: ${teamIdentifier ?? "missing"}`);
	}

	if (!timestamp || timestamp.toLowerCase() === "none") {
		errors.push("secure signing timestamp is missing");
	}

	if (!codeDirectory?.includes("runtime")) {
		errors.push("hardened runtime flag is missing");
	}

	return errors;
}

export function collectEntitlementErrors(entitlements) {
	const errors = [];

	for (const entitlement of REQUIRED_MACOS_ENTITLEMENTS) {
		if (entitlements[entitlement] !== true) {
			errors.push(`required entitlement is missing or disabled: ${entitlement}`);
		}
	}

	for (const entitlement of Object.keys(entitlements).sort()) {
		if (ALLOWED_MACOS_ENTITLEMENTS.has(entitlement)) {
			continue;
		}

		if (
			entitlement === "com.apple.security.get-task-allow" &&
			entitlements[entitlement] === true
		) {
			errors.push("distribution build must not enable com.apple.security.get-task-allow");
			continue;
		}

		errors.push(`unexpected root application entitlement: ${entitlement}`);
	}

	return errors;
}

export function expectedMachOArchitecture(filePath, buildArch) {
	const normalizedPath = filePath.replaceAll("\\", "/");
	if (normalizedPath.includes("/darwin-arm64/")) {
		return "arm64";
	}

	if (normalizedPath.includes("/darwin-x64/")) {
		return "x86_64";
	}

	return buildArch === "arm64" ? "arm64" : "x86_64";
}

const LINE_TERMINATORS = ["\n", "\r", "\u2028", "\u2029"];

/**
 * What `/are:\s+(.+)$/i` captures in trimmed `text`: the rest after the first
 * "are:" followed by whitespace whose remainder is all on the last line. Scans
 * each whitespace run once instead of letting `\s+` and `.+` backtrack.
 */
function findListAfterAreMarker(text) {
	const lastLineStart = Math.max(...LINE_TERMINATORS.map((char) => text.lastIndexOf(char))) + 1;
	for (const marker of text.matchAll(/are:/gi)) {
		const afterMarker = marker.index + marker[0].length;
		let listStart = afterMarker;
		while (listStart < text.length && /\s/.test(text[listStart])) {
			listStart += 1;
		}
		if (listStart > afterMarker && listStart >= lastLineStart && listStart < text.length) {
			return text.slice(listStart);
		}
	}
	return undefined;
}

export function parseLipoArchitectures(output) {
	const trimmed = output.trim();
	const architectureList = findListAfterAreMarker(trimmed);
	if (architectureList) {
		return architectureList.trim().split(/\s+/);
	}

	const singleArchitecture = trimmed.match(/architecture:\s+([^\s]+)$/i)?.[1];
	return singleArchitecture ? [singleArchitecture] : trimmed.split(/\s+/).filter(Boolean);
}

export function collectArchitectureErrors(filePath, lipoOutput, buildArch) {
	const expectedArchitecture = expectedMachOArchitecture(filePath, buildArch);
	const architectures = parseLipoArchitectures(lipoOutput);

	if (architectures.includes(expectedArchitecture)) {
		return [];
	}

	return [
		`${filePath} does not contain ${expectedArchitecture} (found: ${architectures.join(", ") || "none"})`,
	];
}

function parseVersionTuple(version) {
	const parts = version.split(".").map((part) => Number.parseInt(part, 10));
	if (parts.length === 0 || parts.some((part) => Number.isNaN(part) || part < 0)) {
		return null;
	}
	return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function isVersionGreaterThan(actual, maxAllowed) {
	for (let index = 0; index < 3; index += 1) {
		if (actual[index] !== maxAllowed[index]) {
			return actual[index] > maxAllowed[index];
		}
	}
	return false;
}

/**
 * Extracts minimum macOS deployment versions from `otool -l` output across both
 * `LC_BUILD_VERSION` (`minos`) and legacy `LC_VERSION_MIN_MACOSX` (`version`) commands.
 */
export function parseOtoolMinMacOSVersions(otoolOutput) {
	const versions = [];
	let currentCommand = null;

	for (const rawLine of otoolOutput.split(/\r?\n/)) {
		const line = rawLine.trim();
		const cmdMatch = line.match(/^cmd\s+(\S+)$/);
		if (cmdMatch) {
			currentCommand = cmdMatch[1];
			continue;
		}
		if (currentCommand === "LC_BUILD_VERSION") {
			const minosMatch = line.match(/^minos\s+(\d+(?:\.\d+)*)$/);
			if (minosMatch) {
				versions.push(minosMatch[1]);
			}
		} else if (currentCommand === "LC_VERSION_MIN_MACOSX") {
			const versionMatch = line.match(/^version\s+(\d+(?:\.\d+)*)$/);
			if (versionMatch) {
				versions.push(versionMatch[1]);
			}
		}
	}

	return versions;
}

export function collectMinMacOSVersionErrors(filePath, otoolOutput, maxAllowedVersion = "14.0") {
	const maxTuple = parseVersionTuple(maxAllowedVersion);
	if (!maxTuple) {
		throw new Error(`Invalid maxAllowedVersion: ${maxAllowedVersion}`);
	}

	const versions = parseOtoolMinMacOSVersions(otoolOutput);
	if (versions.length === 0) {
		return [
			`${filePath} has no LC_BUILD_VERSION/LC_VERSION_MIN_MACOSX minimum macOS version in otool -l output`,
		];
	}

	const errors = [];
	for (const version of versions) {
		const actualTuple = parseVersionTuple(version);
		if (!actualTuple || isVersionGreaterThan(actualTuple, maxTuple)) {
			errors.push(`${filePath} requires macOS ${version} (expected <= ${maxAllowedVersion})`);
		}
	}

	return errors;
}
