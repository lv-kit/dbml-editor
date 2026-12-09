import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { eq } from 'drizzle-orm';
import { createDb, type DbClient } from '#lib/server/db/index.js';
import { applyLocalD1Migrations } from '#lib/server/db/local-d1-migrations.js';
import { authUser, organization, project, user } from '#lib/server/db/schema.js';
import { actions, load } from './+page.server';

type LoadEvent = Parameters<typeof load>[0];
type SaveEvent = Parameters<typeof actions.save>[0];
type TestSession = { uid: string; email: string } | null;

describe('project editor load and save with local D1', () => {
	let dispose: (() => Promise<void>) | undefined;
	let db: DbClient;
	let sequence = 0;

	beforeAll(async () => {
		const platform = await getPlatformProxy<{ DB: D1Database }>({
			configPath: resolve(process.cwd(), 'wrangler.jsonc'),
			persist: false,
			remoteBindings: false
		});
		dispose = platform.dispose;
		db = createDb(platform.env.DB);
		await applyLocalD1Migrations(platform.env.DB);
	});

	afterAll(async () => {
		await dispose?.();
	});

	async function createBusinessUser(params: {
		label: string;
		role: 'owner' | 'admin' | 'member';
		organizationId: number;
		deletedAt?: Date;
	}) {
		sequence += 1;
		const authUserId = `auth-${params.label}-${sequence}`;
		const email = `${params.label}-${sequence}@example.test`;
		await db.insert(authUser).values({
			id: authUserId,
			name: authUserId,
			email,
			emailVerified: true,
			createdAt: new Date(),
			updatedAt: new Date()
		});
		const [created] = await db
			.insert(user)
			.values({
				name: params.label,
				email,
				userType: 'corporate',
				role: params.role,
				organizationId: params.organizationId,
				authUserId,
				deletedAt: params.deletedAt
			})
			.returning({ id: user.id });
		return { id: created.id, session: { uid: authUserId, email } };
	}

	async function createFixture(label: string) {
		sequence += 1;
		const [createdOrganization] = await db
			.insert(organization)
			.values({ name: `${label} organization`, slug: `${label}-${sequence}` })
			.returning({ id: organization.id });
		const organizationId = createdOrganization.id;
		const projectOwner = await createBusinessUser({
			label: `${label}-project-owner`,
			role: 'member',
			organizationId
		});
		const organizationOwner = await createBusinessUser({
			label: `${label}-organization-owner`,
			role: 'owner',
			organizationId
		});
		const organizationAdmin = await createBusinessUser({
			label: `${label}-organization-admin`,
			role: 'admin',
			organizationId
		});
		const sameOrganizationMember = await createBusinessUser({
			label: `${label}-member`,
			role: 'member',
			organizationId
		});
		const [createdProject] = await db
			.insert(project)
			.values({
				name: `${label} project`,
				dbmlContent: 'Table original {}',
				userId: projectOwner.id
			})
			.returning({ id: project.id });
		return {
			organizationId,
			projectId: createdProject.id,
			projectOwner,
			organizationOwner,
			organizationAdmin,
			sameOrganizationMember
		};
	}

	function loadEvent(session: TestSession, projectId: string): LoadEvent {
		// load はこのイベントスタブの params と locals だけを読む。
		return { params: { id: projectId }, locals: { session, db } } as unknown as LoadEvent;
	}

	function saveEvent(
		session: TestSession,
		projectId: string,
		dbmlContent: string | null = 'Table saved {}'
	): SaveEvent {
		const formData = new FormData();
		if (dbmlContent !== null) formData.set('dbmlContent', dbmlContent);
		// save アクションはこのイベントスタブの request、params、locals だけを読む。
		return {
			request: new Request(`https://example.test/projects/${projectId}?/save`, {
				method: 'POST',
				body: formData
			}),
			params: { id: projectId },
			locals: { session, db }
		} as unknown as SaveEvent;
	}

	async function storedContent(projectId: number) {
		const [row] = await db
			.select({ dbmlContent: project.dbmlContent })
			.from(project)
			.where(eq(project.id, projectId));
		return row?.dbmlContent;
	}

	describe('load', () => {
		it('returns the project to its owner', async () => {
			const fixture = await createFixture('load-owner');

			const result = await load(loadEvent(fixture.projectOwner.session, String(fixture.projectId)));

			expect(result).toMatchObject({
				project: { id: fixture.projectId, dbmlContent: 'Table original {}' }
			});
		});

		it('redirects a member of the same organization who does not own the project', async () => {
			const fixture = await createFixture('load-member');

			await expect(
				load(loadEvent(fixture.sameOrganizationMember.session, String(fixture.projectId)))
			).rejects.toMatchObject({ status: 303, location: '/projects' });
		});

		it.each(['organizationOwner', 'organizationAdmin'] as const)(
			'redirects the %s because projects are owned by individual users',
			async (role) => {
				const fixture = await createFixture(`load-${role}`);

				await expect(
					load(loadEvent(fixture[role].session, String(fixture.projectId)))
				).rejects.toMatchObject({ status: 303, location: '/projects' });
			}
		);

		it('redirects a user of another organization', async () => {
			const fixture = await createFixture('load-owner-side');
			const otherFixture = await createFixture('load-other-organization');

			await expect(
				load(loadEvent(otherFixture.organizationOwner.session, String(fixture.projectId)))
			).rejects.toMatchObject({ status: 303, location: '/projects' });
		});

		it('redirects an unauthenticated request to the login page', async () => {
			const fixture = await createFixture('load-anonymous');

			await expect(load(loadEvent(null, String(fixture.projectId)))).rejects.toMatchObject({
				status: 303,
				location: '/login'
			});
		});

		it('redirects a signed-in identity without a business user to signup', async () => {
			const fixture = await createFixture('load-unregistered');

			await expect(
				load(
					loadEvent(
						{ uid: 'auth-without-business-user', email: 'x@example.test' },
						String(fixture.projectId)
					)
				)
			).rejects.toMatchObject({ status: 303, location: '/signup' });
		});

		it('redirects the owner to signup after the business user is deleted', async () => {
			const fixture = await createFixture('load-deleted-user');
			await db
				.update(user)
				.set({ deletedAt: new Date() })
				.where(eq(user.id, fixture.projectOwner.id));

			await expect(
				load(loadEvent(fixture.projectOwner.session, String(fixture.projectId)))
			).rejects.toMatchObject({ status: 303, location: '/signup' });
		});

		it.each(['0', '-1', '1.5', 'abc'])('redirects an invalid project id %s', async (projectId) => {
			const fixture = await createFixture('load-invalid-id');

			await expect(load(loadEvent(fixture.projectOwner.session, projectId))).rejects.toMatchObject({
				status: 303,
				location: '/projects'
			});
		});

		it('redirects the owner when the project is soft-deleted or missing', async () => {
			const fixture = await createFixture('load-deleted-project');
			await db
				.update(project)
				.set({ deletedAt: new Date() })
				.where(eq(project.id, fixture.projectId));

			await expect(
				load(loadEvent(fixture.projectOwner.session, String(fixture.projectId)))
			).rejects.toMatchObject({ status: 303, location: '/projects' });
			await expect(
				load(loadEvent(fixture.projectOwner.session, String(fixture.projectId + 100_000)))
			).rejects.toMatchObject({ status: 303, location: '/projects' });
		});
	});

	describe('save', () => {
		it('saves the content for the project owner', async () => {
			const fixture = await createFixture('save-owner');

			const result = await actions.save(
				saveEvent(fixture.projectOwner.session, String(fixture.projectId), 'Table updated {}')
			);

			expect(result).toEqual({ success: true });
			expect(await storedContent(fixture.projectId)).toBe('Table updated {}');
		});

		it('saves content that is not valid DBML because the server does not validate it', async () => {
			const fixture = await createFixture('save-invalid-dbml');

			const result = await actions.save(
				saveEvent(fixture.projectOwner.session, String(fixture.projectId), 'Table {')
			);

			expect(result).toEqual({ success: true });
			expect(await storedContent(fixture.projectId)).toBe('Table {');
		});

		it('rejects a member of the same organization who does not own the project', async () => {
			const fixture = await createFixture('save-member');

			const result = await actions.save(
				saveEvent(fixture.sameOrganizationMember.session, String(fixture.projectId))
			);

			expect(result).toMatchObject({
				status: 403,
				data: { error: 'このプロジェクトを編集する権限がありません' }
			});
			expect(await storedContent(fixture.projectId)).toBe('Table original {}');
		});

		it.each(['organizationOwner', 'organizationAdmin'] as const)(
			'rejects the %s because projects are owned by individual users',
			async (role) => {
				const fixture = await createFixture(`save-${role}`);

				const result = await actions.save(
					saveEvent(fixture[role].session, String(fixture.projectId))
				);

				expect(result).toMatchObject({ status: 403 });
				expect(await storedContent(fixture.projectId)).toBe('Table original {}');
			}
		);

		it('rejects a user of another organization', async () => {
			const fixture = await createFixture('save-owner-side');
			const otherFixture = await createFixture('save-other-organization');

			const result = await actions.save(
				saveEvent(otherFixture.organizationOwner.session, String(fixture.projectId))
			);

			expect(result).toMatchObject({ status: 403 });
			expect(await storedContent(fixture.projectId)).toBe('Table original {}');
		});

		it('rejects an unauthenticated request', async () => {
			const fixture = await createFixture('save-anonymous');

			const result = await actions.save(saveEvent(null, String(fixture.projectId)));

			expect(result).toMatchObject({ status: 401, data: { error: '認証が必要です' } });
			expect(await storedContent(fixture.projectId)).toBe('Table original {}');
		});

		it('rejects a signed-in identity without an active business user', async () => {
			const fixture = await createFixture('save-deleted-user');
			await db
				.update(user)
				.set({ deletedAt: new Date() })
				.where(eq(user.id, fixture.projectOwner.id));

			const result = await actions.save(
				saveEvent(fixture.projectOwner.session, String(fixture.projectId))
			);

			expect(result).toMatchObject({ status: 401, data: { error: 'ユーザーが見つかりません' } });
			expect(await storedContent(fixture.projectId)).toBe('Table original {}');
		});

		it.each(['0', '-1', '1.5', 'abc'])('rejects an invalid project id %s', async (projectId) => {
			const fixture = await createFixture('save-invalid-id');

			const result = await actions.save(saveEvent(fixture.projectOwner.session, projectId));

			expect(result).toMatchObject({ status: 400, data: { error: '無効なプロジェクトIDです' } });
		});

		it('rejects a request without dbmlContent', async () => {
			const fixture = await createFixture('save-missing-content');

			const result = await actions.save(
				saveEvent(fixture.projectOwner.session, String(fixture.projectId), null)
			);

			expect(result).toMatchObject({ status: 400, data: { error: '無効なデータです' } });
			expect(await storedContent(fixture.projectId)).toBe('Table original {}');
		});

		it('rejects saving a soft-deleted or missing project', async () => {
			const fixture = await createFixture('save-deleted-project');
			await db
				.update(project)
				.set({ deletedAt: new Date() })
				.where(eq(project.id, fixture.projectId));

			const deletedResult = await actions.save(
				saveEvent(fixture.projectOwner.session, String(fixture.projectId))
			);
			const missingResult = await actions.save(
				saveEvent(fixture.projectOwner.session, String(fixture.projectId + 100_000))
			);

			expect(deletedResult).toMatchObject({ status: 403 });
			expect(missingResult).toMatchObject({ status: 403 });
			expect(await storedContent(fixture.projectId)).toBe('Table original {}');
		});
	});
});
