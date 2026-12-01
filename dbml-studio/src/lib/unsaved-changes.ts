import { confirm } from '@tauri-apps/plugin-dialog';
import { isTauriRuntime } from './file-system';

export async function confirmDiscardChanges(message: string, title: string): Promise<boolean> {
	if (!isTauriRuntime()) return window.confirm(message);

	return confirm(message, { title, kind: 'warning' });
}
