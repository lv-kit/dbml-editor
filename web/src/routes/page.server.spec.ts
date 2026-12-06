import { describe, expect, it, vi } from 'vitest';
import { load } from './+page.server';

type LoadEvent = Parameters<typeof load>[0];
type TestSession = { uid: string; email: string } | null;

function databaseReturning(rows: unknown[]) {
	const where = vi.fn().mockResolvedValue(rows);
	const from = vi.fn(() => ({ where }));
	const select = vi.fn(() => ({ from }));
	return { select };
}

function loadEvent(session: TestSession, rows: unknown[] = []): LoadEvent {
	// load はこのイベントスタブの locals だけを読む。
	return { locals: { session, db: databaseReturning(rows) } } as unknown as LoadEvent;
}

async function redirectOf(event: LoadEvent) {
	try {
		await load(event);
	} catch (thrown) {
		return thrown as { status: number; location: string };
	}
	return null;
}

describe('/ のランディングページ', () => {
	it('未ログインはリダイレクトせずランディングページを表示する', async () => {
		const db = databaseReturning([]);
		const event = { locals: { session: null, db } } as unknown as LoadEvent;

		expect(await redirectOf(event)).toBeNull();
		expect(db.select).not.toHaveBeenCalled();
	});

	it('ログイン済みで業務ユーザー未登録なら /signup へ送る', async () => {
		const redirect = await redirectOf(loadEvent({ uid: 'auth-1', email: 'a@example.test' }, []));

		expect(redirect).toMatchObject({ status: 303, location: '/signup' });
	});

	it('ログイン済みで業務ユーザー登録済みなら /projects へ送る', async () => {
		const redirect = await redirectOf(
			loadEvent({ uid: 'auth-1', email: 'a@example.test' }, [{ id: 'user-1' }])
		);

		expect(redirect).toMatchObject({ status: 303, location: '/projects' });
	});
});
