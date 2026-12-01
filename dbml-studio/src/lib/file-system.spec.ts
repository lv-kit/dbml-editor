import { beforeEach, describe, expect, it, vi } from 'vitest';

const tauriMocks = vi.hoisted(() => ({
	isTauri: vi.fn(),
	open: vi.fn(),
	save: vi.fn(),
	readTextFile: vi.fn(),
	writeTextFile: vi.fn()
}));

vi.mock('@tauri-apps/api/core', () => ({
	isTauri: tauriMocks.isTauri
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
	open: tauriMocks.open,
	save: tauriMocks.save
}));

vi.mock('@tauri-apps/plugin-fs', () => ({
	readTextFile: tauriMocks.readTextFile,
	writeTextFile: tauriMocks.writeTextFile
}));

import {
	ensureDbmlExtension,
	exportDbmlFile,
	getFileName,
	isTauriRuntime,
	openDbmlFile,
	readBrowserDbmlFile,
	saveDbmlFile,
	saveDbmlFileAs
} from './file-system';

describe('file-system', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		tauriMocks.isTauri.mockReturnValue(true);
	});

	it('extracts file names from unix and windows paths', () => {
		expect(getFileName('/tmp/schema.dbml')).toBe('schema.dbml');
		expect(getFileName('C:\\tmp\\schema.dbml')).toBe('schema.dbml');
	});

	it('adds dbml extension when missing', () => {
		expect(ensureDbmlExtension('/tmp/schema')).toBe('/tmp/schema.dbml');
		expect(ensureDbmlExtension('/tmp/schema.DBML')).toBe('/tmp/schema.DBML');
	});

	it('detects the Tauri runtime', () => {
		expect(isTauriRuntime()).toBe(true);

		tauriMocks.isTauri.mockReturnValue(false);
		expect(isTauriRuntime()).toBe(false);
	});

	it('opens a selected dbml file', async () => {
		tauriMocks.open.mockResolvedValue('/tmp/schema.dbml');
		tauriMocks.readTextFile.mockResolvedValue('Table users {}');

		const document = await openDbmlFile();

		expect(tauriMocks.open).toHaveBeenCalledWith({
			multiple: false,
			directory: false,
			filters: [{ name: 'DBML', extensions: ['dbml'] }]
		});
		expect(tauriMocks.readTextFile).toHaveBeenCalledWith('/tmp/schema.dbml');
		expect(document).toEqual({
			content: 'Table users {}',
			path: '/tmp/schema.dbml',
			fileName: 'schema.dbml'
		});
	});

	it('returns null when open dialog is cancelled', async () => {
		tauriMocks.open.mockResolvedValue(null);

		await expect(openDbmlFile()).resolves.toBeNull();
		expect(tauriMocks.readTextFile).not.toHaveBeenCalled();
	});

	it('throws before opening a native dialog outside Tauri', async () => {
		tauriMocks.isTauri.mockReturnValue(false);

		await expect(openDbmlFile()).rejects.toThrow('Tauri環境ではないため');
		expect(tauriMocks.open).not.toHaveBeenCalled();
	});

	it('reads a dbml file selected by the browser file picker', async () => {
		const file = new File(['Table users {}'], 'schema.dbml', { type: 'text/plain' });

		await expect(readBrowserDbmlFile(file)).resolves.toEqual({
			content: 'Table users {}',
			path: null,
			fileName: 'schema.dbml'
		});
	});

	it('writes dbml content to the given path without changing it', async () => {
		await expect(saveDbmlFile('/tmp/schema.sql', 'Table users {}')).resolves.toBe(
			'/tmp/schema.sql'
		);

		expect(tauriMocks.writeTextFile).toHaveBeenCalledWith('/tmp/schema.sql', 'Table users {}');
	});

	it('saves dbml content to the exact path returned by the save dialog', async () => {
		tauriMocks.save.mockResolvedValue('/tmp/schema');

		const document = await saveDbmlFileAs('Table users {}', 'schema');

		expect(tauriMocks.save).toHaveBeenCalledWith({
			defaultPath: 'schema.dbml',
			filters: [{ name: 'DBML', extensions: ['dbml'] }]
		});
		expect(tauriMocks.writeTextFile).toHaveBeenCalledWith('/tmp/schema', 'Table users {}');
		expect(document).toEqual({
			content: 'Table users {}',
			path: '/tmp/schema',
			fileName: 'schema'
		});
	});

	it('returns null when save dialog is cancelled', async () => {
		tauriMocks.save.mockResolvedValue(null);

		await expect(saveDbmlFileAs('Table users {}')).resolves.toBeNull();
		expect(tauriMocks.writeTextFile).not.toHaveBeenCalled();
	});

	it('exports dbml content to the selected path and returns that path', async () => {
		tauriMocks.save.mockResolvedValue('/tmp/export.dbml');

		await expect(exportDbmlFile('Table users {}', 'schema.dbml')).resolves.toBe('/tmp/export.dbml');

		expect(tauriMocks.save).toHaveBeenCalledWith({
			defaultPath: 'schema.dbml',
			filters: [{ name: 'DBML', extensions: ['dbml'] }]
		});
		expect(tauriMocks.writeTextFile).toHaveBeenCalledWith('/tmp/export.dbml', 'Table users {}');
	});

	it('returns null when export dialog is cancelled', async () => {
		tauriMocks.save.mockResolvedValue(null);

		await expect(exportDbmlFile('Table users {}')).resolves.toBeNull();
		expect(tauriMocks.writeTextFile).not.toHaveBeenCalled();
	});

	it.each([
		['save', () => saveDbmlFile('/tmp/schema.dbml', 'Table users {}')],
		['save as', () => saveDbmlFileAs('Table users {}')],
		['export', () => exportDbmlFile('Table users {}')]
	])('rejects %s outside Tauri without touching native APIs', async (_name, action) => {
		tauriMocks.isTauri.mockReturnValue(false);

		await expect(action()).rejects.toThrow('Tauri環境ではないため');
		expect(tauriMocks.save).not.toHaveBeenCalled();
		expect(tauriMocks.writeTextFile).not.toHaveBeenCalled();
	});
});
