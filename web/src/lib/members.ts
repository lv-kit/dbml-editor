export type MemberRole = 'owner' | 'admin' | 'member';

const VALID_ROLES: MemberRole[] = ['owner', 'admin', 'member'];

export function validateMemberRole(role: string): role is MemberRole {
	return VALID_ROLES.includes(role as MemberRole);
}

export function canManageMembers(userRole: MemberRole): boolean {
	return userRole === 'owner' || userRole === 'admin';
}

export interface RoleChangeTarget {
	/** True when the requesting user is changing their own role. */
	targetIsRequester?: boolean;
}

export function canChangeRole(
	requestingUserRole: MemberRole,
	targetCurrentRole: MemberRole,
	newRole: MemberRole,
	target: RoleChangeTarget = {}
): boolean {
	if (!canManageMembers(requestingUserRole)) return false;
	// An owner cannot change another owner, matching canRemoveMember. Keeping at least one owner
	// on self-demotion needs the owner count, so the server checks it separately.
	if (requestingUserRole === 'owner') {
		return targetCurrentRole !== 'owner' || target.targetIsRequester === true;
	}
	// admin can change member role, but cannot promote to owner
	if (requestingUserRole === 'admin') {
		return targetCurrentRole === 'member' && newRole !== 'owner';
	}
	return false;
}

export function canRemoveMember(requestingUserRole: MemberRole, targetRole: MemberRole): boolean {
	if (!canManageMembers(requestingUserRole)) return false;
	// owner can remove anyone except other owners
	if (requestingUserRole === 'owner') return targetRole !== 'owner';
	// admin can remove members but not other admins or owners
	if (requestingUserRole === 'admin') return targetRole === 'member';
	return false;
}

export function canEditMemberRole(
	requestingUserRole: MemberRole,
	targetCurrentRole: MemberRole,
	target: RoleChangeTarget = {}
): boolean {
	if (!canManageMembers(requestingUserRole)) return false;
	if (requestingUserRole === 'owner') {
		return targetCurrentRole !== 'owner' || target.targetIsRequester === true;
	}
	// admin can only edit members' roles, not other admins or owners
	if (requestingUserRole === 'admin') return targetCurrentRole === 'member';
	return false;
}

export function canAssignRole(requestingUserRole: MemberRole, roleToAssign: MemberRole): boolean {
	if (!canManageMembers(requestingUserRole)) return false;
	if (requestingUserRole === 'owner') return true;
	// admin cannot assign owner role
	if (requestingUserRole === 'admin') return roleToAssign !== 'owner';
	return false;
}

/**
 * Roles an invitation may carry: owners invite members or admins, admins invite members only.
 */
export function canInviteWithRole(
	requestingUserRole: MemberRole,
	invitedRole: MemberRole
): boolean {
	if (requestingUserRole === 'owner') return invitedRole === 'member' || invitedRole === 'admin';
	if (requestingUserRole === 'admin') return invitedRole === 'member';
	return false;
}

const MEMBER_ROLE_LABELS: Record<MemberRole, string> = {
	owner: 'オーナー',
	admin: '管理者',
	member: 'メンバー'
};

/** Japanese display label for a role; unknown values are shown as stored. */
export function memberRoleLabel(role: string): string {
	return validateMemberRole(role) ? MEMBER_ROLE_LABELS[role] : role;
}

/**
 * Format a date for display in Japan time. A fixed time zone keeps the server-rendered text and
 * the hydrated text identical regardless of where each runs.
 */
export function formatJapanDate(date: Date): string {
	return date.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' });
}

export function validateEmail(email: string): boolean {
	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}
