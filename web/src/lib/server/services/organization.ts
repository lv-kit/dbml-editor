import { eq, and, exists, inArray, isNull, ne, or } from 'drizzle-orm';
import { canChangeRole, validateMemberRole } from '#lib/members.js';
import {
	authUser,
	organization,
	organizationInvitation,
	user,
	project,
	normalizedUserEmail
} from '#lib/server/db/schema.js';
import type { DbClient } from '#lib/server/db/index.js';

export type OrganizationRole = 'owner' | 'admin';

/**
 * Check if a user with the given role can add an admin to the organization.
 */
export function canAddAdmin(role: string | null): boolean {
	return role === 'owner' || role === 'admin';
}

/**
 * Check if a user with the given role can delete the organization.
 */
export function canDeleteOrganization(role: string | null): boolean {
	return role === 'owner';
}

export interface OrganizationRepository {
	findOrganizationById(id: number): Promise<{ id: number } | undefined>;
	findUserInOrganization(
		userId: number,
		organizationId: number
	): Promise<{ id: number; role: string | null } | undefined>;
	findUserByEmail(email: string): Promise<
		| {
				id: number;
				role: string;
				organizationId: number | null;
				authUserId: string | null;
				authUserEmailVerified: boolean | null;
		  }
		| undefined
	>;
	updateUserRole(
		userId: number,
		role: string,
		organizationId: number,
		expectedAuthUserId: string,
		expectedCurrentRole: string
	): Promise<{ id: number }[]>;
	softDeleteOrganizationAndReleaseMembers(organizationId: number, deletedAt: Date): Promise<void>;
}

/**
 * Create a repository implementation backed by a real Drizzle DB client.
 */
export function createOrganizationRepository(db: DbClient): OrganizationRepository {
	return {
		async findOrganizationById(id: number) {
			const [org] = await db
				.select({ id: organization.id })
				.from(organization)
				.where(and(eq(organization.id, id), isNull(organization.deletedAt)));
			return org;
		},
		async findUserInOrganization(userId: number, organizationId: number) {
			const [u] = await db
				.select({ id: user.id, role: user.role })
				.from(user)
				.where(
					and(eq(user.id, userId), eq(user.organizationId, organizationId), isNull(user.deletedAt))
				);
			return u;
		},
		async findUserByEmail(email: string) {
			const normalizedEmail = email.trim().toLowerCase();
			const [u] = await db
				.select({
					id: user.id,
					role: user.role,
					organizationId: user.organizationId,
					authUserId: user.authUserId,
					authUserEmailVerified: authUser.emailVerified
				})
				.from(user)
				.leftJoin(authUser, eq(user.authUserId, authUser.id))
				.where(and(eq(normalizedUserEmail, normalizedEmail), isNull(user.deletedAt)));
			return u;
		},
		/** Promotes a member who already belongs to the organization; never moves a user into it. */
		async updateUserRole(
			userId: number,
			role: string,
			organizationId: number,
			expectedAuthUserId: string,
			expectedCurrentRole: string
		) {
			const updated = await db
				.update(user)
				.set({ role, organizationId })
				.where(
					and(
						eq(user.id, userId),
						eq(user.role, expectedCurrentRole),
						eq(user.authUserId, expectedAuthUserId),
						exists(
							db
								.select({ id: authUser.id })
								.from(authUser)
								.where(and(eq(authUser.id, expectedAuthUserId), eq(authUser.emailVerified, true)))
						),
						isNull(user.deletedAt),
						eq(user.organizationId, organizationId)
					)
				)
				.returning({ id: user.id });
			return updated;
		},
		async softDeleteOrganizationAndReleaseMembers(organizationId: number, deletedAt: Date) {
			// D1 runs a batch as one transaction, so a failure leaves every row unchanged.
			await db.batch([
				db
					.update(project)
					.set({ deletedAt })
					.where(
						and(
							inArray(
								project.userId,
								db.select({ id: user.id }).from(user).where(eq(user.organizationId, organizationId))
							),
							isNull(project.deletedAt)
						)
					),
				// Runs after the project update, which selects members by organization_id.
				db
					.update(user)
					.set({ organizationId: null, role: 'member' })
					.where(eq(user.organizationId, organizationId)),
				db
					.update(organizationInvitation)
					.set({ status: 'revoked', respondedAt: deletedAt })
					.where(
						and(
							eq(organizationInvitation.organizationId, organizationId),
							eq(organizationInvitation.status, 'pending')
						)
					),
				db.update(organization).set({ deletedAt }).where(eq(organization.id, organizationId))
			]);
		}
	};
}

/**
 * Whether the organization keeps an active owner other than the given user.
 */
export async function hasOtherActiveOwner(
	db: DbClient,
	params: { organizationId: number; userId: number }
): Promise<boolean> {
	const [otherOwner] = await db
		.select({ id: user.id })
		.from(user)
		.where(otherActiveOwnerCondition(params.organizationId, params.userId))
		.limit(1);
	return otherOwner !== undefined;
}

function otherActiveOwnerCondition(organizationId: number, userId: number) {
	return and(
		eq(user.organizationId, organizationId),
		eq(user.role, 'owner'),
		ne(user.id, userId),
		isNull(user.deletedAt)
	);
}

export async function updateOrganizationMemberRole(
	db: DbClient,
	params: {
		organizationId: number;
		userId: number;
		role: string;
		expectedAuthUserId: string | null;
		/** The target's role when the request was authorized; the update is skipped if it changed. */
		expectedCurrentRole: string;
	}
): Promise<boolean> {
	const { organizationId, userId, role, expectedAuthUserId, expectedCurrentRole } = params;
	if (role !== 'member' && !expectedAuthUserId) return false;

	const verifiedIdentityCondition =
		role === 'member' || expectedAuthUserId === null
			? undefined
			: and(
					eq(user.authUserId, expectedAuthUserId),
					exists(
						db
							.select({ id: authUser.id })
							.from(authUser)
							.where(and(eq(authUser.id, expectedAuthUserId), eq(authUser.emailVerified, true)))
					)
				);

	// Checked in the same UPDATE so concurrent demotions cannot leave the organization without an owner.
	const remainingOwnerCondition =
		role === 'owner'
			? undefined
			: or(
					ne(user.role, 'owner'),
					exists(
						db
							.select({ id: user.id })
							.from(user)
							.where(otherActiveOwnerCondition(organizationId, userId))
					)
				);

	const updated = await db
		.update(user)
		.set({ role })
		.where(
			and(
				eq(user.id, userId),
				eq(user.organizationId, organizationId),
				eq(user.role, expectedCurrentRole),
				isNull(user.deletedAt),
				verifiedIdentityCondition,
				remainingOwnerCondition
			)
		)
		.returning({ id: user.id });

	return updated.length > 0;
}

export async function addOrganizationAdmin(
	repo: OrganizationRepository,
	params: {
		organizationId: number;
		requestingUserId: number;
		targetUserEmail: string;
	}
): Promise<{ success: boolean; error?: string }> {
	const { organizationId, requestingUserId, targetUserEmail } = params;

	// Check that the organization exists and is not deleted
	const org = await repo.findOrganizationById(organizationId);
	if (!org) {
		return { success: false, error: '組織が見つかりません' };
	}

	// Check requesting user's role
	const requestingUser = await repo.findUserInOrganization(requestingUserId, organizationId);
	if (!requestingUser) {
		return { success: false, error: '権限がありません' };
	}

	if (!canAddAdmin(requestingUser.role)) {
		return { success: false, error: '組織管理者を追加する権限がありません' };
	}

	// Find target user by email
	const targetUser = await repo.findUserByEmail(targetUserEmail);
	if (!targetUser) {
		return { success: false, error: '指定されたメールアドレスのユーザーが見つかりません' };
	}

	// Prevent self-role update (owner downgrading themselves to admin)
	if (targetUser.id === requestingUserId) {
		return { success: false, error: '自分自身のロールは変更できません' };
	}
	// Joining an organization needs the user's own acceptance of an invitation.
	if (targetUser.organizationId === null) {
		return { success: false, error: 'このユーザーは組織のメンバーではありません' };
	}
	if (targetUser.organizationId !== organizationId) {
		return { success: false, error: 'このユーザーは別の組織に所属しています' };
	}
	const requestingUserRole = requestingUser.role ?? '';
	const targetUserRole = targetUser.role;
	if (
		!validateMemberRole(requestingUserRole) ||
		!validateMemberRole(targetUserRole) ||
		!canChangeRole(requestingUserRole, targetUserRole, 'admin')
	) {
		return { success: false, error: 'このユーザーのロールを変更する権限がありません' };
	}
	if (!targetUser.authUserId || !targetUser.authUserEmailVerified) {
		return {
			success: false,
			error: 'メール確認が完了していないユーザーには管理者権限を付与できません'
		};
	}

	// Update target user's role and organization
	const updated = await repo.updateUserRole(
		targetUser.id,
		'admin',
		organizationId,
		targetUser.authUserId,
		targetUser.role
	);
	if (updated.length === 0) {
		return { success: false, error: 'ユーザーの更新に失敗しました' };
	}

	return { success: true };
}

export async function deleteOrganization(
	repo: OrganizationRepository,
	params: {
		organizationId: number;
		requestingUserId: number;
	}
): Promise<{ success: boolean; error?: string }> {
	const { organizationId, requestingUserId } = params;

	// Check that the organization exists and is not deleted
	const org = await repo.findOrganizationById(organizationId);
	if (!org) {
		return { success: false, error: '組織が見つかりません' };
	}

	// Check requesting user's role
	const requestingUser = await repo.findUserInOrganization(requestingUserId, organizationId);
	if (!requestingUser) {
		return { success: false, error: '権限がありません' };
	}

	if (!canDeleteOrganization(requestingUser.role)) {
		return { success: false, error: '組織を削除する権限がありません' };
	}

	await repo.softDeleteOrganizationAndReleaseMembers(organizationId, new Date());

	return { success: true };
}
