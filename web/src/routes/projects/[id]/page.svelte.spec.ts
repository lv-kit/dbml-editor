import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComponentProps } from 'svelte';
import { isFileSystemAccessSupported, openDbmlFile } from '$lib/file-system';
import ProjectPage from './+page.svelte';

vi.mock('$lib/file-system', { spy: true });

afterEach(() => {
	vi.resetAllMocks();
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
			.element(page.getByText('新しいDBMLスキーマを作成してください').first())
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
			.element(page.getByText('新しいDBMLスキーマを作成してください').first())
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
});
