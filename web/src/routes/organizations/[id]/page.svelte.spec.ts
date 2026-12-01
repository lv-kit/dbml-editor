import { page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComponentProps } from 'svelte';
import OrganizationPage from './+page.svelte';

type OrganizationPageProps = ComponentProps<typeof OrganizationPage>;

function renderAsOwner() {
	const props: OrganizationPageProps = {
		data: {
			session: null,
			organization: {
				id: 1,
				name: '株式会社サンプル',
				slug: 'sample',
				createdAt: new Date('2026-01-01T00:00:00Z'),
				deletedAt: null
			},
			members: [],
			currentUser: { id: 1, role: 'owner', organizationId: 1 }
		},
		form: null
	};
	return render(OrganizationPage, props);
}

describe('/organizations/[id] page', () => {
	it('enables deletion only after the exact organization name is typed', async () => {
		await renderAsOwner();
		const confirmation = page.getByLabelText(/確認のため組織名/);
		const deleteButton = page.getByRole('button', { name: '組織を削除' });

		await expect.element(deleteButton).toBeDisabled();

		await userEvent.fill(confirmation, '株式会社');
		await expect.element(deleteButton).toBeDisabled();

		await userEvent.fill(confirmation, ' 株式会社サンプル ');
		await expect.element(deleteButton).toBeDisabled();

		await userEvent.fill(confirmation, '株式会社サンプル');
		await expect.element(deleteButton).toBeEnabled();
	});
});
