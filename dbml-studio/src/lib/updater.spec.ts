import { beforeEach, describe, expect, it, vi } from 'vitest';

const { check, relaunch, isTauri } = vi.hoisted(() => ({
	check: vi.fn(),
	relaunch: vi.fn(),
	isTauri: vi.fn()
}));

vi.mock('@tauri-apps/plugin-updater', () => ({ check }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri }));

import { checkForUpdate, describeUpdateError, formatUpdateMessage } from './updater';

describe('checkForUpdate', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		isTauri.mockReturnValue(true);
	});

	it('returns null when no newer version exists', async () => {
		check.mockResolvedValue(null);

		await expect(checkForUpdate()).resolves.toBeNull();
	});

	it('refuses to run outside the Tauri runtime without calling the plugin', async () => {
		isTauri.mockReturnValue(false);

		await expect(checkForUpdate()).rejects.toThrow('Tauri');
		expect(check).not.toHaveBeenCalled();
	});

	it('propagates a failed check so the caller can show it', async () => {
		check.mockRejectedValue(new Error('network down'));

		await expect(checkForUpdate()).rejects.toThrow('network down');
	});

	it('reports the version and installs then relaunches, reporting progress', async () => {
		const downloadAndInstall = vi.fn(async (onEvent: (event: unknown) => void) => {
			onEvent({ event: 'Started', data: { contentLength: 100 } });
			onEvent({ event: 'Progress', data: { chunkLength: 40 } });
			onEvent({ event: 'Progress', data: { chunkLength: 60 } });
			onEvent({ event: 'Finished' });
		});
		check.mockResolvedValue({ version: '1.2.3', downloadAndInstall });
		const progress = vi.fn();

		const update = await checkForUpdate();
		expect(update?.version).toBe('1.2.3');
		await update?.install(progress);

		expect(progress.mock.calls.map(([value]) => value)).toEqual([
			{ downloadedBytes: 0, totalBytes: 100 },
			{ downloadedBytes: 40, totalBytes: 100 },
			{ downloadedBytes: 100, totalBytes: 100 }
		]);
		expect(relaunch).toHaveBeenCalledOnce();
	});

	it('does not relaunch when the install fails', async () => {
		check.mockResolvedValue({
			version: '1.2.3',
			downloadAndInstall: vi.fn().mockRejectedValue(new Error('signature mismatch'))
		});

		const update = await checkForUpdate();

		await expect(update?.install(vi.fn())).rejects.toThrow('signature mismatch');
		expect(relaunch).not.toHaveBeenCalled();
	});
});

describe('formatUpdateMessage', () => {
	it('substitutes the version placeholder', () => {
		expect(formatUpdateMessage('v{version} available', '1.2.3')).toBe('v1.2.3 available');
	});
});

describe('describeUpdateError', () => {
	const fallback = 'unknown';

	it('uses the message of an Error', () => {
		expect(describeUpdateError(new Error('network down'), fallback)).toBe('network down');
	});

	it('uses a string reason as is, because the updater plugin rejects with strings', () => {
		expect(describeUpdateError('signature mismatch', fallback)).toBe('signature mismatch');
	});

	it.each([['', ''], ['   ', '']])('falls back for blank string %j', (reason) => {
		expect(describeUpdateError(reason, fallback)).toBe(fallback);
	});

	it.each([[undefined], [null], [42], [{ message: 'x' }]])('falls back for %j', (reason) => {
		expect(describeUpdateError(reason, fallback)).toBe(fallback);
	});

	it('falls back for an Error with an empty message', () => {
		expect(describeUpdateError(new Error(''), fallback)).toBe(fallback);
	});
});
