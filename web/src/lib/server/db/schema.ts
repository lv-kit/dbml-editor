import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const task = sqliteTable('task', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	title: text('title').notNull(),
	priority: integer('priority').notNull().default(1)
});

export const organization = sqliteTable('organization', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull(),
	slug: text('slug').notNull().unique(),
	createdAt: integer('created_at', { mode: 'timestamp_ms' })
		.notNull()
		.default(sql`(unixepoch() * 1000)`),
	deletedAt: integer('deleted_at', { mode: 'timestamp_ms' })
});

export const user = sqliteTable('user', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull(),
	email: text('email').notNull().unique(),
	userType: text('user_type').notNull(),
	role: text('role').notNull().default('member'),
	organizationId: integer('organization_id').references(() => organization.id),
	authProvider: text('auth_provider'),
	authProviderId: text('auth_provider_id'),
	createdAt: integer('created_at', { mode: 'timestamp_ms' })
		.notNull()
		.default(sql`(unixepoch() * 1000)`),
	deletedAt: integer('deleted_at', { mode: 'timestamp_ms' })
});

export const project = sqliteTable('project', {
	id: integer('id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull(),
	dbmlContent: text('dbml_content').notNull().default(''),
	userId: integer('user_id')
		.notNull()
		.references(() => user.id),
	createdAt: integer('created_at', { mode: 'timestamp_ms' })
		.notNull()
		.default(sql`(unixepoch() * 1000)`),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
		.notNull()
		.default(sql`(unixepoch() * 1000)`),
	deletedAt: integer('deleted_at', { mode: 'timestamp_ms' })
});
