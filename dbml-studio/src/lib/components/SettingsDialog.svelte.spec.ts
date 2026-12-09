import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { messages, type Locale } from '#lib/i18n.js';
import type { ThemePreference } from '#lib/theme.js';
const { isTauriRuntime } = vi.hoisted(() => ({ isTauriRuntime: vi.fn(() => false) }));

const { checkForUpdate } = vi.hoisted(() => ({ checkForUpdate: vi.fn() }));

vi.mock('#lib/file-system.js', () => ({ isTauriRuntime }));
vi.mock('#lib/updater.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/updater.js')>()),
	checkForUpdate
}));

import SettingsDialog from './SettingsDialog.svelte';

function renderDialog(options: { locale?: Locale; themePreference?: ThemePreference } = {}) {
	const callbacks = {
		confirmUpdateInstall: vi.fn().mockResolvedValue(true),
		onclose: vi.fn(),
		onlocalechange: vi.fn(),
		onthemechange: vi.fn()
	};
	const result = render(SettingsDialog, {
		locale: options.locale ?? 'ja',
		themePreference: options.themePreference ?? 'system',
		...callbacks
	});
	return { ...callbacks, ...result };
}

describe('SettingsDialog', () => {
	it('opens as a labelled modal dialog and takes focus', async () => {
		renderDialog();

		const dialog = page.getByRole('dialog', {
			name: messages.ja.settingsTitle
		});
		await expect.element(dialog).toBeInTheDocument();
		await expect.element(dialog).toHaveAttribute('aria-modal', 'true');
		await expect.element(dialog).toHaveFocus();
	});

	it('shows the labels for the current locale', async () => {
		renderDialog({ locale: 'en' });

		await expect
			.element(page.getByRole('dialog', { name: messages.en.settingsTitle }))
			.toBeInTheDocument();
		await expect.element(page.getByLabelText(messages.en.language)).toHaveValue('en');
		await expect
			.element(page.getByRole('button', { name: messages.en.closeSettings }))
			.toBeInTheDocument();
	});

	it('reports the selected locale', async () => {
		const { onlocalechange } = renderDialog();

		await userEvent.selectOptions(page.getByLabelText(messages.ja.language), 'es');

		expect(onlocalechange).toHaveBeenCalledExactlyOnceWith('es');
	});

	it('checks the current theme and reports a new theme choice', async () => {
		const { onthemechange } = renderDialog({ themePreference: 'light' });

		await expect.element(page.getByRole('radio', { name: messages.ja.lightTheme })).toBeChecked();
		await page.getByTitle(messages.ja.darkTheme).click();

		expect(onthemechange).toHaveBeenCalledExactlyOnceWith('dark');
	});

	it('closes from the close button', async () => {
		const { onclose } = renderDialog();

		await page.getByRole('button', { name: messages.ja.closeSettings }).click();

		expect(onclose).toHaveBeenCalledOnce();
	});

	it('closes with Escape', async () => {
		const { onclose } = renderDialog();
		await expect.element(page.getByRole('dialog')).toHaveFocus();

		await userEvent.keyboard('{Escape}');

		expect(onclose).toHaveBeenCalledOnce();
	});

	it('closes when the backdrop is clicked but not when the dialog body is clicked', async () => {
		const { onclose } = renderDialog();

		await page.getByRole('heading', { name: messages.ja.settingsTitle }).click();
		expect(onclose).not.toHaveBeenCalled();

		// コンポーネントテストでは Tailwind を読み込まず背景が全画面にならないため、
		// イベントの target が背景そのものになるよう直接クリックする。
		const backdrop = document.querySelector<HTMLElement>('[role="presentation"]');
		if (!backdrop) throw new Error('Settings backdrop was not rendered');
		backdrop.click();
		expect(onclose).toHaveBeenCalledOnce();
	});

	it('keeps Tab focus inside the dialog', async () => {
		renderDialog({ themePreference: 'dark' });
		const closeButton = page.getByRole('button', {
			name: messages.ja.closeSettings
		});
		const lastRadio = page.getByRole('radio', { name: messages.ja.darkTheme });

		// ダイアログの初期フォーカスが閉じるボタンのフォーカスを奪わないよう、先に待つ。
		await expect.element(page.getByRole('dialog')).toHaveFocus();
		await closeButton.click();
		await expect.element(closeButton).toHaveFocus();
		await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
		await expect.element(lastRadio).toHaveFocus();

		await userEvent.keyboard('{Tab}');
		await expect.element(closeButton).toHaveFocus();
	});

	it('hides the update section outside the Tauri runtime', async () => {
		isTauriRuntime.mockReturnValue(false);
		renderDialog();

		await expect.element(page.getByRole('dialog')).toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: messages.ja.checkForUpdates }))
			.not.toBeInTheDocument();
	});

	it('shows the update section in the Tauri runtime', async () => {
		isTauriRuntime.mockReturnValue(true);
		renderDialog();

		await expect
			.element(page.getByRole('button', { name: messages.ja.checkForUpdates }))
			.toBeInTheDocument();
	});

	it('stays open while an update is installing so edits cannot race the restart', async () => {
		isTauriRuntime.mockReturnValue(true);
		checkForUpdate.mockResolvedValue({ version: '1.2.3', install: () => new Promise(() => {}) });
		const { onclose } = renderDialog();

		await page.getByRole('button', { name: messages.ja.checkForUpdates }).click();
		await page.getByRole('button', { name: messages.ja.installUpdate }).click();
		await expect
			.element(page.getByRole('button', { name: messages.ja.installUpdate }))
			.toBeDisabled();
		await userEvent.keyboard('{Escape}');
		document.querySelector<HTMLElement>('[role="presentation"]')?.click();

		expect(onclose).not.toHaveBeenCalled();
		await expect.element(page.getByRole('button', { name: messages.ja.closeSettings })).toBeDisabled();
	});

	it('makes the rest of the page inert and keeps focus in the dialog while installing', async () => {
		isTauriRuntime.mockReturnValue(true);
		checkForUpdate.mockResolvedValue({ version: '1.2.3', install: () => new Promise(() => {}) });
		const editor = document.createElement('button');
		editor.textContent = 'editor';
		renderDialog();
		// 実画面ではダイアログとページ本体は同じ親の直下に並ぶ。
		document.querySelector('[role="presentation"]')?.parentElement?.append(editor);

		try {
			await page.getByRole('button', { name: messages.ja.checkForUpdates }).click();
			expect(editor.inert).toBe(false);
			await page.getByRole('button', { name: messages.ja.installUpdate }).click();

			await vi.waitFor(() => expect(editor.inert).toBe(true));
			await expect.element(page.getByRole('dialog')).toHaveFocus();
			await userEvent.tab();
			expect(document.activeElement).not.toBe(editor);
			expect(page.getByRole('dialog').element().contains(document.activeElement)).toBe(true);
		} finally {
			editor.remove();
		}
	});
});
