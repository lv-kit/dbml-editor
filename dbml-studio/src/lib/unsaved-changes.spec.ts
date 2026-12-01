import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	isTauri: vi.fn(),
	confirm: vi.fn()
}));

vi.mock('@tauri-apps/api/core', () => ({
	isTauri: mocks.isTauri
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
	confirm: mocks.confirm,
	open: vi.fn(),
	save: vi.fn()
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
	readTextFile: vi.fn(),
	writeTextFile: vi.fn()
}));

import { confirmDiscardChanges } from './unsaved-changes';

describe('confirmDiscardChanges', () => {
	const browserConfirm = vi.fn();

	beforeEach(() => {
		vi.clearAllMocks();
		vi.stubGlobal('window', { confirm: browserConfirm });
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('asks through the native dialog in Tauri', async () => {
		mocks.isTauri.mockReturnValue(true);
		mocks.confirm.mockResolvedValue(false);

		await expect(confirmDiscardChanges('Discard?', 'Unsaved')).resolves.toBe(false);

		expect(mocks.confirm).toHaveBeenCalledWith('Discard?', { title: 'Unsaved', kind: 'warning' });
		expect(browserConfirm).not.toHaveBeenCalled();
	});

	it('asks through window.confirm outside Tauri', async () => {
		mocks.isTauri.mockReturnValue(false);
		browserConfirm.mockReturnValue(true);

		await expect(confirmDiscardChanges('Discard?', 'Unsaved')).resolves.toBe(true);

		expect(browserConfirm).toHaveBeenCalledWith('Discard?');
		expect(mocks.confirm).not.toHaveBeenCalled();
	});
});
