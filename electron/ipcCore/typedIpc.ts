/**
 * Typed wrappers over `ipcMain` and `webContents.send`. Channel names and payloads come
 * from shared/ipc/contract.ts, so registering or sending on a channel the contract does
 * not declare, or with the wrong payload, is a compile error. Register IPC through these
 * instead of `ipcMain` directly (ipcContract.test.ts enforces it).
 *
 * Arguments arrive from a renderer, so a listener may declare them `unknown` (or any
 * wider type) and validate them; it cannot declare them narrower than the contract.
 */
import { type IpcMain, type IpcMainEvent, type IpcMainInvokeEvent, ipcMain } from "electron";
import type {
	EventArgs,
	EventChannel,
	InvokeArgs,
	InvokeChannel,
	InvokeResult,
	SendArgs,
	SendChannel,
	SyncArgs,
	SyncChannel,
	SyncResult,
} from "../../shared/ipc/contract";

type IpcListener = Parameters<IpcMain["on"]>[1];
type IpcHandler = Parameters<IpcMain["handle"]>[1];

/** `ipcMain.handle` for a contract invoke channel. */
export function handle<K extends InvokeChannel>(
	channel: K,
	listener: (
		event: IpcMainInvokeEvent,
		...args: InvokeArgs<K>
	) => InvokeResult<K> | Promise<InvokeResult<K>>,
) {
	ipcMain.handle(channel, listener as IpcHandler);
}

/** `ipcMain.on` (or `webContents.ipc.on`) for a contract fire-and-forget channel; returns an unsubscribe. */
export function on<K extends SendChannel>(
	channel: K,
	listener: (event: IpcMainEvent, ...args: SendArgs<K>) => void,
	target: IpcMain = ipcMain,
): () => void {
	const untyped = listener as IpcListener;
	target.on(channel, untyped);
	return () => {
		target.removeListener(channel, untyped);
	};
}

/** Like `on`, for the first message only. */
export function once<K extends SendChannel>(
	channel: K,
	listener: (event: IpcMainEvent, ...args: SendArgs<K>) => void,
	target: IpcMain = ipcMain,
) {
	target.once(channel, listener as IpcListener);
}

/** `ipcMain.on` for a contract `sendSync` channel: the listener sets `event.returnValue`. */
export function onSync<K extends SyncChannel>(
	channel: K,
	listener: (
		event: Omit<IpcMainEvent, "returnValue"> & { returnValue: SyncResult<K> },
		...args: SyncArgs<K>
	) => void,
) {
	ipcMain.on(channel, listener as IpcListener);
}

/** `webContents.send` for a contract main → renderer event. */
export function send<K extends EventChannel>(
	contents: Pick<Electron.WebContents, "send">,
	channel: K,
	...args: EventArgs<K>
) {
	contents.send(channel, ...args);
}
