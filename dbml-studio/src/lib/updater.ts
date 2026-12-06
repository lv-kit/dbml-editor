import { isTauri } from '@tauri-apps/api/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';

export interface UpdateProgress {
	downloadedBytes: number;
	totalBytes: number | null;
}

export interface AvailableUpdate {
	version: string;
	install: (onProgress: (progress: UpdateProgress) => void) => Promise<void>;
}

export async function checkForUpdate(): Promise<AvailableUpdate | null> {
	if (!isTauri()) {
		throw new Error('Tauri環境ではないため、アップデートを確認できません');
	}

	const update = await check();
	if (!update) return null;

	return {
		version: update.version,
		install: async (onProgress) => {
			let downloadedBytes = 0;
			let totalBytes: number | null = null;

			await update.downloadAndInstall((event) => {
				if (event.event === 'Started') {
					totalBytes = event.data.contentLength ?? null;
				} else if (event.event === 'Progress') {
					downloadedBytes += event.data.chunkLength;
				} else {
					return;
				}
				onProgress({ downloadedBytes, totalBytes });
			});
			await relaunch();
		}
	};
}

export function formatUpdateMessage(template: string, version: string): string {
	return template.replaceAll('{version}', version);
}

// tauri-plugin-updater は Rust 側のエラーを文字列として reject する。
export function describeUpdateError(reason: unknown, fallback: string): string {
	const message = reason instanceof Error ? reason.message : reason;
	return typeof message === 'string' && message.trim() !== '' ? message : fallback;
}
