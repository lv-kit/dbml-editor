import type { ActionResult } from '@sveltejs/kit';

export const SAVE_FAILED_MESSAGE = '保存に失敗しました。時間をおいて再度お試しください。';
export const SESSION_EXPIRED_MESSAGE =
	'保存できませんでした。ログインの有効期限が切れた可能性があります。再度ログインしてから保存してください。';

export type SaveOutcome = { saved: true } | { saved: false; message: string };

/**
 * Interprets the result of the project `save` form action.
 * JSON action responses report failures with HTTP 200, so only the result type tells whether it saved.
 */
export function interpretSaveResult(result: ActionResult): SaveOutcome {
	switch (result.type) {
		case 'success':
			return { saved: true };
		case 'failure': {
			const error: unknown = result.data?.error;
			return {
				saved: false,
				message:
					typeof error === 'string' && error ? `保存に失敗しました: ${error}` : SAVE_FAILED_MESSAGE
			};
		}
		case 'redirect':
			return { saved: false, message: SESSION_EXPIRED_MESSAGE };
		default:
			// Covers 'error' and any response that is not a well-formed ActionResult.
			return { saved: false, message: SAVE_FAILED_MESSAGE };
	}
}
