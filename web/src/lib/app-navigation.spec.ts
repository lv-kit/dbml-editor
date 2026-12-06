import { describe, expect, it } from 'vitest';

import { activeNavigationSection, shouldShowAppHeader } from './app-navigation';

describe('shouldShowAppHeader', () => {
	it('shows the header on signed-in list and management pages', () => {
		expect(shouldShowAppHeader('/projects', true)).toBe(true);
		expect(shouldShowAppHeader('/organizations', true)).toBe(true);
		expect(shouldShowAppHeader('/organizations/acme/members', true)).toBe(true);
		expect(shouldShowAppHeader('/organizations/new', true)).toBe(true);
	});

	it('hides the header when the user is signed out', () => {
		expect(shouldShowAppHeader('/projects', false)).toBe(false);
	});

	it('hides the header on authentication pages', () => {
		expect(shouldShowAppHeader('/login', true)).toBe(false);
		expect(shouldShowAppHeader('/login/email-callback', true)).toBe(false);
		expect(shouldShowAppHeader('/signup/account', true)).toBe(false);
	});

	it('hides the header on the public documentation, which has its own header', () => {
		expect(shouldShowAppHeader('/doc', true)).toBe(false);
		expect(shouldShowAppHeader('/doc/studio', true)).toBe(false);
	});

	it('does not treat paths that only share the prefix as documentation', () => {
		expect(shouldShowAppHeader('/docs', true)).toBe(true);
	});

	it('hides the header in the editor, which has its own toolbar', () => {
		expect(shouldShowAppHeader('/projects/abc123', true)).toBe(false);
	});
});

describe('activeNavigationSection', () => {
	it('matches the section that owns the path', () => {
		expect(activeNavigationSection('/projects')).toBe('projects');
		expect(activeNavigationSection('/organizations/acme/members')).toBe('organizations');
	});

	it('returns null for paths outside the navigation', () => {
		expect(activeNavigationSection('/projectsx')).toBeNull();
		expect(activeNavigationSection('/')).toBeNull();
	});
});
