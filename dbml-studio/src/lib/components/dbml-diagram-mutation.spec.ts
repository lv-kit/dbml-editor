import { Parser } from '@dbml/core';
import { describe, expect, it } from 'vitest';

import {
	addRefToDbml,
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
			fromSchema: 'public',
			fromTable: 'a',
			fromField: 'id',
			toSchema: 'public',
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
		const dbml = [
			'Table a {',
			'  id integer [pk]',
			'}',
			'Table aa {',
			'  id integer [pk]',
			'}',
			'Table b {',
			'  id integer',
			'}',
			'Table bb {',
			'  id integer',
			'}',
			'Ref fk_a_b: a.id > b.id',
			'Ref fk_aa_bb: aa.id > bb.id',
			''
		].join('\n');

		const updated = removeRefFromDbml(dbml, {
			fromSchema: 'public',
			fromTable: 'a',
			fromField: 'id',
			toSchema: 'public',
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
			fromSchema: 'public',
			fromTable: 'posts',
			fromField: 'user_id',
			toSchema: 'public',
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
			fromSchema: 'public',
			fromTable: 'posts',
			fromField: 'user_id',
			toSchema: 'public',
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
			fromSchema: 'public',
			fromTable: 'a',
			fromField: 'id',
			toSchema: 'public',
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

		const updated = removeTableFromDbml(dbml, { schema: 'public', table: 'user' });

		expect(updated).not.toBeNull();
		expect(updated).not.toContain('Table user {');
		expect(updated).not.toContain('Ref: posts.author_id > user.id');
		expect(updated).not.toContain('ref: > user.id');
		expect(updated).toContain('Table app_user {');
		expect(updated).toContain('Ref: posts.author_id > app_user.id');
		expect(updated).toContain('app_reviewer_id integer [ref: > app_user.id]');
		expect(updated).toContain('backup_author_id integer [not null]');
		expect(() => parseWithDbmlCore(updated!)).not.toThrow();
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

		const updated = removeFieldFromDbml(dbml, { schema: 'public', table: 'posts' }, 'user');

		expect(updated).not.toBeNull();
		expect(updated).toContain('Table posts {\n  id integer [pk]\n  user_id integer\n}');
		expect(updated).toContain('Table app_posts {\n  user integer\n}');
		expect(updated).not.toContain('Ref: comments.post_user > posts.user');
		expect(updated).not.toContain('ref: > posts.user]');
		expect(updated).toContain('Ref: comments.post_user_id > posts.user_id');
		expect(updated).toContain('Ref: comments.app_post_user > app_posts.user');
		expect(updated).toContain('inline_post_user integer\n');
		expect(updated).toContain('inline_post_user_id integer [ref: > posts.user_id]');
		expect(updated).toContain('inline_app_post_user integer [ref: > app_posts.user]');
		expect(() => parseWithDbmlCore(updated!)).not.toThrow();
	});
});

describe('DBML notations other than a bare table name', () => {
	const tableSettingsDbml = [
		'Table users [headercolor: #3498db] {',
		'  id integer [pk]',
		'  name varchar',
		'}',
		'',
		'Table posts {',
		'  id integer [pk]',
		'  user_id integer [ref: > users.id]',
		'}',
		''
	].join('\n');

	const aliasDbml = [
		'Table users as U {',
		'  id integer [pk]',
		'  name varchar',
		'}',
		'',
		'Table posts {',
		'  id integer [pk]',
		'  user_id integer [ref: > users.id]',
		'  editor_id integer',
		'}',
		'',
		'Ref: posts.editor_id > U.id',
		''
	].join('\n');

	const schemaDbml = [
		'Table auth.users {',
		'  id integer [pk]',
		'  name varchar',
		'}',
		'',
		'Table users {',
		'  id integer [pk]',
		'}',
		'',
		'Table posts {',
		'  id integer [pk]',
		'  user_id integer [ref: > auth.users.id]',
		'  local_user_id integer [ref: > users.id]',
		'  editor_id integer',
		'}',
		'',
		'Ref: posts.editor_id > auth.users.id',
		''
	].join('\n');

	const quotedDbml = [
		'Table "order items" {',
		'  id integer [pk]',
		'  "first name" varchar',
		'}',
		'',
		'Table posts {',
		'  id integer [pk]',
		'  item_id integer [ref: > "order items".id]',
		'  item_name varchar',
		'}',
		'',
		'Ref: posts.item_name > "order items"."first name"',
		''
	].join('\n');

	describe('removeTableFromDbml', () => {
		it('removes a table that has table settings along with refs to it', () => {
			const updated = removeTableFromDbml(tableSettingsDbml, { schema: 'public', table: 'users' });

			expect(updated).not.toBeNull();
			expect(updated).not.toContain('Table users');
			expect(updated).toContain('  user_id integer\n');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes an aliased table together with refs written by name or alias', () => {
			const updated = removeTableFromDbml(aliasDbml, { schema: 'public', table: 'users' });

			expect(updated).not.toBeNull();
			expect(updated).not.toContain('Table users');
			expect(updated).not.toContain('U.id');
			expect(updated).toContain('  user_id integer\n');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes only the schema-qualified table and keeps the same-named public table', () => {
			const updated = removeTableFromDbml(schemaDbml, { schema: 'auth', table: 'users' });

			expect(updated).not.toBeNull();
			expect(updated).not.toContain('Table auth.users');
			expect(updated).not.toContain('auth.users.id');
			expect(updated).toContain('Table users {');
			expect(updated).toContain('local_user_id integer [ref: > users.id]');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes a table with a quoted name along with refs to it', () => {
			const updated = removeTableFromDbml(quotedDbml, { schema: 'public', table: 'order items' });

			expect(updated).not.toBeNull();
			expect(updated).not.toContain('"order items"');
			expect(updated).toContain('  item_id integer\n');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('returns null without partial removal when the result would not parse', () => {
			const dbml = [
				'Table users {',
				'  id integer [pk]',
				'}',
				'',
				'Table posts {',
				'  user_id integer [ref: > users.id]',
				'}',
				'',
				'TableGroup g {',
				'  users',
				'}',
				''
			].join('\n');

			expect(removeTableFromDbml(dbml, { schema: 'public', table: 'users' })).toBeNull();
		});

		it('returns null when the table does not exist', () => {
			expect(removeTableFromDbml(aliasDbml, { schema: 'public', table: 'missing' })).toBeNull();
		});
	});

	describe('removeFieldFromDbml', () => {
		it('removes a field from a table with table settings', () => {
			const updated = removeFieldFromDbml(
				tableSettingsDbml,
				{ schema: 'public', table: 'users' },
				'id'
			);

			expect(updated).not.toBeNull();
			expect(updated).toContain('Table users [headercolor: #3498db] {\n  name varchar\n}');
			expect(updated).toContain('  user_id integer\n');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes a field from an aliased table and refs written by alias', () => {
			const updated = removeFieldFromDbml(aliasDbml, { schema: 'public', table: 'users' }, 'id');

			expect(updated).not.toBeNull();
			expect(updated).toContain('Table users as U {\n  name varchar\n}');
			expect(updated).not.toContain('U.id');
			expect(updated).toContain('  user_id integer\n');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes a field from a schema-qualified table only', () => {
			const updated = removeFieldFromDbml(schemaDbml, { schema: 'auth', table: 'users' }, 'id');

			expect(updated).not.toBeNull();
			expect(updated).toContain('Table auth.users {\n  name varchar\n}');
			expect(updated).toContain('Table users {\n  id integer [pk]\n}');
			expect(updated).not.toContain('auth.users.id');
			expect(updated).toContain('local_user_id integer [ref: > users.id]');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes a quoted field name along with refs to it', () => {
			const updated = removeFieldFromDbml(
				quotedDbml,
				{ schema: 'public', table: 'order items' },
				'first name'
			);

			expect(updated).not.toBeNull();
			expect(updated).not.toContain('"first name"');
			expect(updated).toContain('item_id integer [ref: > "order items".id]');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('returns null without partial removal when an index still uses the field', () => {
			const dbml = [
				'Table users {',
				'  id integer [pk]',
				'  email varchar',
				'  indexes {',
				'    email',
				'  }',
				'}',
				''
			].join('\n');

			expect(removeFieldFromDbml(dbml, { schema: 'public', table: 'users' }, 'email')).toBeNull();
		});
	});

	describe('removeRefFromDbml', () => {
		it('removes an inline ref inside a table with table settings', () => {
			const updated = removeRefFromDbml(tableSettingsDbml, {
				fromSchema: 'public',
				fromTable: 'users',
				fromField: 'id',
				toSchema: 'public',
				toTable: 'posts',
				toField: 'user_id'
			});

			expect(updated).not.toBeNull();
			expect(updated).toContain('  user_id integer\n');
			expect(updated).toContain('Table users [headercolor: #3498db] {');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes a standalone ref written with an alias', () => {
			const updated = removeRefFromDbml(aliasDbml, {
				fromSchema: 'public',
				fromTable: 'posts',
				fromField: 'editor_id',
				toSchema: 'public',
				toTable: 'users',
				toField: 'id'
			});

			expect(updated).not.toBeNull();
			expect(updated).not.toContain('Ref: posts.editor_id > U.id');
			expect(updated).toContain('user_id integer [ref: > users.id]');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes refs to a schema-qualified table without touching the public table', () => {
			const updated = removeRefFromDbml(schemaDbml, {
				fromSchema: 'auth',
				fromTable: 'users',
				fromField: 'id',
				toSchema: 'public',
				toTable: 'posts',
				toField: 'user_id'
			});

			expect(updated).not.toBeNull();
			expect(updated).toContain('  user_id integer\n');
			expect(updated).toContain('local_user_id integer [ref: > users.id]');
			expect(updated).toContain('Ref: posts.editor_id > auth.users.id');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes a standalone ref between quoted names', () => {
			const updated = removeRefFromDbml(quotedDbml, {
				fromSchema: 'public',
				fromTable: 'posts',
				fromField: 'item_name',
				toSchema: 'public',
				toTable: 'order items',
				toField: 'first name'
			});

			expect(updated).not.toBeNull();
			expect(updated).not.toContain('Ref: posts.item_name');
			expect(updated).toContain('item_id integer [ref: > "order items".id]');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('removes a Ref block', () => {
			const dbml = [
				'Table a {',
				'  id integer [pk]',
				'}',
				'',
				'Table b {',
				'  a_id integer',
				'}',
				'',
				'Ref fk {',
				'  b.a_id > a.id',
				'}',
				''
			].join('\n');

			const updated = removeRefFromDbml(dbml, {
				fromSchema: 'public',
				fromTable: 'b',
				fromField: 'a_id',
				toSchema: 'public',
				toTable: 'a',
				toField: 'id'
			});

			expect(updated).not.toBeNull();
			expect(updated).not.toContain('Ref fk');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});
	});

	describe('settings lists and trailing comments', () => {
		const multipleInlineRefsDbml = [
			'Table a {',
			'  id integer [pk]',
			'  code integer [unique]',
			'}',
			'',
			'Table c {',
			'  id integer [pk]',
			'}',
			'',
			'Table b {',
			'  only_refs integer [ref: > a.id, ref: > a.code]',
			'  mixed integer [not null, ref: > a.id, ref: > c.id, ref: > a.code, unique]',
			'}',
			''
		].join('\n');

		it('removes every inline ref to the deleted table from one settings list', () => {
			const updated = removeTableFromDbml(multipleInlineRefsDbml, {
				schema: 'public',
				table: 'a'
			});

			expect(updated).not.toBeNull();
			expect(updated).toContain('  only_refs integer\n');
			expect(updated).toContain('  mixed integer [not null, ref: > c.id, unique]\n');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('keeps quoted settings that contain commas or brackets', () => {
			const dbml = [
				'Table a {',
				'  id integer [pk]',
				'}',
				'',
				'Table b {',
				"  a_id integer [note: 'parent, see [a]', ref: > a.id]",
				'}',
				''
			].join('\n');

			const updated = removeRefFromDbml(dbml, {
				fromSchema: 'public',
				fromTable: 'b',
				fromField: 'a_id',
				toSchema: 'public',
				toTable: 'a',
				toField: 'id'
			});

			expect(updated).not.toBeNull();
			expect(updated).toContain("  a_id integer [note: 'parent, see [a]']\n");
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('keeps line breaks of a multi-line settings list', () => {
			const dbml = [
				'Table a {',
				'  id integer [pk]',
				'}',
				'',
				'Table b {',
				'  a_id integer [',
				'    not null,',
				'    ref: > a.id,',
				"    note: 'parent'",
				'  ]',
				'}',
				''
			].join('\n');

			const updated = removeRefFromDbml(dbml, {
				fromSchema: 'public',
				fromTable: 'b',
				fromField: 'a_id',
				toSchema: 'public',
				toTable: 'a',
				toField: 'id'
			});

			expect(updated).not.toBeNull();
			expect(updated).toContain("  a_id integer [\n    not null,\n    note: 'parent'\n  ]\n");
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('returns null instead of dropping settings when a settings list contains comments', () => {
			const dbml = [
				'Table a {',
				'  id integer [pk]',
				'}',
				'',
				'Table b {',
				'  x integer [',
				"    pk, // it's",
				"    ref: > a.id, // don't",
				'    not null',
				'  ]',
				'}',
				''
			].join('\n');

			const target = {
				fromSchema: 'public',
				fromTable: 'b',
				fromField: 'x',
				toSchema: 'public',
				toTable: 'a',
				toField: 'id'
			};

			expect(removeRefFromDbml(dbml, target)).toBeNull();
			expect(removeTableFromDbml(dbml, { schema: 'public', table: 'a' })).toBeNull();
		});

		it('removes a composite ref when one of its fields is removed', () => {
			const dbml = [
				'Table a {',
				'  id1 integer',
				'  id2 integer',
				'  indexes {',
				'    (id1, id2) [pk]',
				'  }',
				'}',
				'',
				'Table b {',
				'  a1 integer',
				'  a2 integer',
				'}',
				'',
				'Ref: b.(a1, a2) > a.(id1, id2)',
				''
			].join('\n');

			const withoutField = removeFieldFromDbml(dbml, { schema: 'public', table: 'b' }, 'a2');
			expect(withoutField).not.toBeNull();
			expect(withoutField).not.toContain('Ref:');
			expect(() => parseWithDbmlCore(withoutField!)).not.toThrow();

			const withoutRef = removeRefFromDbml(dbml, {
				fromSchema: 'public',
				fromTable: 'b',
				fromField: 'a1',
				toSchema: 'public',
				toTable: 'a',
				toField: 'id1'
			});
			expect(withoutRef).not.toBeNull();
			expect(withoutRef).not.toContain('Ref:');
			expect(() => parseWithDbmlCore(withoutRef!)).not.toThrow();
		});

		it('removes a standalone ref line together with its trailing comment', () => {
			const dbml = [
				'Table a {',
				'  id integer [pk]',
				'}',
				'',
				'Table b {',
				'  a_id integer',
				'}',
				'',
				'Ref: b.a_id > a.id // b belongs to a',
				''
			].join('\n');

			const updated = removeRefFromDbml(dbml, {
				fromSchema: 'public',
				fromTable: 'b',
				fromField: 'a_id',
				toSchema: 'public',
				toTable: 'a',
				toField: 'id'
			});

			expect(updated).not.toBeNull();
			expect(updated).not.toContain('b belongs to a');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});
	});

	describe('addRefToDbml', () => {
		it('adds a ref from a table with table settings', () => {
			const updated = addRefToDbml(
				tableSettingsDbml,
				{ schema: 'public', table: 'users', field: 'name' },
				{ schema: 'public', table: 'posts', field: 'id' }
			);

			expect(updated).toContain('Ref: users.name > posts.id');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('adds a ref to an aliased table by its real name', () => {
			const updated = addRefToDbml(
				aliasDbml,
				{ schema: 'public', table: 'posts', field: 'id' },
				{ schema: 'public', table: 'users', field: 'name' }
			);

			expect(updated).toContain('Ref: posts.id > users.name');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('qualifies a non-public schema', () => {
			const updated = addRefToDbml(
				schemaDbml,
				{ schema: 'public', table: 'posts', field: 'id' },
				{ schema: 'auth', table: 'users', field: 'name' }
			);

			expect(updated).toContain('Ref: posts.id > auth.users.name');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('quotes names that are not plain identifiers', () => {
			const updated = addRefToDbml(
				quotedDbml,
				{ schema: 'public', table: 'posts', field: 'id' },
				{ schema: 'public', table: 'order items', field: 'first name' }
			);

			expect(updated).toContain('Ref: posts.id > "order items"."first name"');
			expect(() => parseWithDbmlCore(updated!)).not.toThrow();
		});

		it('returns null when the new ref would not parse', () => {
			expect(
				addRefToDbml(
					aliasDbml,
					{ schema: 'public', table: 'posts', field: 'id' },
					{ schema: 'public', table: 'posts', field: 'id' }
				)
			).toBeNull();
		});
	});
});

describe('tables with the same name in different schemas', () => {
	const dbml = [
		'Table a.users {',
		'  id integer [pk]',
		'}',
		'',
		'Table b.users {',
		'  id integer [pk]',
		'}',
		'',
		'Table b.posts {',
		'  id integer [pk]',
		'  user_id integer',
		'}',
		'',
		'Ref: b.posts.user_id > b.users.id',
		''
	].join('\n');

	it('removes only the targeted schema table and the refs that point at it', () => {
		const updated = removeTableFromDbml(dbml, { schema: 'b', table: 'users' });

		expect(updated).not.toBeNull();
		expect(updated).toContain('Table a.users');
		expect(updated).not.toContain('Table b.users');
		expect(updated).not.toContain('b.users.id');
		expect(() => parseWithDbmlCore(updated!)).not.toThrow();
	});

	it('keeps both schema tables when a ref names a different schema', () => {
		const target = {
			fromSchema: 'b',
			fromTable: 'posts',
			fromField: 'user_id',
			toSchema: 'a',
			toTable: 'users',
			toField: 'id'
		};

		expect(removeRefFromDbml(dbml, target)).toBeNull();
	});

	it('appends a ref that names the schema of each endpoint', () => {
		const updated = addRefToDbml(
			dbml,
			{ schema: 'b', table: 'posts', field: 'id' },
			{ schema: 'a', table: 'users', field: 'id' }
		);

		expect(updated).toContain('Ref: b.posts.id > a.users.id');
	});
});
