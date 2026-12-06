import { describe, expect, it } from 'vitest';

import { DOC_PAGES, adjacentDocPages, findDocPage } from './doc-navigation';

describe('DOC_PAGES', () => {
	it('lists unique hrefs under /doc', () => {
		const hrefs = DOC_PAGES.map((page) => page.href);
		expect(new Set(hrefs).size).toBe(hrefs.length);
		for (const href of hrefs) expect(href.startsWith('/doc')).toBe(true);
	});

	it('starts with the documentation index', () => {
		expect(DOC_PAGES[0].href).toBe('/doc');
	});
});

describe('findDocPage', () => {
	it('finds a page by its path', () => {
		expect(findDocPage('/doc/studio')?.href).toBe('/doc/studio');
	});

	it('ignores a trailing slash', () => {
		expect(findDocPage('/doc/studio/')?.href).toBe('/doc/studio');
	});

	it('returns undefined outside the documentation', () => {
		expect(findDocPage('/docs')).toBeUndefined();
		expect(findDocPage('/doc/unknown')).toBeUndefined();
	});
});

describe('adjacentDocPages', () => {
	it('has no previous page on the first page', () => {
		const { previous, next } = adjacentDocPages('/doc');
		expect(previous).toBeUndefined();
		expect(next?.href).toBe(DOC_PAGES[1].href);
	});

	it('has no next page on the last page', () => {
		const last = DOC_PAGES[DOC_PAGES.length - 1];
		const { previous, next } = adjacentDocPages(last.href);
		expect(previous?.href).toBe(DOC_PAGES[DOC_PAGES.length - 2].href);
		expect(next).toBeUndefined();
	});

	it('returns neither for an unknown path', () => {
		expect(adjacentDocPages('/doc/unknown')).toEqual({});
	});
});
