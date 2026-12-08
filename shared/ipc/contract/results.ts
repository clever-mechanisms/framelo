/** Result shapes several IPC domains share. */

export type Ok = { success: boolean };
export type OkOrError = { success: boolean; error?: string };
export type OkWithMessage = { success: boolean; message?: string; error?: string };

export type PathPickerResult = {
	success: boolean;
	path?: string;
	canceled?: boolean;
	error?: string;
};
