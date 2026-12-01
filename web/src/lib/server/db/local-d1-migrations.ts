import { readFile } from 'node:fs/promises';

const migrationsDirectory = new URL('../../../../migrations/', import.meta.url);

interface MigrationJournal {
	entries: { tag: string }[];
}

function isMigrationJournal(value: unknown): value is MigrationJournal {
	return (
		typeof value === 'object' &&
		value !== null &&
		'entries' in value &&
		Array.isArray(value.entries) &&
		value.entries.every(
			(entry: unknown) =>
				typeof entry === 'object' &&
				entry !== null &&
				'tag' in entry &&
				typeof entry.tag === 'string'
		)
	);
}

/**
 * Apply every migration listed in the Drizzle journal to a local D1 binding, in order.
 * Used by tests that run against Wrangler's in-memory D1.
 */
export async function applyLocalD1Migrations(binding: D1Database): Promise<void> {
	const journal: unknown = JSON.parse(
		await readFile(new URL('meta/_journal.json', migrationsDirectory), 'utf8')
	);
	if (!isMigrationJournal(journal)) throw new Error('invalid Drizzle migration journal');

	for (const { tag } of journal.entries) {
		const migration = await readFile(new URL(`${tag}.sql`, migrationsDirectory), 'utf8');
		for (const statement of migration.split('--> statement-breakpoint')) {
			if (statement.trim()) await binding.prepare(statement).run();
		}
	}
}
