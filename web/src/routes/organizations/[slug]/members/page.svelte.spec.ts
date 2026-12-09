import { page, userEvent } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComponentProps } from 'svelte';
import type { ActionResult, SubmitFunction } from '$app/forms';
import MembersPage from './+page.svelte';

const nextResult = vi.hoisted(() => ({
	current: {
		type: 'success',
		status: 200,
		location: '/organizations/example/members'
	} as ActionResult
}));

// The real enhance posts with fetch and decodes the response with the client app's transport,
// which is not initialised in an isolated component render. This stub hands the page's submit
// callback a fixed ActionResult so the callback's own handling can be checked.
vi.mock('$app/forms', () => ({
	enhance: (formElement: HTMLFormElement, submit: SubmitFunction) => {
		const onSubmit = async (event: SubmitEvent) => {
			event.preventDefault();
			const controller = new AbortController();
			const callback = await submit({
				action: new URL(formElement.action),
				formData: new FormData(formElement),
				formElement,
				controller,
				submitter: event.submitter,
				cancel: () => controller.abort()
			});
			if (typeof callback === 'function') {
				await callback({
					action: new URL(formElement.action),
					formData: new FormData(formElement),
					formElement,
					result: nextResult.current,
					update: async () => {}
				});
			}
		};
		formElement.addEventListener('submit', onSubmit);
		return { destroy: () => formElement.removeEventListener('submit', onSubmit) };
	}
}));

type MembersPageProps = ComponentProps<typeof MembersPage>;

function renderAsOwner() {
	const props: MembersPageProps = {
		data: {
			session: null,
			org: {
				id: 1,
				name: '株式会社サンプル',
				slug: 'sample',
				createdAt: new Date('2026-01-01T00:00:00Z'),
				deletedAt: null
			},
			members: [
				{ id: 1, name: '山田 太郎', email: 'taro@example.com', role: 'owner' },
				{ id: 2, name: '佐藤 花子', email: 'hanako@example.com', role: 'member' }
			],
			currentUser: { id: 1, name: '山田 太郎', email: 'taro@example.com', role: 'owner' }
		},
		form: null
	};
	return render(MembersPage, props);
}

describe('/organizations/[slug]/members page', () => {
	it('labels each role select with the member name and shows the current role', async () => {
		await renderAsOwner();

		await expect
			.element(page.getByRole('combobox', { name: '佐藤 花子の権限' }))
			.toHaveValue('member');
	});

	it('puts the role select back to the current role when the update is rejected', async () => {
		nextResult.current = {
			type: 'failure',
			status: 403,
			location: '/organizations/example/members',
			data: { error: '権限がありません' }
		};
		await renderAsOwner();
		const roleSelect = page.getByRole('combobox', { name: '佐藤 花子の権限' });

		await userEvent.selectOptions(roleSelect, 'admin');

		await expect.element(roleSelect).toHaveValue('member');
	});

	it('keeps the chosen role when the update succeeds', async () => {
		nextResult.current = {
			type: 'success',
			status: 200,
			location: '/organizations/example/members'
		};
		await renderAsOwner();
		const roleSelect = page.getByRole('combobox', { name: '佐藤 花子の権限' });

		await userEvent.selectOptions(roleSelect, 'admin');

		await expect.element(roleSelect).toHaveValue('admin');
	});
});
