import type { DiagramRef } from './dbml-diagram-parser';

export type RefTarget = Pick<DiagramRef, 'fromTable' | 'fromField' | 'toTable' | 'toField'>;

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildFieldRefPatternSource(tableName: string, fieldName: string): string {
	return `(?<![A-Za-z0-9_.])${escapeRegExp(tableName)}\\.${escapeRegExp(fieldName)}(?![A-Za-z0-9_])`;
}

function buildTableRefPatternSource(tableName: string): string {
	return `(?<![A-Za-z0-9_.])${escapeRegExp(tableName)}\\.[A-Za-z0-9_]+(?![A-Za-z0-9_])`;
}

function isStandaloneRefLine(trimmedLine: string): boolean {
	return /^Ref(?:\s|:)/.test(trimmedLine) && !trimmedLine.includes('{');
}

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

function removeInlineRefFromLine(line: string, targetPatternSource: string): string | null {
	const refExpr = `ref:\\s*(?:<>|[><\\-])\\s*${targetPatternSource}`;
	const basePattern = new RegExp(refExpr);
	if (!basePattern.test(line)) {
		return null;
	}

	let updated = line;
	const precededByComma = new RegExp(`,\\s*${refExpr}`);
	const followedByComma = new RegExp(`${refExpr}\\s*,\\s*`);

	if (precededByComma.test(updated)) {
		updated = updated.replace(precededByComma, '');
	} else if (followedByComma.test(updated)) {
		updated = updated.replace(followedByComma, '');
	} else {
		updated = updated.replace(basePattern, '');
	}

	return updated.replace(/\s*\[\s*\]/, '');
}

/**
 * Removes a standalone or inline Ref matching the exact table/field identifiers.
 * Returns `null` when no matching Ref is found.
 */
export function removeRefFromDbml(dbml: string, ref: RefTarget): string | null {
	const fromPattern = new RegExp(buildFieldRefPatternSource(ref.fromTable, ref.fromField));
	const toPattern = new RegExp(buildFieldRefPatternSource(ref.toTable, ref.toField));

	const lines = dbml.split('\n');

	// 1. Try standalone Ref: line removal
	let foundStandalone = false;
	const filteredLines = lines.filter((line) => {
		const trimmed = line.trim();
		if (isStandaloneRefLine(trimmed) && fromPattern.test(trimmed) && toPattern.test(trimmed)) {
			foundStandalone = true;
			return false;
		}
		return true;
	});

	if (foundStandalone) {
		return cleanupDbml(filteredLines.join('\n'));
	}

	// 2. Try inline ref removal (e.g. field_name type [ref: > table.field, ...])
	const candidates = [
		{
			table: ref.fromTable,
			field: ref.fromField,
			targetPattern: buildFieldRefPatternSource(ref.toTable, ref.toField)
		},
		{
			table: ref.toTable,
			field: ref.toField,
			targetPattern: buildFieldRefPatternSource(ref.fromTable, ref.fromField)
		}
	];

	let insideTable = false;
	let currentTable = '';
	let braceDepth = 0;

	for (let i = 0; i < lines.length; i++) {
		const trimmed = lines[i].trim();

		if (!insideTable) {
			const tableMatch = trimmed.match(/^Table\s+(\S+)\s*\{/);
			if (tableMatch) {
				insideTable = true;
				currentTable = tableMatch[1];
				braceDepth = 1;
			}
			continue;
		}

		for (const ch of trimmed) {
			if (ch === '{') braceDepth++;
			else if (ch === '}') braceDepth--;
		}

		if (braceDepth <= 0) {
			insideTable = false;
			continue;
		}

		for (const cand of candidates) {
			if (currentTable !== cand.table) continue;

			const fieldMatch = trimmed.match(/^(\S+)\s+/);
			if (!fieldMatch || fieldMatch[1] !== cand.field) continue;

			const updatedLine = removeInlineRefFromLine(lines[i], cand.targetPattern);
			if (updatedLine === null) continue;

			lines[i] = updatedLine;
			return cleanupDbml(lines.join('\n'));
		}
	}

	return null;
}

/**
 * Removes a table definition along with standalone and inline Refs targeting it.
 */
export function removeTableFromDbml(dbml: string, tableName: string): string {
	const lines = dbml.split('\n');
	const newLines: string[] = [];
	let insideTarget = false;
	let braceDepth = 0;

	for (const line of lines) {
		const trimmed = line.trim();
		if (!insideTarget) {
			const tableMatch = trimmed.match(/^Table\s+(\S+)\s*\{/);
			if (tableMatch && tableMatch[1] === tableName) {
				insideTarget = true;
				braceDepth = 1;
				continue;
			}
			newLines.push(line);
		} else {
			for (const ch of trimmed) {
				if (ch === '{') braceDepth++;
				else if (ch === '}') braceDepth--;
			}
			if (braceDepth <= 0) {
				insideTarget = false;
			}
		}
	}

	const tableRefPatternSource = buildTableRefPatternSource(tableName);
	const tableRefPattern = new RegExp(tableRefPatternSource);

	const filtered = newLines
		.filter((line) => {
			const trimmed = line.trim();
			if (!isStandaloneRefLine(trimmed)) return true;
			return !tableRefPattern.test(trimmed);
		})
		.map((line) => removeInlineRefFromLine(line, tableRefPatternSource) ?? line);

	return cleanupDbml(filtered.join('\n'));
}

/**
 * Removes a field definition from a table along with standalone and inline Refs targeting it.
 */
export function removeFieldFromDbml(dbml: string, tableName: string, fieldName: string): string {
	const lines = dbml.split('\n');
	const newLines: string[] = [];
	let insideTarget = false;
	let braceDepth = 0;

	for (const line of lines) {
		const trimmed = line.trim();
		if (!insideTarget) {
			const tableMatch = trimmed.match(/^Table\s+(\S+)\s*\{/);
			if (tableMatch && tableMatch[1] === tableName) {
				insideTarget = true;
				braceDepth = 1;
				newLines.push(line);
				continue;
			}
			newLines.push(line);
		} else {
			for (const ch of trimmed) {
				if (ch === '{') braceDepth++;
				else if (ch === '}') braceDepth--;
			}
			if (braceDepth <= 0) {
				insideTarget = false;
				newLines.push(line);
				continue;
			}
			const fieldMatch = trimmed.match(/^(\S+)\s+/);
			if (fieldMatch && fieldMatch[1] === fieldName) {
				continue;
			}
			newLines.push(line);
		}
	}

	const fieldRefPatternSource = buildFieldRefPatternSource(tableName, fieldName);
	const fieldRefPattern = new RegExp(fieldRefPatternSource);

	const filtered = newLines
		.filter((line) => {
			const trimmed = line.trim();
			if (!isStandaloneRefLine(trimmed)) return true;
			return !fieldRefPattern.test(trimmed);
		})
		.map((line) => removeInlineRefFromLine(line, fieldRefPatternSource) ?? line);

	return cleanupDbml(filtered.join('\n'));
}
