import fs from "node:fs";
import path from "node:path";
import { USER_DATA_PATH } from "./appPaths";

const UPDATER_LOG_PATH =
	process.env.FRAMELO_UPDATER_LOG_PATH?.trim() || path.join(USER_DATA_PATH, "updater.log");

function summarizeError(error: unknown) {
	if (error instanceof Error) {
		return error.stack || `${error.name}: ${error.message}`;
	}

	return String(error);
}

export function writeUpdaterLog(message: string, detail?: unknown) {
	try {
		fs.mkdirSync(path.dirname(UPDATER_LOG_PATH), { recursive: true });
		const suffix = detail === undefined ? "" : ` ${summarizeError(detail)}`;
		fs.appendFileSync(
			UPDATER_LOG_PATH,
			`${new Date().toISOString()} ${message}${suffix}\n`,
			"utf8",
		);
	} catch (logError) {
		console.error("Failed to write updater log:", logError);
	}
}

export function getUpdaterLogPath() {
	return UPDATER_LOG_PATH;
}
