import { describe, expect, it } from 'vitest';

import {
	canManageMembers,
	canChangeRole,
	canEditMemberRole,
	canInviteWithRole,
	canAssignRole,
	canRemoveMember,
	validateMemberRole,
	validateEmail,
	memberRoleLabel,
	formatJapanDate
} from './members';

describe('validateMemberRole', () => {
	it('accepts valid roles', () => {
		expect(validateMemberRole('owner')).toBe(true);
		expect(validateMemberRole('admin')).toBe(true);
		expect(validateMemberRole('member')).toBe(true);
	});

	it('rejects invalid roles', () => {
		expect(validateMemberRole('superadmin')).toBe(false);
		expect(validateMemberRole('')).toBe(false);
		expect(validateMemberRole('Owner')).toBe(false);
	});
});

describe('canManageMembers', () => {
	it('allows owner to manage members', () => {
		expect(canManageMembers('owner')).toBe(true);
	});

	it('allows admin to manage members', () => {
		expect(canManageMembers('admin')).toBe(true);
	});

	it('denies member from managing members', () => {
		expect(canManageMembers('member')).toBe(false);
	});
});

describe('canChangeRole', () => {
	it('allows owner to change admin and member roles', () => {
		expect(canChangeRole('owner', 'member', 'admin')).toBe(true);
		expect(canChangeRole('owner', 'admin', 'member')).toBe(true);
		expect(canChangeRole('owner', 'member', 'owner')).toBe(true);
	});

	it('denies owner from changing another owner role', () => {
		expect(canChangeRole('owner', 'owner', 'admin')).toBe(false);
		expect(canChangeRole('owner', 'owner', 'member')).toBe(false);
		expect(canChangeRole('owner', 'owner', 'admin', { targetIsRequester: false })).toBe(false);
	});

	it('allows owner to change their own role', () => {
		expect(canChangeRole('owner', 'owner', 'admin', { targetIsRequester: true })).toBe(true);
	});

	it('allows admin to promote member to admin', () => {
		expect(canChangeRole('admin', 'member', 'admin')).toBe(true);
	});

	it('denies admin from promoting member to owner', () => {
		expect(canChangeRole('admin', 'member', 'owner')).toBe(false);
	});

	it('denies admin from changing admin role', () => {
		expect(canChangeRole('admin', 'admin', 'member')).toBe(false);
	});

	it('denies admin from changing owner role', () => {
		expect(canChangeRole('admin', 'owner', 'member')).toBe(false);
	});

	it('denies member from changing any role', () => {
		expect(canChangeRole('member', 'member', 'admin')).toBe(false);
		expect(canChangeRole('member', 'admin', 'member')).toBe(false);
	});
});

describe('canRemoveMember', () => {
	it('allows owner to remove member', () => {
		expect(canRemoveMember('owner', 'member')).toBe(true);
	});

	it('allows owner to remove admin', () => {
		expect(canRemoveMember('owner', 'admin')).toBe(true);
	});

	it('denies owner from removing another owner', () => {
		expect(canRemoveMember('owner', 'owner')).toBe(false);
	});

	it('allows admin to remove member', () => {
		expect(canRemoveMember('admin', 'member')).toBe(true);
	});

	it('denies admin from removing admin', () => {
		expect(canRemoveMember('admin', 'admin')).toBe(false);
	});

	it('denies admin from removing owner', () => {
		expect(canRemoveMember('admin', 'owner')).toBe(false);
	});

	it('denies member from removing anyone', () => {
		expect(canRemoveMember('member', 'member')).toBe(false);
		expect(canRemoveMember('member', 'admin')).toBe(false);
		expect(canRemoveMember('member', 'owner')).toBe(false);
	});
});

describe('canEditMemberRole', () => {
	it('allows owner to edit admin and member roles and their own role', () => {
		expect(canEditMemberRole('owner', 'member')).toBe(true);
		expect(canEditMemberRole('owner', 'admin')).toBe(true);
		expect(canEditMemberRole('owner', 'owner', { targetIsRequester: true })).toBe(true);
	});

	it('denies owner from editing another owner role', () => {
		expect(canEditMemberRole('owner', 'owner')).toBe(false);
	});

	it('allows admin to edit member role', () => {
		expect(canEditMemberRole('admin', 'member')).toBe(true);
	});

	it('denies admin from editing admin or owner roles', () => {
		expect(canEditMemberRole('admin', 'admin')).toBe(false);
		expect(canEditMemberRole('admin', 'owner')).toBe(false);
	});

	it('denies member from editing any role', () => {
		expect(canEditMemberRole('member', 'member')).toBe(false);
		expect(canEditMemberRole('member', 'admin')).toBe(false);
		expect(canEditMemberRole('member', 'owner')).toBe(false);
	});
});

describe('canAssignRole', () => {
	it('allows owner to assign any role', () => {
		expect(canAssignRole('owner', 'member')).toBe(true);
		expect(canAssignRole('owner', 'admin')).toBe(true);
		expect(canAssignRole('owner', 'owner')).toBe(true);
	});

	it('allows admin to assign member or admin role', () => {
		expect(canAssignRole('admin', 'member')).toBe(true);
		expect(canAssignRole('admin', 'admin')).toBe(true);
	});

	it('denies admin from assigning owner role', () => {
		expect(canAssignRole('admin', 'owner')).toBe(false);
	});

	it('denies member from assigning any role', () => {
		expect(canAssignRole('member', 'member')).toBe(false);
		expect(canAssignRole('member', 'admin')).toBe(false);
		expect(canAssignRole('member', 'owner')).toBe(false);
	});
});

describe('canInviteWithRole', () => {
	it('allows owner to invite members and admins', () => {
		expect(canInviteWithRole('owner', 'member')).toBe(true);
		expect(canInviteWithRole('owner', 'admin')).toBe(true);
	});

	it('allows admin to invite members only', () => {
		expect(canInviteWithRole('admin', 'member')).toBe(true);
		expect(canInviteWithRole('admin', 'admin')).toBe(false);
	});

	it('denies inviting owners and denies members from inviting', () => {
		expect(canInviteWithRole('owner', 'owner')).toBe(false);
		expect(canInviteWithRole('admin', 'owner')).toBe(false);
		expect(canInviteWithRole('member', 'member')).toBe(false);
	});
});

describe('validateEmail', () => {
	it('accepts valid emails', () => {
		expect(validateEmail('user@example.com')).toBe(true);
		expect(validateEmail('test.user@domain.co.jp')).toBe(true);
	});

	it('rejects invalid emails', () => {
		expect(validateEmail('')).toBe(false);
		expect(validateEmail('invalid')).toBe(false);
		expect(validateEmail('no@domain')).toBe(false);
		expect(validateEmail('@domain.com')).toBe(false);
	});
});

describe('memberRoleLabel', () => {
	it('labels each role in Japanese and keeps unknown values', () => {
		expect(memberRoleLabel('owner')).toBe('オーナー');
		expect(memberRoleLabel('admin')).toBe('管理者');
		expect(memberRoleLabel('member')).toBe('メンバー');
		expect(memberRoleLabel('guest')).toBe('guest');
	});
});

describe('formatJapanDate', () => {
	it('formats the date in Japan time regardless of the runtime time zone', () => {
		expect(formatJapanDate(new Date('2026-12-01T16:00:00Z'))).toBe('2026/12/2');
	});
});
