import { InputGroup, Label } from "@heroui/react";
import { type SubmitEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useI18n } from "@/contexts/I18nContext";
import { PROJECT_FILE_EXTENSION } from "@/lib/projectFileExtension";
import { useProjectController } from "../controllers/editorControllers";
import { refocusNameInput } from "../project/useProjectNameSaveActions";
import { useDialogRequest } from "../state/dialogRequest";
import { useEditorRefs } from "../state/editorStore";
import { getErrorMessage } from "../videoEditorUtils";

/**
 * "Save project": names a copy of the open project in the Projects folder. It opens with the
 * suggested name and answers whether it saved; the name and the saving flag live here.
 */
export function ProjectSaveDialog() {
	const { t } = useI18n();
	const { projectSaveDialog } = useEditorRefs();
	const { saveProjectCopy } = useProjectController().saveActions;
	const request = useDialogRequest(projectSaveDialog);
	const open = request !== null;
	const inputRef = useRef<HTMLInputElement | null>(null);
	const [draft, setDraft] = useState("");
	const [isSaving, setIsSaving] = useState(false);
	// Each opening starts from its suggested name; closing ends any save in progress.
	const [shownRequest, setShownRequest] = useState(request);
	if (request !== shownRequest) {
		setShownRequest(request);
		setIsSaving(false);
		if (request) setDraft(request.args);
	}
	useEffect(() => {
		if (!open) return;
		const frameId = window.requestAnimationFrame(() => {
			inputRef.current?.focus();
			inputRef.current?.select();
		});
		return () => window.cancelAnimationFrame(frameId);
	}, [open]);

	const handleSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
		event.preventDefault();
		const name = draft.trim();
		if (!name) {
			toast.error("Project name is required");
			inputRef.current?.focus();
			return;
		}
		setIsSaving(true);
		let saved = false;
		try {
			saved = await saveProjectCopy(name);
		} catch (error) {
			toast.error(getErrorMessage(error));
		} finally {
			// Rendered now: the field is disabled while saving and can't take focus until then.
			flushSync(() => setIsSaving(false));
		}
		if (saved) projectSaveDialog.answer(true);
		else refocusNameInput(inputRef);
	};

	return (
		<Dialog
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen && !isSaving) projectSaveDialog.answer(false);
			}}
		>
			<DialogContent className="max-w-sm">
				<form
					className="flex flex-col gap-5"
					onSubmit={(event) => void handleSubmit(event)}
				>
					<DialogHeader className="gap-1 pe-8">
						<DialogTitle>{t("editor.project.saveTitle", "Save project")}</DialogTitle>
						<DialogDescription>
							{t(
								"editor.project.saveDescription",
								"Name this project. It will be saved in your Framelo Projects folder.",
							)}
						</DialogDescription>
					</DialogHeader>
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="project-save-name" className="text-sm font-medium">
							{t("editor.project.saveNameLabel", "Project name")}
						</Label>
						{/* One field: the suffix sits inside it, so the focus ring wraps both. */}
						<InputGroup fullWidth isDisabled={isSaving}>
							<InputGroup.Input
								id="project-save-name"
								ref={inputRef}
								value={draft}
								onChange={(event) => setDraft(event.target.value)}
								disabled={isSaving}
								aria-label={t("editor.project.saveNameLabel", "Project name")}
							/>
							<InputGroup.Suffix className="pe-3 text-sm text-muted">
								.{PROJECT_FILE_EXTENSION}
							</InputGroup.Suffix>
						</InputGroup>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="ghost"
							onClick={() => projectSaveDialog.answer(false)}
							disabled={isSaving}
						>
							{t("common.actions.cancel", "Cancel")}
						</Button>
						<Button type="submit" disabled={isSaving}>
							{isSaving
								? t("editor.project.saving", "Saving...")
								: t("common.actions.save", "Save")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
