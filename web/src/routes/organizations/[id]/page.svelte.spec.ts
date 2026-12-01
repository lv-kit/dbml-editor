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
	// 1つのテストで入力を何度も繰り返すと、全体実行時の負荷で15秒の上限を超えることがあるため、
	// 入力値ごとにテストを分け、各テストの操作を1回の入力に抑える。
	function deletionControls() {
		return {
			confirmation: page.getByLabelText(/確認のため組織名/),
			deleteButton: page.getByRole('button', { name: '組織を削除' })
		};
	}

	it('keeps deletion disabled before anything is typed', async () => {
		await renderAsOwner();
		const { deleteButton } = deletionControls();

		await expect.element(deleteButton).toBeDisabled();
	});

	it.each(['株式会社', ' 株式会社サンプル '])(
		'keeps deletion disabled when %j is typed instead of the exact name',
		async (typedName) => {
			await renderAsOwner();
			const { confirmation, deleteButton } = deletionControls();

			await userEvent.fill(confirmation, typedName);

			await expect.element(deleteButton).toBeDisabled();
		}
	);

	it('enables deletion once the exact organization name is typed', async () => {
		await renderAsOwner();
		const { confirmation, deleteButton } = deletionControls();

		await userEvent.fill(confirmation, '株式会社サンプル');

		await expect.element(deleteButton).toBeEnabled();
	});
});
