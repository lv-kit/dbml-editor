import { Parser, type Database, type Field, type Ref, type Table } from '@dbml/core';

import type { DiagramRef } from './dbml-diagram-parser';

export const DEFAULT_SCHEMA_NAME = 'public';

export interface TableTarget {
	schema: string;
	table: string;
}

export interface FieldTarget extends TableTarget {
	field: string;
}

export type RefTarget = Pick<
	DiagramRef,
	'fromSchema' | 'fromTable' | 'fromField' | 'toSchema' | 'toTable' | 'toField'
>;

interface TextRange {
	start: number;
	end: number;
}

interface TextEdit extends TextRange {
	replacement: string;
}

const PLAIN_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function cleanupDbml(text: string): string {
	const lines = text.split('\n');
	const cleaned: string[] = [];
	for (const line of lines) {
		if (line.trim() === '' && cleaned.length > 0 && cleaned[cleaned.length - 1].trim() === '') {
			continue;
		}
		cleaned.push(line);
	}
	while (cleaned.length > 0 && cleaned[cleaned.length - 1].trim() === '') {
		cleaned.pop();
	}
	return cleaned.join('\n') + '\n';
}

function parseDbml(dbml: string): Database | null {
	try {
		return new Parser().parse(dbml, 'dbmlv2');
	} catch {
		return null;
	}
}

function findTable(database: Database, target: TableTarget): Table | undefined {
	return database.schemas
		.find((schema) => schema.name === target.schema)
		?.tables.find((table) => table.name === target.table);
}

function collectRefs(database: Database): Ref[] {
	return [...new Set(database.schemas.flatMap((schema) => schema.refs))];
}

function tokenRange(element: { token: { start: { offset: number }; end: { offset: number } } }) {
	return { start: element.token.start.offset, end: element.token.end.offset };
}

function contains(outer: TextRange, inner: TextRange): boolean {
	return outer.start <= inner.start && inner.end <= outer.end;
}

/** Widens a range to whole lines when only whitespace or a trailing `//` comment shares them. */
function expandToWholeLines(text: string, range: TextRange): TextRange {
	const lineStart = text.lastIndexOf('\n', range.start - 1) + 1;
	const newlineIndex = text.indexOf('\n', range.end);
	const lineEnd = newlineIndex === -1 ? text.length : newlineIndex;

	const before = text.slice(lineStart, range.start);
	const after = text.slice(range.end, lineEnd);
	if (before.trim() !== '' || !/^\s*(?:\/\/.*)?$/.test(after)) {
		return range;
	}
	return { start: lineStart, end: newlineIndex === -1 ? lineEnd : lineEnd + 1 };
}

/** Returns the index just past the string literal that starts at `index`. */
function skipStringLiteral(text: string, index: number, limit: number): number {
	const quote = text[index];
	if (quote === "'" && text.startsWith("'''", index)) {
		const close = text.indexOf("'''", index + 3);
		return close === -1 || close + 3 > limit ? limit : close + 3;
	}
	let position = index + 1;
	while (position < limit && text[position] !== quote) {
		position += text[position] === '\\' ? 2 : 1;
	}
	return Math.min(position + 1, limit);
}

function isQuote(character: string): boolean {
	return character === "'" || character === '"' || character === '`';
}

/** Returns the index just past the comment that starts at `index`, or `null` if none starts. */
function skipComment(text: string, index: number, limit: number): number | null {
	if (text.startsWith('//', index)) {
		const newline = text.indexOf('\n', index);
		return newline === -1 || newline > limit ? limit : newline;
	}
	if (text.startsWith('/*', index)) {
		const close = text.indexOf('*/', index + 2);
		return close === -1 || close + 2 > limit ? limit : close + 2;
	}
	return null;
}

/** Finds the top-level `[...]` settings list of a field that contains the given range. */
function findSettingsList(text: string, field: TextRange, inner: TextRange): TextRange | null {
	let depth = 0;
	let open = -1;
	for (let index = field.start; index < field.end; index++) {
		const character = text[index];
		const commentEnd = skipComment(text, index, field.end);
		if (commentEnd !== null) {
			index = commentEnd - 1;
		} else if (isQuote(character)) {
			index = skipStringLiteral(text, index, field.end) - 1;
		} else if (character === '[') {
			if (depth === 0) open = index;
			depth++;
		} else if (character === ']' && depth > 0) {
			depth--;
			if (depth === 0) {
				const list = { start: open, end: index + 1 };
				if (contains(list, inner)) return list;
			}
		}
	}
	return null;
}

/**
 * Splits the inside of a `[...]` settings list into its comma-separated settings. Returns `null`
 * when the list contains a comment, because removing a setting could not keep it in place.
 */
function splitSettings(text: string, list: TextRange): TextRange[] | null {
	const settings: TextRange[] = [];
	let depth = 0;
	let settingStart = list.start + 1;
	const contentEnd = list.end - 1;
	for (let index = settingStart; index <= contentEnd; index++) {
		const character = text[index];
		if (index < contentEnd && skipComment(text, index, contentEnd) !== null) {
			return null;
		} else if (index < contentEnd && isQuote(character)) {
			index = skipStringLiteral(text, index, contentEnd) - 1;
		} else if (character === '(' || character === '[') {
			depth++;
		} else if ((character === ')' || character === ']') && index < contentEnd) {
			depth--;
		} else if (index === contentEnd || (character === ',' && depth === 0)) {
			settings.push({ start: settingStart, end: index });
			settingStart = index + 1;
		}
	}
	return settings;
}

/**
 * Rewrites a settings list without the given inline ref settings. A single-line list is joined
 * with `, `; a multi-line list keeps each remaining setting's line break and indentation.
 * Returns `null` when the list cannot be rewritten safely.
 */
function settingsListWithout(text: string, list: TextRange, refs: TextRange[]): TextEdit | null {
	const settings = splitSettings(text, list);
	if (!settings) return null;
	const kept = settings
		.filter((setting) => !refs.some((ref) => contains(setting, ref)))
		.map((setting) => text.slice(setting.start, setting.end))
		.filter((setting) => setting.trim() !== '');

	if (kept.length === 0) {
		const precedingWhitespace = /\s*$/.exec(text.slice(0, list.start))?.[0].length ?? 0;
		return { start: list.start - precedingWhitespace, end: list.end, replacement: '' };
	}

	if (!text.slice(list.start, list.end).includes('\n')) {
		return { ...list, replacement: `[${kept.map((setting) => setting.trim()).join(', ')}]` };
	}

	const lastSetting = settings[settings.length - 1];
	const closingWhitespace = /\s*$/.exec(text.slice(lastSetting.start, lastSetting.end))?.[0] ?? '';
	const lines = kept.map((setting) => setting.trimEnd());
	return { ...list, replacement: `[${lines.join(',')}${closingWhitespace}]` };
}

/** Builds the edits that remove the given Refs, rewriting settings lists for inline Refs. */
function refRemovalEdits(text: string, refs: Ref[], database: Database): TextEdit[] | null {
	const fields = allTables(database).flatMap((table) => table.fields.map(tokenRange));
	const edits: TextEdit[] = [];
	const inlineRefsByList = new Map<string, { list: TextRange; refs: TextRange[] }>();

	for (const ref of refs) {
		const range = tokenRange(ref);
		const field = fields.find((candidate) => contains(candidate, range));
		if (!field) {
			edits.push({ ...expandToWholeLines(text, range), replacement: '' });
			continue;
		}
		const list = findSettingsList(text, field, range);
		if (!list) return null;
		const key = `${list.start}:${list.end}`;
		const group = inlineRefsByList.get(key) ?? { list, refs: [] };
		group.refs.push(range);
		inlineRefsByList.set(key, group);
	}

	for (const group of inlineRefsByList.values()) {
		const edit = settingsListWithout(text, group.list, group.refs);
		if (!edit) return null;
		edits.push(edit);
	}
	return edits;
}

/**
 * Applies the edits to the text. Edits nested in another edit are dropped because the outer
 * edit replaces them already. Returns `null` when edits partially overlap.
 */
function applyEdits(text: string, edits: TextEdit[]): string | null {
	const sorted = [...edits].sort((a, b) => a.start - b.start || b.end - a.end);
	const merged: TextEdit[] = [];
	for (const edit of sorted) {
		const previous = merged[merged.length - 1];
		if (previous && contains(previous, edit)) continue;
		if (previous && edit.start < previous.end) return null;
		merged.push(edit);
	}

	let result = text;
	for (const edit of merged.reverse()) {
		result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
	}
	return result;
}

interface RemovedElements {
	table?: Table;
	field?: Field;
	refs: Ref[];
}

/**
 * Describes the tables, fields and Refs of a schema model as sorted lines, leaving out the
 * removed elements. Two models with equal descriptions differ only in formatting.
 */
function describeModel(database: Database, removed: RemovedElements = { refs: [] }): string {
	const lines: string[] = [];
	for (const schema of database.schemas) {
		for (const table of schema.tables) {
			if (table === removed.table) continue;
			const indexes = table.indexes.map((index) => [
				index.name ?? null,
				index.type ?? null,
				index.unique ?? null,
				index.pk ?? null,
				index.note ?? null,
				index.columns.map((column) => [column.type, column.value])
			]);
			lines.push(
				JSON.stringify(['table', schema.name, table.name, table.alias, table.note, indexes])
			);
			for (const field of table.fields) {
				if (field === removed.field) continue;
				lines.push(
					JSON.stringify([
						'field',
						schema.name,
						table.name,
						field.name,
						field.type?.type_name ?? null,
						field.pk ?? null,
						field.unique ?? null,
						field.not_null ?? null,
						field.increment ?? null,
						field.dbdefault ?? null,
						field.note ?? null
					])
				);
			}
		}
	}
	for (const ref of collectRefs(database)) {
		if (removed.refs.includes(ref)) continue;
		const endpoints = ref.endpoints.map((endpoint) => [
			endpoint.relation,
			endpoint.fields.map((field) => [field.table.schema.name, field.table.name, field.name])
		]);
		lines.push(JSON.stringify(['ref', ref.onDelete ?? null, ref.onUpdate ?? null, endpoints]));
	}
	return lines.sort().join('\n');
}

/**
 * Applies the edits and accepts the result only when it parses as DBML and its model equals the
 * original model without the removed elements, so nothing else is lost silently.
 */
function applyValidatedEdits(
	dbml: string,
	edits: TextEdit[] | null,
	expectedModel: string
): string | null {
	const edited = edits && applyEdits(dbml, edits);
	if (edited === null) return null;

	const cleaned = cleanupDbml(edited);
	const database = parseDbml(cleaned);
	return database && describeModel(database) === expectedModel ? cleaned : null;
}

function removalOf(range: TextRange): TextEdit {
	return { ...range, replacement: '' };
}

function allTables(database: Database): Table[] {
	return database.schemas.flatMap((schema) => schema.tables);
}

function endpointMatches(ref: Ref, index: number, target: FieldTarget): boolean {
	return ref.endpoints[index].fields.some(
		(field) =>
			field.name === target.field &&
			field.table.name === target.table &&
			field.table.schema.name === target.schema
	);
}

/**
 * Removes the Ref between the two fields, whether written inline, as a `Ref:` line or as a
 * `Ref { }` block. Returns `null` when no such Ref exists or the result would not parse.
 */
export function removeRefFromDbml(dbml: string, target: RefTarget): string | null {
	const database = parseDbml(dbml);
	if (!database) return null;

	const from = { schema: target.fromSchema, table: target.fromTable, field: target.fromField };
	const to = { schema: target.toSchema, table: target.toTable, field: target.toField };
	const ref = collectRefs(database).find(
		(candidate) =>
			candidate.endpoints.length >= 2 &&
			((endpointMatches(candidate, 0, from) && endpointMatches(candidate, 1, to)) ||
				(endpointMatches(candidate, 0, to) && endpointMatches(candidate, 1, from)))
	);
	if (!ref) return null;

	return applyValidatedEdits(
		dbml,
		refRemovalEdits(dbml, [ref], database),
		describeModel(database, { refs: [ref] })
	);
}

/**
 * Removes a table definition along with every Ref that targets it. Returns `null` when the
 * table does not exist or the result would not parse (nothing is partially removed).
 */
export function removeTableFromDbml(dbml: string, target: TableTarget): string | null {
	const database = parseDbml(dbml);
	if (!database) return null;

	const table = findTable(database, target);
	if (!table) return null;

	const refs = collectRefs(database).filter((ref) =>
		ref.endpoints.some((endpoint) => endpoint.fields.some((field) => field.table === table))
	);
	const refEdits = refRemovalEdits(dbml, refs, database);
	if (!refEdits) return null;

	const tableEdit = removalOf(expandToWholeLines(dbml, tokenRange(table)));
	return applyValidatedEdits(
		dbml,
		[tableEdit, ...refEdits],
		describeModel(database, { table, refs })
	);
}

/**
 * Removes a field definition along with every Ref that targets it. Returns `null` when the
 * field does not exist or the result would not parse (nothing is partially removed).
 */
export function removeFieldFromDbml(
	dbml: string,
	target: TableTarget,
	fieldName: string
): string | null {
	const database = parseDbml(dbml);
	if (!database) return null;

	const field = findTable(database, target)?.fields.find(
		(candidate) => candidate.name === fieldName
	);
	if (!field) return null;

	const refs = collectRefs(database).filter((ref) =>
		ref.endpoints.some((endpoint) => endpoint.fields.includes(field))
	);
	const refEdits = refRemovalEdits(dbml, refs, database);
	if (!refEdits) return null;

	const fieldEdit = removalOf(expandToWholeLines(dbml, tokenRange(field)));
	return applyValidatedEdits(
		dbml,
		[fieldEdit, ...refEdits],
		describeModel(database, { field, refs })
	);
}

function formatIdentifier(name: string): string {
	if (PLAIN_IDENTIFIER.test(name)) return name;
	return `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function formatFieldReference(target: FieldTarget): string {
	const schema = target.schema === DEFAULT_SCHEMA_NAME ? '' : `${formatIdentifier(target.schema)}.`;
	return `${schema}${formatIdentifier(target.table)}.${formatIdentifier(target.field)}`;
}

/**
 * Appends a `Ref:` line from one field to another. Returns `null` when the result would not
 * parse.
 */
export function addRefToDbml(dbml: string, from: FieldTarget, to: FieldTarget): string | null {
	const updated = `${dbml}\nRef: ${formatFieldReference(from)} > ${formatFieldReference(to)}\n`;
	return parseDbml(updated) ? updated : null;
}
