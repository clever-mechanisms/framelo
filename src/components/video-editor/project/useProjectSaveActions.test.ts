import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "@/components/ui/toast";
import { DialogRequest } from "../state/dialogRequest";
import type { ProjectState } from "../state/useProjectState";
import { useProjectSaveActions } from "./useProjectSaveActions";

vi.mock("@/components/ui/toast", () => ({
	toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const VIDEO = "/rec/take.mp4";
const PROJECT = "/projects/Demo.frame";

function stubElectron() {
	const saveProjectFile = vi.fn(async () => ({
		success: false,
		message: "Project path is no longer trusted.",
	}));
	const api = { saveProjectFile };
	vi.stubGlobal("window", { electronAPI: api });
	return { saveProjectFile };
}

/** Renders the hook once (the server renderer runs no effects, so nothing autosaves on its own). */
function renderHookOnce() {
	const noop = () => {};
	const project = {
		currentProjectPath: PROJECT,
		lastSavedSnapshot: null,
		projectSaveDialogDraft: "",
		projectNameDraft: "",
		setCurrentProjectPath: noop,
		setLastSavedSnapshot: noop,
		setProjectNameDraft: noop,
		setIsEditingProjectName: noop,
		setIsSavingProjectName: noop,
	} as unknown as ProjectState;
	let result: ReturnType<typeof useProjectSaveActions> | undefined;
	function Probe() {
		result = useProjectSaveActions({
			project,
			currentSourcePath: VIDEO,
			currentProjectSnapshot: null,
			currentPersistedEditorState: {},
			projectDisplayName: "Demo",
			hasUnsavedChanges: true,
			projectNameInputRef: createRef(),
			openProjectSaveDialog: async () => false,
			captureProjectThumbnail: async () => null,
			refreshProjectLibrary: async () => {},
			remountPreview: noop,
			projectBrowser: new DialogRequest(),
		});
		return null;
	}
	renderToStaticMarkup(createElement(Probe));
	if (!result) throw new Error("hook did not render");
	return result;
}

const AUTOSAVE = {
	silent: true,
	remountPreviewAfterSave: false,
	refreshLibraryAfterSave: false,
	captureThumbnail: false,
};

describe("useProjectSaveActions", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.mocked(toast.error).mockClear();
	});

	it("reports a failing autosave once, but every failing explicit save", async () => {
		const { saveProjectFile } = stubElectron();
		const actions = renderHookOnce();

		for (let edit = 0; edit < 3; edit++) {
			await expect(actions.saveProject(false, AUTOSAVE)).resolves.toBe(false);
		}
		expect(saveProjectFile).toHaveBeenCalledTimes(3);
		expect(toast.error).toHaveBeenCalledTimes(1);

		await expect(actions.saveProject(false)).resolves.toBe(false);
		await expect(actions.saveProject(false)).resolves.toBe(false);
		expect(toast.error).toHaveBeenCalledTimes(3);
	});

	it("reports an autosave failure again after a save succeeds", async () => {
		const { saveProjectFile } = stubElectron();
		const actions = renderHookOnce();

		await actions.saveProject(false, AUTOSAVE);
		saveProjectFile.mockResolvedValueOnce({ success: true, message: "" });
		await expect(actions.saveProject(false, AUTOSAVE)).resolves.toBe(true);
		await actions.saveProject(false, AUTOSAVE);
		expect(toast.error).toHaveBeenCalledTimes(2);
	});
});
