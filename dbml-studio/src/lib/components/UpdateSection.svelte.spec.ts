import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { messages } from '#lib/i18n.js';
import type { AvailableUpdate } from '#lib/updater.js';

const { checkForUpdate } = vi.hoisted(() => ({ checkForUpdate: vi.fn() }));

vi.mock('#lib/updater.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/updater.js')>()),
	checkForUpdate
}));

import UpdateSection from './UpdateSection.svelte';

const text = messages.ja;

function renderSection(confirmInstall: () => Promise<boolean> = async () => true) {
	return render(UpdateSection, { locale: 'ja', confirmInstall, oninstallingchange: vi.fn() });
}

describe('UpdateSection', () => {
	beforeEach(() => {
		vi.resetAllMocks();
	});

	it('reports that the app is up to date', async () => {
		checkForUpdate.mockResolvedValue(null);
		renderSection();

		await page.getByRole('button', { name: text.checkForUpdates }).click();

		await expect.element(page.getByText(text.upToDate)).toBeInTheDocument();
	});

	it('offers the new version and installs it on request', async () => {
		const install = vi.fn().mockResolvedValue(undefined);
		const update: AvailableUpdate = { version: '1.2.3', install };
		checkForUpdate.mockResolvedValue(update);
		renderSection();

		await page.getByRole('button', { name: text.checkForUpdates }).click();
		await expect.element(page.getByText('バージョン 1.2.3 が利用できます')).toBeInTheDocument();
		await page.getByRole('button', { name: text.installUpdate }).click();

		expect(install).toHaveBeenCalledOnce();
	});

	it('shows the failure reason when the check fails', async () => {
		checkForUpdate.mockRejectedValue(new Error('network down'));
		renderSection();

		await page.getByRole('button', { name: text.checkForUpdates }).click();

		await expect.element(page.getByRole('alert')).toMatchTextContent(text.updateCheckFailed);
		await expect.element(page.getByRole('alert')).toMatchTextContent('network down');
	});

	it('shows the failure reason when the install fails and allows retrying', async () => {
		const install = vi.fn().mockRejectedValue(new Error('signature mismatch'));
		checkForUpdate.mockResolvedValue({ version: '1.2.3', install });
		renderSection();

		await page.getByRole('button', { name: text.checkForUpdates }).click();
		await page.getByRole('button', { name: text.installUpdate }).click();

		await expect.element(page.getByRole('alert')).toMatchTextContent(text.updateInstallFailed);
		await expect.element(page.getByRole('alert')).toMatchTextContent('signature mismatch');
		await expect.element(page.getByRole('button', { name: text.installUpdate })).toBeEnabled();
	});

	it('shows the reason when the check rejects with a plain string', async () => {
		checkForUpdate.mockRejectedValue('signature mismatch');
		renderSection();

		await page.getByRole('button', { name: text.checkForUpdates }).click();

		await expect.element(page.getByRole('alert')).toMatchTextContent('signature mismatch');
		await expect.element(page.getByRole('alert')).not.toMatchTextContent(text.unknownError);
	});

	it('shows the reason when the install rejects with a plain string', async () => {
		const install = vi.fn().mockRejectedValue('404 Not Found');
		checkForUpdate.mockResolvedValue({ version: '1.2.3', install });
		renderSection();

		await page.getByRole('button', { name: text.checkForUpdates }).click();
		await page.getByRole('button', { name: text.installUpdate }).click();

		await expect.element(page.getByRole('alert')).toMatchTextContent('404 Not Found');
		await expect.element(page.getByRole('alert')).not.toMatchTextContent(text.unknownError);
	});

	it('does not install or restart when the user declines to discard unsaved changes', async () => {
		const install = vi.fn().mockResolvedValue(undefined);
		checkForUpdate.mockResolvedValue({ version: '1.2.3', install });
		const confirmInstall = vi.fn().mockResolvedValue(false);
		renderSection(confirmInstall);

		await page.getByRole('button', { name: text.checkForUpdates }).click();
		await page.getByRole('button', { name: text.installUpdate }).click();

		expect(confirmInstall).toHaveBeenCalledOnce();
		expect(install).not.toHaveBeenCalled();
		await expect.element(page.getByRole('button', { name: text.installUpdate })).toBeEnabled();
	});
});
