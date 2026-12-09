import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import DbmlDiagram from './DbmlDiagram.svelte';

beforeEach(async () => {
	const viewportStyle = document.createElement('style');
	viewportStyle.dataset.diagramTestViewport = 'true';
	viewportStyle.textContent = '[role="application"] { width: 640px; height: 480px; }';
	document.head.appendChild(viewportStyle);
	await userEvent.unhover(document.body);
});

afterEach(() => {
	document.head.querySelector('[data-diagram-test-viewport]')?.remove();
});

const DBML_WITH_FIELD_NOTE = `
Table invites {
  id integer [pk]
  invitee_email varchar(255) [note: '招待対象のメールアドレス']
}
`;

const DBML_WITH_LONG_FIELD_NOTE = `
Table invitations {
  very_long_invitee_email_column_name_example custom_really_long_type_name [note: '招待対象のメールアドレスをここに詳しく記載します。表示が2行に収まりつつ最後は省略されることを確認します。']
}
`;

const DBML_WITH_MULTIPLE_TABLES = `
Table first_table {
  id integer [pk]
}

Table second_table {
  id integer [pk]
}
`;

class ControlledResizeObserver implements ResizeObserver {
	static instances = new Set<ControlledResizeObserver>();
	target: Element | undefined;

	constructor(private readonly callback: ResizeObserverCallback) {
		ControlledResizeObserver.instances.add(this);
	}

	observe(target: Element, _options?: ResizeObserverOptions): void {
		this.target = target;
	}
	unobserve(_target: Element): void {}
	disconnect(): void {
		ControlledResizeObserver.instances.delete(this);
	}
	takeRecords(): ResizeObserverEntry[] {
		return [];
	}

	trigger(): void {
		this.callback([], this);
	}

	static observerFor(target: Element): ControlledResizeObserver | undefined {
		return [...this.instances].find((instance) => instance.target === target);
	}
}

function readViewBox(svg: SVGSVGElement) {
	const values = svg.getAttribute('viewBox')?.split(/\s+/).map(Number);
	if (!values || values.length !== 4) throw new Error('SVG viewBox was not set');
	const [x, y, width, height] = values;
	return { x, y, width, height };
}

function waitForTwoFrames() {
	return new Promise<void>((resolve) => {
		requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
	});
}

describe('DbmlDiagram note tooltip', () => {
	it('shows the field name and type above the note content', async () => {
		const user = userEvent.setup();
		render(DbmlDiagram, { dbml: DBML_WITH_FIELD_NOTE });

		await expect.element(page.getByText('invites')).toBeInTheDocument();

		await user.hover(page.getByTestId('field-row-invites-invitee_email'));

		await expect.element(page.getByTestId('note-tooltip')).toBeInTheDocument();
		await expect
			.element(page.getByTestId('note-tooltip-field'))
			.toMatchTextContent('invitee_email');
		await expect.element(page.getByTestId('note-tooltip-type')).toMatchTextContent('varchar(255)');
		await expect
			.element(page.getByTestId('note-tooltip-note-0'))
			.toMatchTextContent('招待対象のメールアドレス');
	});

	it('truncates long header text and wraps long notes across two lines', async () => {
		const user = userEvent.setup();
		render(DbmlDiagram, { dbml: DBML_WITH_LONG_FIELD_NOTE });

		await expect.element(page.getByText('invitations')).toBeInTheDocument();

		await user.hover(
			page.getByTestId('field-row-invitations-very_long_invitee_email_column_name_example')
		);

		await expect
			.element(page.getByTestId('note-tooltip-field'))
			.toMatchTextContent('very_long_invitee_e…');
		await expect
			.element(page.getByTestId('note-tooltip-type'))
			.toMatchTextContent('custom_really_l…');
		await expect
			.element(page.getByTestId('note-tooltip-note-0'))
			.toMatchTextContent('招待対象のメールアドレスをここに詳しく記載します。表');
		await expect
			.element(page.getByTestId('note-tooltip-note-1'))
			.toMatchTextContent('示が2行に収まりつつ最後は省略されることを確認しま…');
	});
});

describe('DbmlDiagram keyboard access', () => {
	it('moves table selection with arrow keys and removes the selected table', async () => {
		const user = userEvent.setup();
		let updatedDbml = '';
		render(DbmlDiagram, {
			dbml: DBML_WITH_MULTIPLE_TABLES,
			onchange: (value) => (updatedDbml = value)
		});
		await user.click(document.querySelector('[role="application"]')!);
		expect(document.activeElement).toBe(document.querySelector('[role="application"]'));
		await user.keyboard('{ArrowRight}');
		await expect.element(page.getByText('選択中: first_table')).toBeInTheDocument();

		await user.keyboard('{ArrowRight}');
		await expect.element(page.getByText('選択中: second_table')).toBeInTheDocument();
		await user.keyboard('{Delete}');
		expect(updatedDbml).not.toContain('Table second_table');
	});

	it('keeps the DBML and notifies when the selected table cannot be removed', async () => {
		const user = userEvent.setup();
		const onchange = vi.fn();
		render(DbmlDiagram, {
			dbml: `${DBML_WITH_MULTIPLE_TABLES}\nTableGroup group {\n  first_table\n}\n`,
			onchange
		});
		await user.click(document.querySelector('[role="application"]')!);
		await user.keyboard('{ArrowRight}');
		await user.keyboard('{Delete}');

		expect(onchange).not.toHaveBeenCalled();
		await expect
			.element(page.getByTestId('diagram-mutation-error'))
			.toMatchTextContent('ダイアグラムから削除できませんでした');
		await expect.element(page.getByText('選択中: first_table')).toBeInTheDocument();

		await user.keyboard('{Escape}');
		await expect.element(page.getByTestId('diagram-mutation-error')).not.toBeInTheDocument();
	});

	it('hides the removal failure notice once the DBML changes', async () => {
		const user = userEvent.setup();
		const blockedDbml = `${DBML_WITH_MULTIPLE_TABLES}\nTableGroup group {\n  first_table\n}\n`;
		const { rerender } = await render(DbmlDiagram, { dbml: blockedDbml, onchange: vi.fn() });
		await user.click(document.querySelector('[role="application"]')!);
		await user.keyboard('{ArrowRight}');
		await user.keyboard('{Delete}');
		await expect.element(page.getByTestId('diagram-mutation-error')).toBeInTheDocument();

		await rerender({ dbml: DBML_WITH_MULTIPLE_TABLES });
		await expect.element(page.getByTestId('diagram-mutation-error')).not.toBeInTheDocument();
	});

	it('does not delete a diagram selection after focus moves to another field', async () => {
		const user = userEvent.setup();
		let updatedDbml = '';
		render(DbmlDiagram, {
			dbml: DBML_WITH_MULTIPLE_TABLES,
			onchange: (value) => (updatedDbml = value)
		});
		await user.click(document.querySelector('[role="application"]')!);
		expect(document.activeElement).toBe(document.querySelector('[role="application"]'));
		await user.keyboard('{ArrowRight}');

		const editorField = document.createElement('textarea');
		document.body.appendChild(editorField);
		editorField.focus();
		await user.keyboard('{Delete}');

		expect(updatedDbml).toBe('');
		await expect.element(page.getByText('選択中: first_table')).toBeInTheDocument();
		editorField.remove();
	});

	it('initializes a hidden diagram and preserves pan and zoom when it resizes', async () => {
		const hiddenDiagramStyle = document.createElement('style');
		hiddenDiagramStyle.textContent =
			'body[data-hidden-diagram-test] [role="application"] { width: 0 !important; height: 0 !important; }';
		document.head.appendChild(hiddenDiagramStyle);
		document.body.dataset.hiddenDiagramTest = 'true';
		vi.stubGlobal('ResizeObserver', ControlledResizeObserver);

		try {
			render(DbmlDiagram, { dbml: DBML_WITH_MULTIPLE_TABLES });
			const diagram = document.querySelector<HTMLElement>('[role="application"]');
			const svg = diagram?.querySelector<SVGSVGElement>('svg');
			if (!diagram || !svg) throw new Error('Diagram SVG was not rendered');
			diagram.id = 'dbml-hidden-diagram-test';
			expect(svg.getAttribute('viewBox')).toBe('0 0 0 0');

			diagram.style.width = '640px';
			diagram.style.height = '480px';
			hiddenDiagramStyle.remove();
			ControlledResizeObserver.observerFor(diagram)?.trigger();
			await waitForTwoFrames();

			expect({ width: diagram.clientWidth, height: diagram.clientHeight }).toEqual({
				width: 640,
				height: 480
			});
			expect(svg.getAttribute('viewBox')).toBe('0 0 640 480');

			const center = { x: 320, y: 240 };
			diagram.dispatchEvent(
				new WheelEvent('wheel', {
					bubbles: true,
					cancelable: true,
					ctrlKey: true,
					deltaY: -1,
					clientX: diagram.getBoundingClientRect().left + center.x,
					clientY: diagram.getBoundingClientRect().top + center.y
				})
			);
			await waitForTwoFrames();
			diagram.dispatchEvent(
				new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 10, deltaY: 6 })
			);
			await waitForTwoFrames();
			const beforeResize = readViewBox(svg);

			diagram.style.width = '800px';
			diagram.style.height = '600px';
			ControlledResizeObserver.observerFor(diagram)?.trigger();
			await waitForTwoFrames();
			const afterResize = readViewBox(svg);

			expect(afterResize.width / 800).toBeCloseTo(beforeResize.width / 640);
			expect(afterResize.height / 600).toBeCloseTo(beforeResize.height / 480);
			expect(afterResize.x + afterResize.width / 2).toBeCloseTo(
				beforeResize.x + beforeResize.width / 2
			);
			expect(afterResize.y + afterResize.height / 2).toBeCloseTo(
				beforeResize.y + beforeResize.height / 2
			);
			expect(afterResize.x).not.toBe(0);
		} finally {
			hiddenDiagramStyle.remove();
			delete document.body.dataset.hiddenDiagramTest;
			vi.unstubAllGlobals();
		}
	});

	it('announces a syntax error to assistive technology', async () => {
		render(DbmlDiagram, { dbml: 'Table users {' });
		await expect.element(page.getByRole('alert')).toBeInTheDocument();
	});
});

describe('DbmlDiagram relation creation by dragging', () => {
	const DBML_WITH_UNLINKED_TABLES = `
Table users {
  id integer [pk]
}

Table posts {
  id integer [pk]
  user_id integer
}
`;

	// The unit-test page has no Tailwind, so `sr-only` text would push the SVG down and break the
	// container-to-SVG coordinate mapping that real drags rely on.
	beforeEach(() => {
		const style = document.createElement('style');
		style.dataset.diagramTestScreenReader = 'true';
		style.textContent =
			'.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; }';
		document.head.appendChild(style);
	});

	afterEach(() => {
		document.head.querySelector('[data-diagram-test-screen-reader]')?.remove();
	});

	function fieldRow(tableName: string, fieldName: string): Element {
		const row = document.querySelector(`[data-testid="field-row-${tableName}-${fieldName}"]`);
		if (!row) throw new Error(`field row ${tableName}.${fieldName} was not rendered`);
		return row;
	}

	function center(element: Element) {
		const rect = element.getBoundingClientRect();
		return { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
	}

	async function dragField(from: Element, to: Element) {
		await waitForTwoFrames();
		const start = center(from);
		const end = center(to);
		const container = document.querySelector('[role="application"]')!;
		from.dispatchEvent(new MouseEvent('mousedown', { ...start, button: 0, bubbles: true }));
		container.dispatchEvent(new MouseEvent('mousemove', { ...end, bubbles: true }));
		window.dispatchEvent(new MouseEvent('mouseup', { ...end, bubbles: true }));
		await waitForTwoFrames();
	}

	it('appends a Ref when the drag connects two unlinked fields', async () => {
		const onchange = vi.fn();
		render(DbmlDiagram, { dbml: DBML_WITH_UNLINKED_TABLES, onchange });
		await expect.element(page.getByTestId('field-row-posts-user_id')).toBeInTheDocument();

		await dragField(fieldRow('posts', 'user_id'), fieldRow('users', 'id'));

		expect(onchange).toHaveBeenCalledOnce();
		expect(onchange.mock.calls[0][0]).toContain('Ref: posts.user_id > users.id');
		await expect.element(page.getByTestId('diagram-mutation-error')).not.toBeInTheDocument();
	});

	it('keeps the DBML and notifies when the new Ref duplicates an existing one', async () => {
		const onchange = vi.fn();
		const linkedDbml = `${DBML_WITH_UNLINKED_TABLES}\nRef: posts.user_id > users.id\n`;
		render(DbmlDiagram, { dbml: linkedDbml, onchange });
		await expect.element(page.getByTestId('field-row-posts-user_id')).toBeInTheDocument();

		await dragField(fieldRow('posts', 'user_id'), fieldRow('users', 'id'));

		expect(onchange).not.toHaveBeenCalled();
		await expect
			.element(page.getByTestId('diagram-mutation-error'))
			.toMatchTextContent('関連を追加できませんでした');
	});

	it('hides the connection failure notice once the DBML changes', async () => {
		const linkedDbml = `${DBML_WITH_UNLINKED_TABLES}\nRef: posts.user_id > users.id\n`;
		const { rerender } = await render(DbmlDiagram, { dbml: linkedDbml, onchange: vi.fn() });
		await expect.element(page.getByTestId('field-row-posts-user_id')).toBeInTheDocument();
		await dragField(fieldRow('posts', 'user_id'), fieldRow('users', 'id'));
		await expect.element(page.getByTestId('diagram-mutation-error')).toBeInTheDocument();

		await rerender({ dbml: DBML_WITH_UNLINKED_TABLES });
		await expect.element(page.getByTestId('diagram-mutation-error')).not.toBeInTheDocument();
	});
});

describe('DbmlDiagram tables with the same name in different schemas', () => {
	const DBML_WITH_SAME_NAME_TABLES = `
Table a.users {
  id integer [pk]
}

Table b.users {
  id integer [pk]
}

Table a.posts {
  id integer [pk]
  user_id integer
}

Table b.posts {
  id integer [pk]
  user_id integer
}

Ref: a.posts.user_id > a.users.id
Ref: b.posts.user_id > b.users.id
`;

	const DBML_WITHOUT_REFS = `
Table a.users {
  id integer [pk]
}

Table b.users {
  id integer [pk]
}

Table b.posts {
  id integer [pk]
  user_id integer
}
`;

	// The unit-test page has no Tailwind, so `sr-only` text would push the SVG down and break the
	// container-to-SVG coordinate mapping that real drags rely on.
	beforeEach(() => {
		const style = document.createElement('style');
		style.dataset.diagramTestScreenReader = 'true';
		style.textContent =
			'.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; }';
		document.head.appendChild(style);
	});

	afterEach(() => {
		document.head.querySelector('[data-diagram-test-screen-reader]')?.remove();
	});

	function byTestId(testId: string): Element {
		const element = document.querySelector(`[data-testid="${testId}"]`);
		if (!element) throw new Error(`${testId} was not rendered`);
		return element;
	}

	function center(element: Element) {
		const rect = element.getBoundingClientRect();
		return { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
	}

	async function dragBetween(from: Element, to: Element) {
		await waitForTwoFrames();
		const start = center(from);
		const end = center(to);
		const container = document.querySelector('[role="application"]')!;
		from.dispatchEvent(new MouseEvent('mousedown', { ...start, button: 0, bubbles: true }));
		container.dispatchEvent(new MouseEvent('mousemove', { ...end, bubbles: true }));
		window.dispatchEvent(new MouseEvent('mouseup', { ...end, bubbles: true }));
		await waitForTwoFrames();
	}

	it('removes only the selected schema table', async () => {
		const user = userEvent.setup();
		const onchange = vi.fn();
		render(DbmlDiagram, { dbml: DBML_WITH_SAME_NAME_TABLES, onchange });
		await user.click(document.querySelector('[role="application"]')!);
		// Tables are ordered by schema: a.users, a.posts, b.users, b.posts.
		await user.keyboard('{ArrowRight}');
		await user.keyboard('{ArrowRight}');
		await user.keyboard('{ArrowRight}');
		await expect.element(page.getByText('選択中: b.users')).toBeInTheDocument();
		await user.keyboard('{Delete}');

		expect(onchange).toHaveBeenCalledOnce();
		const updated: string = onchange.mock.calls[0][0];
		expect(updated).toContain('Table a.users');
		expect(updated).not.toContain('Table b.users');
		expect(updated).toContain('Ref: a.posts.user_id > a.users.id');
		expect(updated).not.toContain('b.posts.user_id > b.users.id');
	});

	it('moves only the dragged schema table', async () => {
		render(DbmlDiagram, { dbml: DBML_WITHOUT_REFS });
		await expect.element(page.getByTestId('table-header-a.users')).toBeInTheDocument();
		const firstBefore = byTestId('table-header-a.users').getBoundingClientRect();
		const secondBefore = byTestId('table-header-b.users').getBoundingClientRect();

		const secondHeader = byTestId('table-header-b.users');
		await waitForTwoFrames();
		const start = center(secondHeader);
		const container = document.querySelector('[role="application"]')!;
		secondHeader.dispatchEvent(new MouseEvent('mousedown', { ...start, button: 0, bubbles: true }));
		container.dispatchEvent(
			new MouseEvent('mousemove', {
				clientX: start.clientX,
				clientY: start.clientY + 120,
				bubbles: true
			})
		);
		window.dispatchEvent(
			new MouseEvent('mouseup', {
				clientX: start.clientX,
				clientY: start.clientY + 120,
				bubbles: true
			})
		);
		await waitForTwoFrames();

		const firstAfter = byTestId('table-header-a.users').getBoundingClientRect();
		const secondAfter = byTestId('table-header-b.users').getBoundingClientRect();
		expect(firstAfter.top).toBe(firstBefore.top);
		expect(secondAfter.top - secondBefore.top).toBeGreaterThan(100);
	});

	it('draws each ref between the tables of its own schema', async () => {
		render(DbmlDiagram, { dbml: DBML_WITH_SAME_NAME_TABLES });
		await expect
			.element(page.getByTestId('ref-line-a.posts.user_id-a.users.id'))
			.toBeInTheDocument();

		const first = byTestId('ref-line-a.posts.user_id-a.users.id').getAttribute('d');
		const second = byTestId('ref-line-b.posts.user_id-b.users.id').getAttribute('d');
		expect(first).not.toBe(second);
	});

	it('selects only the clicked ref', async () => {
		render(DbmlDiagram, { dbml: DBML_WITH_SAME_NAME_TABLES, onchange: vi.fn() });
		await expect
			.element(page.getByTestId('ref-hit-b.posts.user_id-b.users.id'))
			.toBeInTheDocument();

		byTestId('ref-hit-b.posts.user_id-b.users.id').dispatchEvent(
			new MouseEvent('mousedown', { button: 0, bubbles: true })
		);
		await waitForTwoFrames();

		expect(byTestId('ref-line-b.posts.user_id-b.users.id').getAttribute('stroke-width')).toBe(
			'2.5'
		);
		expect(byTestId('ref-line-a.posts.user_id-a.users.id').getAttribute('stroke-width')).toBe(
			'1.5'
		);
	});

	it('adds a ref between the fields of the dragged schema tables', async () => {
		const onchange = vi.fn();
		render(DbmlDiagram, { dbml: DBML_WITHOUT_REFS, onchange });
		await expect.element(page.getByTestId('field-row-b.posts-user_id')).toBeInTheDocument();

		await dragBetween(byTestId('field-row-b.posts-user_id'), byTestId('field-row-b.users-id'));

		expect(onchange).toHaveBeenCalledOnce();
		expect(onchange.mock.calls[0][0]).toContain('Ref: b.posts.user_id > b.users.id');
	});
});
