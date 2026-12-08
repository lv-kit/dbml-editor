import { Parser } from '@dbml/core';

import { layoutTables } from './dbml-diagram-layout';

export interface DiagramTable {
	schema: string;
	name: string;
	note: string;
	headerColor: string;
	fields: { name: string; type: string; pk: boolean; note: string }[];
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface DiagramRef {
	fromSchema: string;
	fromTable: string;
	fromField: string;
	toSchema: string;
	toTable: string;
	toField: string;
	fromRelation: string;
	toRelation: string;
}

export interface ParsedDiagram {
	tables: DiagramTable[];
	refs: DiagramRef[];
	error: string | null;
}

export type TablePositions = Record<string, { x: number; y: number }>;

/**
 * Identifies a table across schemas; used as the key of `TablePositions`. Quoted names may contain
 * dots, so the parts are not joined with a separator that could also appear inside them.
 */
export function tableKey(schema: string, name: string): string {
	return JSON.stringify([schema, name]);
}

const COLORS = [
	'#3498db',
	'#2ecc71',
	'#e74c3c',
	'#f39c12',
	'#9b59b6',
	'#1abc9c',
	'#e67e22',
	'#2980b9',
	'#27ae60',
	'#c0392b',
	'#d35400',
	'#8e44ad'
];

export function parseDbmlDiagram(dbml: string, tablePositions: TablePositions): ParsedDiagram {
	try {
		const parser = new Parser();
		const database = parser.parse(dbml, 'dbmlv2');
		const tables: DiagramTable[] = [];
		const refs: DiagramRef[] = [];

		let tableIndex = 0;
		const pendingTables: Array<{
			schema: string;
			name: string;
			note: string;
			headerColor: string;
			fields: { name: string; type: string; pk: boolean; note: string }[];
		}> = [];

		for (const schema of database.schemas) {
			for (const table of schema.tables) {
				const fields = table.fields.map((field) => ({
					name: field.name,
					type: field.type?.type_name || String(field.type || ''),
					pk: field.pk,
					note: field.note || ''
				}));

				pendingTables.push({
					schema: schema.name,
					name: table.name,
					note: table.note || '',
					headerColor: COLORS[tableIndex % COLORS.length],
					fields
				});

				tableIndex++;
			}

			for (const ref of schema.refs) {
				if (ref.endpoints.length < 2) continue;
				const [fromEndpoint, toEndpoint] = ref.endpoints;
				refs.push({
					fromSchema: fromEndpoint.fields[0]?.table.schema.name ?? schema.name,
					fromTable: ref.endpoints[0].tableName,
					fromField: ref.endpoints[0].fieldNames[0],
					toSchema: toEndpoint.fields[0]?.table.schema.name ?? schema.name,
					toTable: ref.endpoints[1].tableName,
					toField: ref.endpoints[1].fieldNames[0],
					fromRelation: ref.endpoints[0].relation,
					toRelation: ref.endpoints[1].relation
				});
			}
		}

		const positions = layoutTables(
			pendingTables.map((table) => ({
				name: table.name,
				note: table.note,
				fieldCount: table.fields.length,
				position: tablePositions[tableKey(table.schema, table.name)]
			}))
		);

		tables.push(
			...pendingTables.map((table, index) => ({
				...table,
				...positions[index]
			}))
		);

		return { tables, refs, error: null };
	} catch (error) {
		return {
			tables: [],
			refs: [],
			error: getParseErrorMessage(error)
		};
	}
}

export function keepLastValidDiagram(
	next: ParsedDiagram,
	lastValid: ParsedDiagram | null
): ParsedDiagram {
	if (!next.error || !lastValid) {
		return next;
	}

	if (lastValid.tables.length === 0 && lastValid.refs.length === 0) {
		return next;
	}

	return {
		...lastValid,
		error: next.error
	};
}

function getParseErrorMessage(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}

	if (
		error &&
		typeof error === 'object' &&
		'message' in error &&
		typeof error.message === 'string'
	) {
		return error.message;
	}

	return 'Parse error';
}
