import { Parser } from '@dbml/core';
import { describe, expect, it } from 'vitest';

import {
	removeFieldFromDbml,
	removeRefFromDbml,
	removeTableFromDbml
} from './dbml-diagram-mutation';

function parseWithDbmlCore(dbml: string) {
	const parser = new Parser();
	return parser.parse(dbml, 'dbmlv2');
}

describe('removeRefFromDbml', () => {
	it('removes only the exact standalone Ref without affecting superstring table or field names', () => {
		const dbml = [
			'Table a {',
			'  id integer [pk]',
			'  id_old integer',
			'}',
			'',
			'Table aa {',
			'  id integer [pk]',
			'}',
			'',
			'Table b {',
			'  id integer [pk]',
			'  id_old integer',
			'}',
			'',
			'Table bb {',
			'  id integer [pk]',
			'}',
			'',
			'Ref: a.id > b.id',
			'Ref: aa.id > bb.id',
			'Ref: a.id_old > b.id_old',
			''
		].join('\n');

		const updated = removeRefFromDbml(dbml, {
			fromTable: 'a',
			fromField: 'id',
			toTable: 'b',
			toField: 'id'
		});

		expect(updated).not.toBeNull();
		expect(updated).not.toContain('Ref: a.id > b.id');
		expect(updated).toContain('Ref: aa.id > bb.id');
		expect(updated).toContain('Ref: a.id_old > b.id_old');
		expect(() => parseWithDbmlCore(updated!)).not.toThrow();
	});

	it('removes named standalone Ref lines matching identifier boundaries', () => {
		const dbml = ['Ref fk_a_b: a.id > b.id', 'Ref fk_aa_bb: aa.id > bb.id', ''].join('\n');

		const updated = removeRefFromDbml(dbml, {
			fromTable: 'a',
			fromField: 'id',
			toTable: 'b',
			toField: 'id'
		});

		expect(updated).not.toBeNull();
		expect(updated).not.toContain('Ref fk_a_b: a.id > b.id');
		expect(updated).toContain('Ref fk_aa_bb: aa.id > bb.id');
	});

	it('removes inline ref without corrupting superstring targets or sibling attributes', () => {
		const dbml = [
			'Table posts {',
			'  id integer [pk]',
			'  user_id integer [not null, ref: > user.id]',
			'  user_v2_id integer [ref: > user.id_v2, unique]',
			'  app_user_id integer [ref: > app_user.id]',
			'}',
			'',
			'Table user {',
			'  id integer [pk]',
			'  id_v2 integer',
			'}',
			'',
			'Table app_user {',
			'  id integer [pk]',
			'}',
			''
		].join('\n');

		const updated = removeRefFromDbml(dbml, {
			fromTable: 'posts',
			fromField: 'user_id',
			toTable: 'user',
			toField: 'id'
		});

		expect(updated).not.toBeNull();
		expect(updated).toContain('user_id integer [not null]');
		expect(updated).toContain('user_v2_id integer [ref: > user.id_v2, unique]');
		expect(updated).toContain('app_user_id integer [ref: > app_user.id]');
		expect(() => parseWithDbmlCore(updated!)).not.toThrow();
	});

	it('removes empty brackets when inline ref was the only attribute', () => {
		const dbml = [
			'Table posts {',
			'  user_id integer [ref: > user.id]',
			'}',
			'',
			'Table user {',
			'  id integer [pk]',
			'}',
			''
		].join('\n');

		const updated = removeRefFromDbml(dbml, {
			fromTable: 'posts',
			fromField: 'user_id',
			toTable: 'user',
			toField: 'id'
		});

		expect(updated).not.toBeNull();
		expect(updated).toContain('  user_id integer\n');
		expect(updated).not.toContain('[]');
		expect(() => parseWithDbmlCore(updated!)).not.toThrow();
	});

	it('returns null when no matching ref exists', () => {
		const dbml = 'Ref: aa.id > bb.id\n';
		const updated = removeRefFromDbml(dbml, {
			fromTable: 'a',
			fromField: 'id',
			toTable: 'b',
			toField: 'id'
		});
		expect(updated).toBeNull();
	});
});

describe('removeTableFromDbml', () => {
	it('removes standalone Refs and inline refs to the deleted table while keeping superstring tables intact', () => {
		const dbml = [
			'Table user {',
			'  id integer [pk]',
			'}',
			'',
			'Table app_user {',
			'  id integer [pk]',
			'}',
			'',
			'Table posts {',
			'  id integer [pk]',
			'  author_id integer',
			'  reviewer_id integer [ref: > user.id]',
			'  app_reviewer_id integer [ref: > app_user.id]',
			'  backup_author_id integer [not null, ref: > user.id]',
			'}',
			'',
			'Ref: posts.author_id > user.id',
			'Ref: posts.author_id > app_user.id',
			''
		].join('\n');

		const updated = removeTableFromDbml(dbml, 'user');

		expect(updated).not.toContain('Table user {');
		expect(updated).not.toContain('Ref: posts.author_id > user.id');
		expect(updated).not.toContain('ref: > user.id');
		expect(updated).toContain('Table app_user {');
		expect(updated).toContain('Ref: posts.author_id > app_user.id');
		expect(updated).toContain('app_reviewer_id integer [ref: > app_user.id]');
		expect(updated).toContain('backup_author_id integer [not null]');
		expect(() => parseWithDbmlCore(updated)).not.toThrow();
	});
});

describe('removeFieldFromDbml', () => {
	it('removes standalone Refs and inline refs to the deleted field while keeping superstring fields intact', () => {
		const dbml = [
			'Table posts {',
			'  id integer [pk]',
			'  user integer',
			'  user_id integer',
			'}',
			'',
			'Table app_posts {',
			'  user integer',
			'}',
			'',
			'Table comments {',
			'  id integer [pk]',
			'  post_user integer',
			'  post_user_id integer',
			'  app_post_user integer',
			'  inline_post_user integer [ref: > posts.user]',
			'  inline_post_user_id integer [ref: > posts.user_id]',
			'  inline_app_post_user integer [ref: > app_posts.user]',
			'}',
			'',
			'Ref: comments.post_user > posts.user',
			'Ref: comments.post_user_id > posts.user_id',
			'Ref: comments.app_post_user > app_posts.user',
			''
		].join('\n');

		const updated = removeFieldFromDbml(dbml, 'posts', 'user');

		expect(updated).toContain('Table posts {\n  id integer [pk]\n  user_id integer\n}');
		expect(updated).toContain('Table app_posts {\n  user integer\n}');
		expect(updated).not.toContain('Ref: comments.post_user > posts.user');
		expect(updated).not.toContain('ref: > posts.user]');
		expect(updated).toContain('Ref: comments.post_user_id > posts.user_id');
		expect(updated).toContain('Ref: comments.app_post_user > app_posts.user');
		expect(updated).toContain('inline_post_user integer\n');
		expect(updated).toContain('inline_post_user_id integer [ref: > posts.user_id]');
		expect(updated).toContain('inline_app_post_user integer [ref: > app_posts.user]');
		expect(() => parseWithDbmlCore(updated)).not.toThrow();
	});
});
