import { describe, expect, it } from 'vitest';

import { SAVE_FAILED_MESSAGE, SESSION_EXPIRED_MESSAGE, interpretSaveResult } from './project-save';

describe('interpretSaveResult', () => {
	it('treats a success result as saved', () => {
		expect(interpretSaveResult({ type: 'success', status: 200 })).toEqual({ saved: true });
	});

	it('shows the server message for a failure result', () => {
		expect(
			interpretSaveResult({
				type: 'failure',
				status: 403,
				data: { error: 'このプロジェクトを編集する権限がありません' }
			})
		).toEqual({
			saved: false,
			message: '保存に失敗しました: このプロジェクトを編集する権限がありません'
		});
	});

	it('falls back to a generic message when a failure has no error text', () => {
		expect(interpretSaveResult({ type: 'failure', status: 400 })).toEqual({
			saved: false,
			message: SAVE_FAILED_MESSAGE
		});
		expect(interpretSaveResult({ type: 'failure', status: 400, data: { error: 42 } })).toEqual({
			saved: false,
			message: SAVE_FAILED_MESSAGE
		});
	});

	it('asks the user to sign in again for a redirect result', () => {
		expect(interpretSaveResult({ type: 'redirect', status: 303, location: '/login' })).toEqual({
			saved: false,
			message: SESSION_EXPIRED_MESSAGE
		});
	});

	it('treats an error result as not saved', () => {
		expect(interpretSaveResult({ type: 'error', error: new Error('boom') })).toEqual({
			saved: false,
			message: SAVE_FAILED_MESSAGE
		});
	});

	it('treats an unexpected result shape as not saved', () => {
		const unexpected = JSON.parse('{}') as Parameters<typeof interpretSaveResult>[0];
		expect(interpretSaveResult(unexpected)).toEqual({
			saved: false,
			message: SAVE_FAILED_MESSAGE
		});
	});
});
