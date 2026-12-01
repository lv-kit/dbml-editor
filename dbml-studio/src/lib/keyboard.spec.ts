import { describe, expect, it, vi } from 'vitest';
import { handlePseudoButtonKeydown, handlePseudoButtonKeyup } from './keyboard';

function keyboardEvent(key: string) {
	// ハンドラは key の参照と preventDefault の呼び出しだけを行うため、キャンセル可能な Event で足りる。
	return Object.assign(new Event('keydown', { cancelable: true }), {
		key
	}) as KeyboardEvent;
}

describe('handlePseudoButtonKeydown', () => {
	it('runs the action on Enter and prevents the default', () => {
		const action = vi.fn();
		const event = keyboardEvent('Enter');

		handlePseudoButtonKeydown(event, action);

		expect(action).toHaveBeenCalledOnce();
		expect(event.defaultPrevented).toBe(true);
	});

	it('prevents page scrolling on Space without running the action yet', () => {
		const action = vi.fn();
		const event = keyboardEvent(' ');

		handlePseudoButtonKeydown(event, action);

		expect(action).not.toHaveBeenCalled();
		expect(event.defaultPrevented).toBe(true);
	});

	it.each(['a', 'Tab', 'Escape', 'Spacebar'])('ignores %s', (key) => {
		const action = vi.fn();
		const event = keyboardEvent(key);

		handlePseudoButtonKeydown(event, action);

		expect(action).not.toHaveBeenCalled();
		expect(event.defaultPrevented).toBe(false);
	});
});

describe('handlePseudoButtonKeyup', () => {
	it('runs the action when Space is released and prevents the default', () => {
		const action = vi.fn();
		const event = keyboardEvent(' ');

		handlePseudoButtonKeyup(event, action);

		expect(action).toHaveBeenCalledOnce();
		expect(event.defaultPrevented).toBe(true);
	});

	it.each(['Enter', 'a', 'Tab'])('ignores %s so Enter does not run the action twice', (key) => {
		const action = vi.fn();
		const event = keyboardEvent(key);

		handlePseudoButtonKeyup(event, action);

		expect(action).not.toHaveBeenCalled();
		expect(event.defaultPrevented).toBe(false);
	});
});
