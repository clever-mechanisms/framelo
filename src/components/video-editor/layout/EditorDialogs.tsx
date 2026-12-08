import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { type Translator, useI18n } from "@/contexts/I18nContext";
import { useProjectController } from "../controllers/editorControllers";
import { Dashboard } from "../dashboard/Dashboard";
import { useDialogRequest } from "../state/dialogRequest";
import { useEditorProject, useEditorRefs } from "../state/editorStore";
import { ProjectSaveDialog } from "./ProjectSaveDialog";

/** Explains a recording made without native capture (no animated cursor overlay). */
function NativeCaptureUnavailableDialog({ t }: { t: Translator }) {
	const { nativeCaptureNotice } = useEditorRefs();
	return (
		<Dialog
			open={useDialogRequest(nativeCaptureNotice) !== null}
			onOpenChange={(open) =>
				open ? nativeCaptureNotice.open(undefined) : nativeCaptureNotice.close()
			}
		>
			<DialogContent className="max-w-md">
				<DialogHeader>
					<DialogTitle>
						{t(
							"editor.nativeCaptureUnavailable.title",
							"Nothing’s broken, but we won’t be able to render an animated cursor overlay.",
						)}
					</DialogTitle>
					<DialogDescription>
						{t(
							"editor.nativeCaptureUnavailable.description",
							"Your device does not support native capture. This could be for a variety of reasons we haven’t figured out yet. This doesn’t break Framelo, but it does make cursor smoothing impossible.",
						)}
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button onClick={() => nativeCaptureNotice.close()}>
						{t("editor.nativeCaptureUnavailable.confirm", "Okay")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/** The project library (the dashboard), shown while its request is open. */
function ProjectBrowser({ preferencesRequest }: { preferencesRequest?: number }) {
	const { projectBrowser } = useEditorRefs();
	const { projectLibraryEntries, projectLibraryLoading, error } = useEditorProject();
	const { openActions } = useProjectController();
	return (
		<Dashboard
			open={useDialogRequest(projectBrowser) !== null}
			onOpenChange={(open) =>
				open ? projectBrowser.open(undefined) : projectBrowser.close()
			}
			entries={projectLibraryEntries}
			loading={projectLibraryLoading}
			error={error}
			onDeleteProjects={openActions.handleDeleteProjects}
			onRenameProject={openActions.handleRenameLibraryProject}
			onImportFile={openActions.handleImportMediaOrProject}
			onOpenProject={openActions.handleOpenProjectFromLibrary}
			preferencesRequest={preferencesRequest}
		/>
	);
}

/** The editor's dialogs; each holds its own open state and form. */
export function EditorDialogs({
	preferencesRequest,
}: {
	/** Bumped to show the dashboard's Preferences page. */
	preferencesRequest?: number;
}) {
	const { t } = useI18n();
	return (
		<>
			<ProjectSaveDialog />
			<ProjectBrowser preferencesRequest={preferencesRequest} />
			<NativeCaptureUnavailableDialog t={t} />
		</>
	);
}
