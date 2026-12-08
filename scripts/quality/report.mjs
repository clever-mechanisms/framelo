// Console summary and Markdown report for the quality gates.

const STATUS_LABEL = { pass: "PASS", fail: "FAIL", skip: "SKIP", error: "ERR " };

function worstOf(gate) {
	const worst = gate.violations[0];
	return worst ? `worst ${worst.value} at ${worst.file}:${worst.line} ${worst.name}` : "";
}

function gateDetail(gate) {
	if (gate.name === "coverage")
		return gate.value === null ? "no coverage data" : `${gate.value}% of lines`;
	if (gate.name === "duplication") {
		return `${gate.count} clones, ${gate.duplicatedLines} duplicated lines (${gate.percentage ?? "?"}%)`;
	}
	if (gate.name === "deadCode") {
		return gate.categories
			.map((category) => `${category.items.length} ${category.title.toLowerCase()}`)
			.join(", ");
	}
	if (gate.name === "layering") {
		const first = gate.violations[0];
		const where = first ? ` first at ${first.file}:${first.line} ${first.name}` : "";
		return `${gate.count} import${gate.count === 1 ? "" : "s"}${where}`;
	}
	const unit = gate.name === "fileLoc" ? "file" : "function";
	return `${gate.count} ${unit}${gate.count === 1 ? "" : "s"} ${worstOf(gate)}`.trim();
}

export function formatConsoleSummary(report) {
	const lines = [`quality (${report.command}) on ${report.commit ?? "working tree"}:`];
	for (const gate of report.gates) {
		const label = `${gate.title} ${gate.threshold}`.padEnd(48);
		lines.push(`  ${STATUS_LABEL[gate.status]}  ${label} ${gateDetail(gate)}`);
		if (gate.note) lines.push(`        note: ${gate.note}`);
	}
	const failing = report.gates.filter(
		(gate) => gate.status === "fail" || gate.status === "error",
	);
	lines.push(
		failing.length === 0
			? "All gates pass."
			: `${failing.length} of ${report.gates.length} gates failing. Full list: quality-report.md / quality-report.json`,
	);
	return lines.join("\n");
}

function escapeCell(text) {
	return String(text).replaceAll("|", String.raw`\|`);
}

function summaryTable(report) {
	const rows = report.gates.map(
		(gate) =>
			`| ${gate.title} | ${escapeCell(gate.threshold)} | ${STATUS_LABEL[gate.status].trim()} | ${escapeCell(gateDetail(gate))} |`,
	);
	return ["| Gate | Target | Status | Result |", "| --- | --- | --- | --- |", ...rows].join("\n");
}

function violationTable(gate) {
	if (gate.violations.length === 0) return "None.";
	const rows = gate.violations.map(
		(violation) =>
			`| ${violation.value} | \`${violation.file}:${violation.line}\` | ${escapeCell(violation.name)} |`,
	);
	return ["| Value | Location | Function |", "| ---: | --- | --- |", ...rows].join("\n");
}

function layeringSection(gate) {
	if (gate.violations.length === 0) return "None.";
	const rows = gate.violations.map(
		(violation) =>
			`| \`${violation.file}:${violation.line}\` | ${escapeCell(violation.name)} |`,
	);
	return ["| Location | Import |", "| --- | --- |", ...rows].join("\n");
}

function deadCodeSection(gate) {
	if (gate.note) return `Not evaluated: ${gate.note}`;
	if (gate.categories.length === 0) return "None.";
	return gate.categories
		.map((category) => {
			const items = category.items.map((item) =>
				item.name === item.file
					? `- \`${item.file}\``
					: `- \`${item.file}:${item.line}\` ${escapeCell(item.name)}`,
			);
			return [`#### ${category.title} (${category.items.length})`, "", ...items].join("\n");
		})
		.join("\n\n");
}

function duplicationSection(gate) {
	if (gate.note) return `Not evaluated: ${gate.note}`;
	if (gate.clones.length === 0) return "None.";
	const header = `${gate.duplicatedLines} of ${gate.totalLines} lines duplicated (${gate.percentage}%).`;
	const rows = [...gate.clones]
		.sort((a, b) => b.lines - a.lines)
		.map(
			(clone) =>
				`| ${clone.lines} | \`${clone.first.file}:${clone.first.start}-${clone.first.end}\` | \`${clone.second.file}:${clone.second.start}-${clone.second.end}\` |`,
		);
	return [header, "", "| Lines | First | Second |", "| ---: | --- | --- |", ...rows].join("\n");
}

function gateSection(gate) {
	const heading = `### ${gate.title} (${gate.threshold}): ${STATUS_LABEL[gate.status].trim()}`;
	const note = gate.note ? `\n\nNote: ${gate.note}` : "";
	if (gate.name === "deadCode") return `${heading}${note}\n\n${deadCodeSection(gate)}`;
	if (gate.name === "duplication") return `${heading}\n\n${duplicationSection(gate)}`;
	if (gate.name === "coverage") return `${heading}${note}\n\n${gateDetail(gate)}.`;
	if (gate.name === "layering") return `${heading}\n\n${layeringSection(gate)}`;
	return `${heading}${note}\n\n${violationTable(gate)}`;
}

export function formatMarkdownReport(report) {
	const timings = Object.entries(report.timingsMs)
		.map(([step, ms]) => `${step} ${(ms / 1000).toFixed(1)}s`)
		.join(", ");
	return [
		"# Quality report",
		"",
		`Generated ${report.generatedAt} on \`${report.commit ?? "working tree"}\` (\`${report.command}\`). Timings: ${timings}.`,
		"",
		summaryTable(report),
		"",
		"## Violations",
		"",
		report.gates.map(gateSection).join("\n\n"),
		"",
	].join("\n");
}
