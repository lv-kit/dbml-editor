import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComponentProps } from 'svelte';
import { isFileSystemAccessSupported, openDbmlFile } from '#lib/file-system.js';
import ProjectPage from './+page.svelte';

vi.mock('#lib/file-system.js', { spy: true });
// Outside the router, beforeNavigate never fires, so the test captures the registered callback.
const navigationHooks = vi.hoisted(() => ({
	beforeNavigate: null as ((navigation: FakeNavigation) => void) | null
}));
type FakeNavigation = { type: string; cancel: () => void };
vi.mock('$app/navigation', () => ({
	beforeNavigate: (callback: (navigation: FakeNavigation) => void) => {
		navigationHooks.beforeNavigate = callback;
	}
}));
// SvelteKit's deserialize needs the client app's transport decoders, which are not initialised
// when the component is rendered in isolation. The test responses carry plain JSON data instead.
vi.mock('$app/forms', () => ({
	deserialize: (text: string) => JSON.parse(text)
}));

afterEach(() => {
	vi.resetAllMocks();
	navigationHooks.beforeNavigate = null;
});

type ProjectPageProps = ComponentProps<typeof ProjectPage>;
type ProjectRecord = ProjectPageProps['data']['project'];

function createProject(overrides: Partial<ProjectRecord>): ProjectRecord {
	const timestamp = new Date('2026-01-01T00:00:00Z');
	return {
		id: 1,
		name: 'Project One',
		dbmlContent: '',
		userId: 1,
		createdAt: timestamp,
		updatedAt: timestamp,
		deletedAt: null,
		...overrides
	};
}

function createPageProps(project: ProjectRecord): ProjectPageProps {
	return {
		data: { session: null, project },
		params: { id: String(project.id) },
		form: null
	};
}

function actionResponse(result: Record<string, unknown>): Response {
	return new Response(JSON.stringify(result), {
		status: 200,
		headers: { 'content-type': 'application/json' }
	});
}

function renderProjectPage(project: ProjectRecord) {
	return render(ProjectPage, {
		props: createPageProps(project),
		context: new Map([['darkMode', { isDark: false, toggle: () => {} }]])
	});
}

const saveStatus = () => page.getByTestId('save-status');

describe('/projects/[id] page', () => {
	it('keeps unsaved edits when the load data of the same project is invalidated', async () => {
		const screen = await renderProjectPage(createProject({ id: 1, dbmlContent: '' }));

		await page.getByRole('button', { name: /新規作成/ }).click();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');

		await screen.rerender(createPageProps(createProject({ id: 1, dbmlContent: '' })));

		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');
		await expect.element(page.getByRole('button', { name: /新規作成/ })).not.toBeInTheDocument();
	});

	it('keeps unsaved edits but shows the latest name when the same project reloads with new content', async () => {
		const screen = await renderProjectPage(
			createProject({ id: 1, name: 'Project One', dbmlContent: '' })
		);

		await page.getByRole('button', { name: /新規作成/ }).click();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');

		await screen.rerender(
			createPageProps(
				createProject({
					id: 1,
					name: 'Renamed Project',
					dbmlContent: 'Table from_server {\n  id integer\n}\n'
				})
			)
		);

		await expect.element(page.getByText('Renamed Project')).toBeVisible();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');
		await expect
			.element(page.getByText('新しいDBMLスキーマを作成してください', { exact: false }).first())
			.toBeVisible();
		await expect.element(page.getByText(/from_server/).first()).not.toBeInTheDocument();
	});

	it('switches to the content of another project on navigation', async () => {
		const screen = await renderProjectPage(
			createProject({ id: 1, name: 'Project One', dbmlContent: '' })
		);

		await page.getByRole('button', { name: /新規作成/ }).click();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');

		await screen.rerender(
			createPageProps(
				createProject({
					id: 2,
					name: 'Project Two',
					dbmlContent: 'Table second {\n  id integer\n}\n'
				})
			)
		);

		await expect.element(page.getByText('Project Two')).toBeVisible();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'saved');
		await expect.element(page.getByText(/Table second/).first()).toBeVisible();
		await expect
			.element(page.getByText('新しいDBMLスキーマを作成してください', { exact: false }).first())
			.not.toBeInTheDocument();
	});

	it('drops the opened local file handle when navigating to another project', async () => {
		const storageRoot = await navigator.storage.getDirectory();
		const localFileHandle = await storageRoot.getFileHandle('project-one.dbml', { create: true });
		onTestFinished(() => storageRoot.removeEntry('project-one.dbml'));
		vi.mocked(isFileSystemAccessSupported).mockReturnValue(true);
		vi.mocked(openDbmlFile).mockResolvedValue({
			content: 'Table local_file {\n  id integer\n}\n',
			handle: localFileHandle,
			fileName: 'project-one.dbml'
		});

		const screen = await renderProjectPage(
			createProject({ id: 1, name: 'Project One', dbmlContent: '' })
		);

		await page.getByRole('button', { name: /ファイルを開く/ }).click();
		await expect.element(page.getByTestId('overwrite-button')).toBeVisible();

		await screen.rerender(
			createPageProps(
				createProject({
					id: 2,
					name: 'Project Two',
					dbmlContent: 'Table second {\n  id integer\n}\n'
				})
			)
		);

		await expect.element(page.getByText('Project Two')).toBeVisible();
		await expect.element(page.getByTestId('overwrite-button')).not.toBeInTheDocument();
	});

	it('returns to the start screen when navigating to a project without content', async () => {
		const screen = await renderProjectPage(createProject({ id: 1, dbmlContent: '' }));

		await page.getByRole('button', { name: /新規作成/ }).click();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');

		await screen.rerender(
			createPageProps(createProject({ id: 3, name: 'Empty Project', dbmlContent: '' }))
		);

		await expect.element(page.getByRole('button', { name: /新規作成/ })).toBeVisible();
		await expect.element(page.getByText('Empty Project')).toBeVisible();
	});

	it('keeps edits made while saving as unsaved and sends only the content at save start', async () => {
		let resolveSave: (response: Response) => void = () => {};
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
			() =>
				new Promise<Response>((resolve) => {
					resolveSave = resolve;
				})
		);
		onTestFinished(() => fetchSpy.mockRestore());

		await renderProjectPage(
			createProject({ id: 1, dbmlContent: 'Table saved {\n  id integer\n}\n' })
		);
		const editor = page.getByRole('textbox', { name: 'DBMLコード' });

		await editor.click();
		await userEvent.keyboard('{Control>}{End}{/Control}// before save{Escape}');
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');

		await page.getByRole('button', { name: /^保存/ }).click();
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'saving');

		editor.element().focus();
		await userEvent.keyboard('{Control>}{End}{/Control}// while saving');
		resolveSave(actionResponse({ type: 'success', status: 200 }));

		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');
		const body = fetchSpy.mock.calls[0]?.[1]?.body;
		expect(body).toBeInstanceOf(FormData);
		const sentContent = (body as FormData).get('dbmlContent');
		expect(sentContent).toContain('// before save');
		expect(sentContent).not.toContain('// while saving');
	});

	it('keeps content unsaved and shows the reason when the save action fails', async () => {
		// JSON form action failures arrive with HTTP 200, so the result type decides the outcome.
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			actionResponse({
				type: 'failure',
				status: 401,
				data: { error: '認証が必要です' }
			})
		);
		onTestFinished(() => fetchSpy.mockRestore());

		await renderProjectPage(
			createProject({ id: 1, dbmlContent: 'Table saved {\n  id integer\n}\n' })
		);
		const editor = page.getByRole('textbox', { name: 'DBMLコード' });
		await editor.click();
		await userEvent.keyboard('{Control>}{End}{/Control}// edit{Escape}');

		await page.getByRole('button', { name: /^保存/ }).click();

		await expect
			.element(page.getByRole('alert'))
			.toMatchTextContent('保存に失敗しました: 認証が必要です');
		await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');
		const headers = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
		expect(headers.get('accept')).toBe('application/json');
		expect(headers.get('x-sveltekit-action')).toBe('true');
	});

	it('marks content saved only after a successful save action', async () => {
		const fetchSpy = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(actionResponse({ type: 'success', status: 200 }));
		onTestFinished(() => fetchSpy.mockRestore());

		await renderProjectPage(
			createProject({ id: 1, dbmlContent: 'Table saved {\n  id integer\n}\n' })
		);
		const editor = page.getByRole('textbox', { name: 'DBMLコード' });
		await editor.click();
		await userEvent.keyboard('{Control>}{End}{/Control}// edit{Escape}');

		await page.getByRole('button', { name: /^保存/ }).click();

		await expect.element(saveStatus()).toHaveAttribute('data-state', 'saved');
		await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
	});

	describe('unsaved edit guard', () => {
		async function renderEditedPage() {
			await renderProjectPage(createProject({ id: 1, dbmlContent: '' }));
			await page.getByRole('button', { name: /新規作成/ }).click();
			await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');
		}

		function navigate(type: string) {
			const cancel = vi.fn();
			navigationHooks.beforeNavigate?.({ type, cancel });
			return cancel;
		}

		it('cancels in-app navigation when the user declines to discard edits', async () => {
			await renderEditedPage();
			const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
			onTestFinished(() => confirmSpy.mockRestore());

			const cancel = navigate('link');

			expect(confirmSpy).toHaveBeenCalledOnce();
			expect(cancel).toHaveBeenCalledOnce();
		});

		it('lets in-app navigation continue when the user accepts discarding edits', async () => {
			await renderEditedPage();
			const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
			onTestFinished(() => confirmSpy.mockRestore());

			const cancel = navigate('goto');

			expect(confirmSpy).toHaveBeenCalledOnce();
			expect(cancel).not.toHaveBeenCalled();
		});

		it('does not ask for confirmation when nothing is edited', async () => {
			await renderProjectPage(
				createProject({ id: 1, dbmlContent: 'Table saved {\n  id integer\n}\n' })
			);
			const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
			onTestFinished(() => confirmSpy.mockRestore());

			const cancel = navigate('link');

			expect(confirmSpy).not.toHaveBeenCalled();
			expect(cancel).not.toHaveBeenCalled();
		});

		it('triggers the native prompt when leaving the page with unsaved edits', async () => {
			await renderEditedPage();
			const confirmSpy = vi.spyOn(window, 'confirm');
			onTestFinished(() => confirmSpy.mockRestore());

			const cancel = navigate('leave');

			expect(cancel).toHaveBeenCalledOnce();
			expect(confirmSpy).not.toHaveBeenCalled();
		});

		it('prevents unload only while edits are unsaved', async () => {
			await renderProjectPage(
				createProject({ id: 1, dbmlContent: 'Table saved {\n  id integer\n}\n' })
			);
			const cleanEvent = new Event('beforeunload', { cancelable: true });
			window.dispatchEvent(cleanEvent);
			expect(cleanEvent.defaultPrevented).toBe(false);

			const editor = page.getByRole('textbox', { name: 'DBMLコード' });
			await editor.click();
			await userEvent.keyboard('{Control>}{End}{/Control}// edit{Escape}');
			await expect.element(saveStatus()).toHaveAttribute('data-state', 'unsaved');

			const editedEvent = new Event('beforeunload', { cancelable: true });
			window.dispatchEvent(editedEvent);
			expect(editedEvent.defaultPrevented).toBe(true);
		});
	});

	describe('DBML validation', () => {
		it('shows the syntax error badge for broken DBML without a local file handle', async () => {
			await renderProjectPage(createProject({ id: 1, dbmlContent: 'Table broken {' }));

			await expect.element(page.getByText('DBMLエラー')).toBeVisible();
		});

		it('hides the syntax error badge for valid DBML', async () => {
			await renderProjectPage(
				createProject({ id: 1, dbmlContent: 'Table fine {\n  id integer\n}\n' })
			);

			await expect.element(saveStatus()).toBeVisible();
			await expect.element(page.getByText('DBMLエラー')).not.toBeInTheDocument();
		});
	});

	describe('opening a local file', () => {
		it('shows the reason when the File System Access API fails to open a file', async () => {
			vi.mocked(isFileSystemAccessSupported).mockReturnValue(true);
			vi.mocked(openDbmlFile).mockRejectedValue(new Error('permission denied'));
			await renderProjectPage(createProject({ id: 1, dbmlContent: '' }));

			await page.getByRole('button', { name: /ファイルを開く/ }).click();

			await expect
				.element(page.getByRole('alert'))
				.toMatchTextContent('ファイルを開けませんでした: permission denied');
			await expect.element(page.getByRole('button', { name: /新規作成/ })).toBeVisible();
		});

		it('clears the open error once a new schema is started', async () => {
			vi.mocked(isFileSystemAccessSupported).mockReturnValue(true);
			vi.mocked(openDbmlFile).mockRejectedValue(new Error('permission denied'));
			await renderProjectPage(createProject({ id: 1, dbmlContent: '' }));
			await page.getByRole('button', { name: /ファイルを開く/ }).click();
			await expect.element(page.getByRole('alert')).toBeVisible();

			await page.getByRole('button', { name: /新規作成/ }).click();

			await expect.element(saveStatus()).toBeVisible();
			await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
		});

		it('stays silent when the user cancels the file picker', async () => {
			vi.mocked(isFileSystemAccessSupported).mockReturnValue(true);
			vi.mocked(openDbmlFile).mockRejectedValue(new DOMException('cancelled', 'AbortError'));
			await renderProjectPage(createProject({ id: 1, dbmlContent: '' }));

			await page.getByRole('button', { name: /ファイルを開く/ }).click();

			await expect.element(page.getByRole('button', { name: /新規作成/ })).toBeVisible();
			await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
		});

		it('shows the reason when reading a file chosen through the input fails', async () => {
			vi.mocked(isFileSystemAccessSupported).mockReturnValue(false);
			const readSpy = vi.spyOn(Blob.prototype, 'text').mockRejectedValue(new Error('read failed'));
			onTestFinished(() => readSpy.mockRestore());
			await renderProjectPage(createProject({ id: 1, dbmlContent: '' }));

			const input = document.querySelector<HTMLInputElement>('input[type="file"]');
			const transfer = new DataTransfer();
			transfer.items.add(new File(['Table a {}'], 'a.dbml'));
			if (input) input.files = transfer.files;
			input?.dispatchEvent(new Event('change', { bubbles: true }));

			await expect
				.element(page.getByRole('alert'))
				.toMatchTextContent('ファイルを読み込めませんでした: read failed');
			// Clearing the value lets the user pick the same file again and fire another change event.
			expect(input?.value).toBe('');
		});
	});
});
