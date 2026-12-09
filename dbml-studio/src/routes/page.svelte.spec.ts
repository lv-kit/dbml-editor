import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { isTauriRuntime, openDbmlFile, saveDbmlFile, saveDbmlFileAs } from '#lib/file-system.js';
import { LOCALE_STORAGE_KEY } from '#lib/i18n.js';
import StudioPage from './+page.svelte';

vi.mock('#lib/file-system.js', { spy: true });
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({
		onCloseRequested: () => Promise.resolve(() => {})
	})
}));

beforeEach(() => {
	localStorage.setItem(LOCALE_STORAGE_KEY, 'ja');
});

afterEach(() => {
	vi.resetAllMocks();
	localStorage.clear();
});

const saveStatus = () => page.getByTestId('save-status');

describe('studio page', () => {
	it('keeps edits made while saving as unsaved and writes only the content at save start', async () => {
		let finishWrite: () => void = () => {};
		vi.mocked(isTauriRuntime).mockReturnValue(true);
		vi.mocked(openDbmlFile).mockResolvedValue({
			content: 'Table saved {\n  id integer\n}\n',
			path: '/tmp/schema.dbml',
			fileName: 'schema.dbml'
		});
		vi.mocked(saveDbmlFile).mockImplementation(
			(path) =>
				new Promise<string>((resolve) => {
					finishWrite = () => resolve(path);
				})
		);

		render(StudioPage);
		await page.getByRole('button', { name: /ファイルを開く/ }).click();
		const editor = page.getByRole('textbox', { name: 'コード' });

		await editor.click();
		await userEvent.keyboard('{Control>}{End}{/Control}// before save{Escape}');
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');

		await page.getByRole('button', { name: /^保存/ }).click();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'saving');

		editor.element().focus();
		await userEvent.keyboard('{Control>}{End}{/Control}// while saving');
		finishWrite();

		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');
		const writtenContent = vi.mocked(saveDbmlFile).mock.calls[0]?.[1];
		expect(writtenContent).toContain('// before save');
		expect(writtenContent).not.toContain('// while saving');
	});

	it('keeps edits made while choosing a new file as unsaved and saves only the content at save start', async () => {
		let finishSaveAs: () => void = () => {};
		vi.mocked(isTauriRuntime).mockReturnValue(true);
		vi.mocked(saveDbmlFileAs).mockImplementation(
			(savingContent) =>
				new Promise((resolve) => {
					finishSaveAs = () =>
						resolve({
							content: savingContent,
							path: '/tmp/new.dbml',
							fileName: 'new.dbml'
						});
				})
		);

		render(StudioPage);
		await page.getByRole('button', { name: /新規作成/ }).click();
		const editor = page.getByRole('textbox', { name: 'コード' });
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');

		await page.getByRole('button', { name: /^保存/ }).click();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'saving');

		editor.element().focus();
		await userEvent.keyboard('{Control>}{End}{/Control}// while saving');
		finishSaveAs();

		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');
		const savedAsContent = vi.mocked(saveDbmlFileAs).mock.calls[0]?.[0];
		expect(savedAsContent).not.toContain('// while saving');
	});

	it('keeps content unsaved and shows the reason when writing the file fails', async () => {
		vi.mocked(isTauriRuntime).mockReturnValue(true);
		vi.mocked(openDbmlFile).mockResolvedValue({
			content: 'Table saved {\n  id integer\n}\n',
			path: '/tmp/schema.dbml',
			fileName: 'schema.dbml'
		});
		vi.mocked(saveDbmlFile).mockRejectedValue(new Error('disk full'));

		render(StudioPage);
		await page.getByRole('button', { name: /ファイルを開く/ }).click();
		const editor = page.getByRole('textbox', { name: 'コード' });

		await editor.click();
		await userEvent.keyboard('{Control>}{End}{/Control}// before save{Escape}');
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');

		await page.getByRole('button', { name: /^保存/ }).click();

		await expect.element(page.getByText('保存に失敗しました: disk full')).toBeVisible();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');
	});
});
