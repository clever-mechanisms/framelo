/**
 * The IPC contract between the main process and the preload. Every channel the app
 * uses is declared once, in the domain file under shared/ipc/contract/ it belongs to,
 * and merged here: the preload's `invoke` / `send` / `on` helpers and the main process's
 * `handle` / `on` / `send` helpers only accept these channel names, so a missing or
 * renamed channel, or a payload that changed shape, is a compile error.
 */
import type { AudioEventContract, AudioInvokeContract } from "./contract/audio";
import type { CaptionsEventContract, CaptionsInvokeContract } from "./contract/captions";
import type {
	CaptureEventContract,
	CaptureInvokeContract,
	CaptureSendContract,
} from "./contract/capture";
import type {
	ExportEventContract,
	ExportInvokeContract,
	ExportSendContract,
} from "./contract/export";
import type { LibraryEventContract, LibraryInvokeContract } from "./contract/library";
import type {
	ProjectsEventContract,
	ProjectsInvokeContract,
	ProjectsSendContract,
} from "./contract/projects";
import type { RecordingEventContract, RecordingInvokeContract } from "./contract/recording";
import type {
	SettingsEventContract,
	SettingsInvokeContract,
	SettingsSyncContract,
} from "./contract/settings";
import type { SystemInvokeContract } from "./contract/system";
import type { UpdatesEventContract, UpdatesInvokeContract } from "./contract/updates";
import type { VisionInvokeContract } from "./contract/vision";
import type {
	WindowsEventContract,
	WindowsInvokeContract,
	WindowsSendContract,
	WindowsSyncContract,
} from "./contract/windows";

/** Renderer → main request/response channels (`ipcRenderer.invoke` / `ipcMain.handle`). */
interface IpcInvokeContract
	extends WindowsInvokeContract,
		SystemInvokeContract,
		ExportInvokeContract,
		AudioInvokeContract,
		CaptureInvokeContract,
		RecordingInvokeContract,
		CaptionsInvokeContract,
		VisionInvokeContract,
		ProjectsInvokeContract,
		LibraryInvokeContract,
		UpdatesInvokeContract,
		SettingsInvokeContract {}

/** Renderer → main fire-and-forget messages (`ipcRenderer.send` / `ipcMain.on`). */
interface IpcSendContract
	extends WindowsSendContract,
		CaptureSendContract,
		ExportSendContract,
		ProjectsSendContract {}

/** Renderer → main synchronous requests (`ipcRenderer.sendSync` / `event.returnValue`). */
interface IpcSyncContract extends WindowsSyncContract, SettingsSyncContract {}

/** Main → renderer events (`webContents.send` / `ipcRenderer.on`): each channel's arguments. */
interface IpcEventContract
	extends WindowsEventContract,
		ExportEventContract,
		AudioEventContract,
		LibraryEventContract,
		CaptureEventContract,
		SettingsEventContract,
		RecordingEventContract,
		CaptionsEventContract,
		ProjectsEventContract,
		UpdatesEventContract {}

export type InvokeChannel = keyof IpcInvokeContract;
export type InvokeArgs<K extends InvokeChannel> = IpcInvokeContract[K]["args"];
export type InvokeResult<K extends InvokeChannel> = IpcInvokeContract[K]["result"];

export type SendChannel = keyof IpcSendContract;
export type SendArgs<K extends SendChannel> = IpcSendContract[K];

export type SyncChannel = keyof IpcSyncContract;
export type SyncArgs<K extends SyncChannel> = IpcSyncContract[K]["args"];
export type SyncResult<K extends SyncChannel> = IpcSyncContract[K]["result"];

export type EventChannel = keyof IpcEventContract;
export type EventArgs<K extends EventChannel> = IpcEventContract[K];
