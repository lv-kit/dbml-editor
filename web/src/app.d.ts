// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		interface Platform {
			env: Env & {
				EMAIL?: {
					send(message: {
						from: string;
						to: string;
						subject: string;
						text: string;
						html: string;
					}): Promise<{ messageId: string }>;
				};
			};
			ctx: ExecutionContext;
			caches: CacheStorage;
			cf?: IncomingRequestCfProperties;
		}

		// interface Error {}
		interface Locals {
			session: {
				uid: string;
				email: string;
				name: string;
				emailVerified: boolean;
				sessionEpoch: number;
			} | null;
			db: import('$lib/server/db').DbClient;
		}
		interface PageData {
			providers?: import('./auth').ProviderAvailability[];
			returnTo?: string;
		}
		// interface PageState {}
	}

	// File System Access API
	interface FileSystemFileHandle {
		getFile(): Promise<File>;
		createWritable(): Promise<FileSystemWritableFileStream>;
	}

	interface FileSystemWritableFileStream extends WritableStream {
		write(data: string | ArrayBuffer | Blob | DataView): Promise<void>;
		close(): Promise<void>;
		abort(): Promise<void>;
	}

	interface FilePickerAcceptType {
		description?: string;
		accept: Record<string, string[]>;
	}

	interface OpenFilePickerOptions {
		types?: FilePickerAcceptType[];
		multiple?: boolean;
	}

	interface Window {
		showOpenFilePicker(options?: OpenFilePickerOptions): Promise<FileSystemFileHandle[]>;
	}
}

export {};
