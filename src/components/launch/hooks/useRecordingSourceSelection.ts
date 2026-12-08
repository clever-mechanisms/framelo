import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import type { SavedCaptureArea } from "../../../../shared/domain/appShell";
import type { ProcessedDesktopSource } from "../../../../shared/ipc/types";
import type { useScopedT } from "../../../contexts/I18nContext";
import type { RecordingSource, useLaunchWindowActions } from "./useLaunchWindowActions";

type LaunchT = ReturnType<typeof useScopedT>;

function useLastCaptureArea() {
	const [area, setArea] = useState<SavedCaptureArea | null>(null);
	useEffect(() => {
		let useInitial = true;
		const unsubscribe = window.electronAPI.onLastCaptureAreaChanged((next) => {
			useInitial = false;
			setArea(next);
		});
		void window.electronAPI
			.getLastCaptureArea()
			.then((next) => {
				if (useInitial) setArea(next);
			})
			.catch(() => undefined);
		return () => {
			useInitial = false;
			unsubscribe();
		};
	}, []);
	return area;
}

/**
 * Changing what to record from the recorder bar (pick on screen, or back to a screen), and
 * following the selected source main reports. `sourceBusy` while a change or the first load
 * is pending.
 */
export function useRecordingSourceSelection({
	recording,
	finalizing,
	cancelRecordingStart,
	preparePermissions,
	beginInteractiveHudAction,
	syncSelectedSource,
	lastScreenSource,
	selectedSourceRef,
	t,
}: {
	recording: boolean;
	finalizing: boolean;
	cancelRecordingStart: () => Promise<boolean>;
	preparePermissions: () => Promise<boolean>;
	beginInteractiveHudAction: () => void;
	syncSelectedSource: ReturnType<typeof useLaunchWindowActions>["syncSelectedSource"];
	lastScreenSource: RecordingSource | null;
	selectedSourceRef: RefObject<RecordingSource | null>;
	t: LaunchT;
}) {
	const lastArea = useLastCaptureArea();
	const pickerPending = useRef(false);
	const [isPickerPending, setIsPickerPending] = useState(false);
	const [sourceReady, setSourceReady] = useState(false);
	/** Runs a change of what to record: cancels a pending start and checks permissions first. */
	const runSourceChange = useCallback(
		async (change: () => Promise<void>) => {
			if (pickerPending.current || recording || finalizing) return;
			pickerPending.current = true;
			setIsPickerPending(true);
			beginInteractiveHudAction();
			try {
				if (!(await cancelRecordingStart())) return;
				if (!(await preparePermissions())) return;
				await change();
			} catch {
				toast.error(t("recording.pickerFailed"));
			} finally {
				pickerPending.current = false;
				setIsPickerPending(false);
			}
		},
		[
			recording,
			cancelRecordingStart,
			preparePermissions,
			finalizing,
			beginInteractiveHudAction,
			t,
		],
	);

	const pickOnScreen = useCallback(async () => {
		const result = await window.electronAPI.pickCaptureTarget();
		if (result.success && result.source) syncSelectedSource(result.source);
		if (result.message && !result.canceled) {
			if (result.success) toast.info(result.message);
			else toast.error(result.message);
		}
	}, [syncSelectedSource]);

	const handlePickOnScreen = useCallback(
		() => runSourceChange(pickOnScreen),
		[runSourceChange, pickOnScreen],
	);

	/** Switches to the last screen, or the screen the selected window is on. */
	const handleRecordScreen = useCallback(
		() =>
			runSourceChange(async () => {
				let screen: ProcessedDesktopSource | undefined;
				if (lastScreenSource?.id) {
					screen = {
						thumbnail: null,
						appIcon: null,
						display_id: "",
						...lastScreenSource,
						id: lastScreenSource.id,
					};
				} else {
					const screens = await window.electronAPI.getSources({
						types: ["screen"],
						thumbnailSize: { width: 0, height: 0 },
					});
					const displayId = selectedSourceRef.current?.display_id;
					screen =
						screens.find((entry) => displayId && entry.display_id === displayId) ??
						screens[0];
				}
				if (!screen) return pickOnScreen();
				await window.electronAPI.selectSource(screen);
				syncSelectedSource(screen);
			}),
		[runSourceChange, pickOnScreen, lastScreenSource, selectedSourceRef, syncSelectedSource],
	);

	useEffect(() => {
		let mounted = true;
		let selectionEventSeen = false;

		void window.electronAPI
			.getSelectedSource()
			.then((source) => {
				if (mounted) setSourceReady(true);
				if (mounted && !selectionEventSeen) {
					syncSelectedSource(source);
				}
			})
			.catch(() => {
				if (mounted) {
					setSourceReady(true);
					toast.error(t("recording.sourceLoadFailed"));
				}
			});

		const cleanup = window.electronAPI.onSelectedSourceChanged((source) => {
			selectionEventSeen = true;
			if (mounted) syncSelectedSource(source);
		});

		return () => {
			mounted = false;
			cleanup?.();
		};
	}, [syncSelectedSource, t]);

	const handleSelectLastArea = () =>
		runSourceChange(async () => {
			const result = await window.electronAPI.selectLastCaptureArea();
			if (result.success) syncSelectedSource(result.source);
			else toast.error(result.message);
		});
	const selected = selectedSourceRef.current;
	const sameArea =
		lastArea &&
		selected?.id === "area:" + lastArea.displayId &&
		selected.area?.x === lastArea.x &&
		selected.area.y === lastArea.y &&
		selected.area.width === lastArea.width &&
		selected.area.height === lastArea.height;
	return {
		selectLastArea: lastArea && !sameArea ? handleSelectLastArea : undefined,
		sourceBusy: isPickerPending || !sourceReady,
		handlePickOnScreen,
		handleRecordScreen,
	};
}
