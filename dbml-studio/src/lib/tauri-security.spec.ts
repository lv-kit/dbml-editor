import { describe, expect, it } from 'vitest';
import configSource from '../../src-tauri/tauri.conf.json?raw';
import capabilitySource from '../../src-tauri/capabilities/default.json?raw';

function asRecord(value: unknown): Record<string, unknown> {
	if (typeof value !== 'object' || value === null) throw new Error('object expected');
	return Object.fromEntries(Object.entries(value));
}

function parseDirectives(csp: string): Map<string, string[]> {
	const directives = new Map<string, string[]>();
	for (const part of csp.split(';')) {
		const [name, ...sources] = part.trim().split(/\s+/);
		if (name) directives.set(name, sources);
	}
	return directives;
}

const config = asRecord(JSON.parse(configSource));
const security = asRecord(asRecord(config.app).security);
const capability = asRecord(JSON.parse(capabilitySource));

describe('tauri.conf.json の CSP', () => {
	it('本番 CSP が設定されている', () => {
		expect(typeof security.csp).toBe('string');
	});

	it('スクリプトは自オリジンに限定し、unsafe-inline / unsafe-eval を許可しない', () => {
		const directives = parseDirectives(String(security.csp));
		expect(directives.get('default-src')).toEqual(["'self'"]);
		expect(directives.get('script-src')).toEqual(["'self'"]);
	});

	it('IPC だけを connect-src に許可し、外部ホストへの接続を許可しない', () => {
		const connectSources = parseDirectives(String(security.csp)).get('connect-src') ?? [];
		expect(connectSources).toEqual(["'self'", 'ipc:', 'http://ipc.localhost']);
	});

	it('object-src / base-uri / form-action / frame-ancestors を閉じている', () => {
		const directives = parseDirectives(String(security.csp));
		expect(directives.get('object-src')).toEqual(["'none'"]);
		expect(directives.get('base-uri')).toEqual(["'self'"]);
		expect(directives.get('form-action')).toEqual(["'none'"]);
		expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
	});

	it('開発用 CSP でも外部ホストへの接続を許可しない', () => {
		const directives = parseDirectives(String(security.devCsp));
		const connectSources = directives.get('connect-src') ?? [];
		expect(connectSources.every((source) => !/^https?:\/\/(?!ipc\.localhost)/.test(source))).toBe(
			true
		);
		expect(directives.get('script-src')).not.toContain("'unsafe-eval'");
	});
});

describe('capabilities/default.json の fs 権限', () => {
	const permissions = capability.permissions as unknown[];

	it('テキストファイルの読み書きだけを許可する', () => {
		const fsPermissions = permissions.filter(
			(permission) => typeof permission === 'string' && permission.startsWith('fs:')
		);
		expect(fsPermissions.toSorted()).toEqual([
			'fs:allow-read-text-file',
			'fs:allow-write-text-file'
		]);
	});

	it('アプリ用ディレクトリの読み取りを広く許可する fs:default を含まない', () => {
		expect(permissions).not.toContain('fs:default');
	});

	it('パスを広げるスコープ権限を含まない', () => {
		const scoped = permissions.filter(
			(permission) => typeof permission === 'object' && permission !== null
		);
		expect(scoped).toEqual([]);
	});
});
