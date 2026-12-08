/** JSON or a custom toString of a non-Error error object, or null when neither says anything. */
function describeErrorObject(error: object): string | null {
	try {
		const serialized = JSON.stringify(error);
		if (serialized && serialized !== "{}") {
			return serialized;
		}
	} catch {
		// Ignore stringify failures and fall through to a generic message.
	}

	if (typeof (error as { toString?: () => string }).toString === "function") {
		const stringified = (error as { toString: () => string }).toString();
		if (stringified && stringified !== "[object Object]") {
			return stringified;
		}
	}
	return null;
}

export function getErrorMessage(error: unknown) {
	if (error instanceof Error && error.message) {
		return error.message;
	}

	if (typeof error === "string" && error.trim().length > 0) {
		return error;
	}

	if (typeof error === "object" && error !== null) {
		const described = describeErrorObject(error);
		if (described) {
			return described;
		}
	}

	return "An unexpected error occurred";
}
