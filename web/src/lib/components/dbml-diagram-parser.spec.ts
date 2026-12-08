import { describe, expect, it } from 'vitest';

import {
	keepLastValidDiagram,
	parseDbmlDiagram,
	tableKey,
	type ParsedDiagram
} from './dbml-diagram-parser';

const VALID_DBML = `
Table users {
  id integer [pk]
  email varchar
}
`;

const INVALID_DBML = `
Table users {
  id integer [pk]
`;

describe('parseDbmlDiagram', () => {
	it('parses valid DBML into diagram tables', () => {
		const parsed = parseDbmlDiagram(VALID_DBML, {});

		expect(parsed.error).toBeNull();
		expect(parsed.tables).toHaveLength(1);
		expect(parsed.tables[0]).toMatchObject({
			name: 'users',
			x: 20,
			y: 20
		});
	});

	it('returns a parse error for invalid DBML', () => {
		const parsed = parseDbmlDiagram(INVALID_DBML, {});

		expect(parsed.tables).toHaveLength(0);
		expect(parsed.error).toBeTruthy();
	});
});

describe('tableKey', () => {
	it('joins the schema and the table name', () => {
		expect(tableKey('auth', 'users')).not.toBe(tableKey('auth', 'orders'));
	});

	it('does not confuse a dotted schema with a dotted table name', () => {
		expect(tableKey('a.b', 'c')).not.toBe(tableKey('a', 'b.c'));
	});
});

describe('parseDbmlDiagram with tables of the same name in different schemas', () => {
	const SAME_NAME_DBML = `
Table a.users {
  id integer [pk]
}

Table b.users {
  id integer [pk]
}

Table b.posts {
  id integer [pk]
  user_id integer
}

Ref: b.posts.user_id > b.users.id
`;

	it('keeps both tables with their own schema', () => {
		const parsed = parseDbmlDiagram(SAME_NAME_DBML, {});

		expect(parsed.error).toBeNull();
		expect(parsed.tables.map((table) => tableKey(table.schema, table.name))).toEqual([
			tableKey('a', 'users'),
			tableKey('b', 'users'),
			tableKey('b', 'posts')
		]);
		expect(parsed.refs).toHaveLength(1);
		expect(parsed.refs[0]).toMatchObject({
			fromSchema: 'b',
			fromTable: 'posts',
			toSchema: 'b',
			toTable: 'users'
		});
	});

	it('applies a custom position only to the table with the matching schema', () => {
		const parsed = parseDbmlDiagram(SAME_NAME_DBML, {
			[tableKey('b', 'users')]: { x: 500, y: 400 }
		});

		const [firstUsers, secondUsers] = parsed.tables;
		expect(firstUsers).toMatchObject({ schema: 'a', x: 20, y: 20 });
		expect(secondUsers).toMatchObject({ schema: 'b', x: 500, y: 400 });
	});

	it('keys tables without a schema under the default schema', () => {
		const parsed = parseDbmlDiagram(VALID_DBML, {
			[tableKey('public', 'users')]: { x: 300, y: 200 }
		});

		expect(parsed.tables[0]).toMatchObject({ schema: 'public', x: 300, y: 200 });
	});
});

describe('keepLastValidDiagram', () => {
	it('keeps the last valid diagram visible during transient parse errors', () => {
		const lastValid = parseDbmlDiagram(VALID_DBML, {});
		const invalid = parseDbmlDiagram(INVALID_DBML, {});

		const resolved = keepLastValidDiagram(invalid, lastValid);

		expect(resolved.tables).toHaveLength(1);
		expect(resolved.tables[0].name).toBe('users');
		expect(resolved.error).toBeTruthy();
	});

	it('does not mask parse errors when there is no previous valid diagram', () => {
		const invalid = parseDbmlDiagram(INVALID_DBML, {});

		const resolved = keepLastValidDiagram(invalid, null);

		expect(resolved).toEqual(invalid);
	});

	it('does not reuse an empty previous parse result', () => {
		const invalid = parseDbmlDiagram(INVALID_DBML, {});
		const previous: ParsedDiagram = {
			tables: [],
			refs: [],
			error: null
		};

		const resolved = keepLastValidDiagram(invalid, previous);

		expect(resolved).toEqual(invalid);
	});
});
