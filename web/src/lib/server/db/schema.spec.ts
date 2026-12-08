import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { organization, project, task, user } from './schema';

describe('D1 schema', () => {
	it('defines the four application tables with integer primary keys', () => {
		for (const table of [organization, user, project, task]) {
			const config = getTableConfig(table);
			const id = config.columns.find((column) => column.name === 'id');

			expect(id?.primary).toBe(true);
			expect(id?.getSQLType()).toBe('integer');
		}

		expect([organization, user, project, task].map((table) => getTableConfig(table).name)).toEqual([
			'organization',
			'user',
			'project',
			'task'
		]);
	});

	it('preserves unique keys, nullable organization membership, and foreign keys', () => {
		const organizationConfig = getTableConfig(organization);
		const userConfig = getTableConfig(user);
		const projectConfig = getTableConfig(project);

		expect(organizationConfig.columns.find((column) => column.name === 'slug')?.isUnique).toBe(
			false
		);
		expect(
			organizationConfig.indexes
				.filter((index) => index.config.unique)
				.map((index) => index.config.name)
		).toEqual(['organization_slug_active_unique']);
		expect(
			userConfig.indexes
				.filter((index) => index.config.unique)
				.map((index) => index.config.name)
				.sort()
		).toEqual(['user_auth_user_id_active_unique', 'user_email_active_unique']);
		expect(userConfig.columns.find((column) => column.name === 'organization_id')?.notNull).toBe(
			false
		);
		expect(userConfig.foreignKeys).toHaveLength(2);
		expect(
			userConfig.foreignKeys
				.map((foreignKey) => foreignKey.reference().columns.map((column) => column.name)[0])
				.sort()
		).toEqual(['auth_user_id', 'organization_id']);
		expect(projectConfig.foreignKeys).toHaveLength(1);
		expect(projectConfig.foreignKeys[0].reference().columns.map((column) => column.name)).toEqual([
			'user_id'
		]);
	});

	it('maps persisted date fields to JavaScript Date values', () => {
		for (const column of [
			organization.createdAt,
			organization.deletedAt,
			user.createdAt,
			user.deletedAt,
			project.createdAt,
			project.updatedAt,
			project.deletedAt
		]) {
			expect(column.dataType).toBe('date');
		}
	});
});
