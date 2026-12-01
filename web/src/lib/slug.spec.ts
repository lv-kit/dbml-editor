import { describe, expect, it } from 'vitest';

import { slugFromName } from './slug';

describe('slugFromName', () => {
	it('lowercases and joins words with hyphens', () => {
		expect(slugFromName('My Company Inc')).toBe('my-company-inc');
	});

	it('drops characters outside a-z, 0-9 and hyphen', () => {
		expect(slugFromName('株式会社 Acme_2026!')).toBe('acme2026');
	});

	it('collapses repeated hyphens and trims leading and trailing hyphens', () => {
		expect(slugFromName('  --Foo -- Bar--  ')).toBe('foo-bar');
	});

	it('returns an empty string when nothing usable remains', () => {
		expect(slugFromName('日本語のみ')).toBe('');
	});
});
