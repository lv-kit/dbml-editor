import { describe, expect, it } from 'vitest';

import {
	DEFAULT_SPLIT_RATIO,
	MAX_SPLIT_RATIO,
	MIN_SPLIT_RATIO,
	clampSplitRatio,
	isSaveShortcut,
	parseStoredSplitRatio,
	saveShortcutLabel,
	splitRatioFromPointer,
	stepSplitRatio
} from './editor-layout';

describe('clampSplitRatio', () => {
	it('keeps values inside the allowed range', () => {
		expect(clampSplitRatio(0.4)).toBe(0.4);
	});

	it('limits values outside the allowed range', () => {
		expect(clampSplitRatio(0)).toBe(MIN_SPLIT_RATIO);
		expect(clampSplitRatio(1)).toBe(MAX_SPLIT_RATIO);
	});

	it('falls back to the default for non-finite values', () => {
		expect(clampSplitRatio(Number.NaN)).toBe(DEFAULT_SPLIT_RATIO);
		expect(clampSplitRatio(Number.POSITIVE_INFINITY)).toBe(DEFAULT_SPLIT_RATIO);
	});
});

describe('parseStoredSplitRatio', () => {
	it('restores a saved ratio', () => {
		expect(parseStoredSplitRatio('0.35')).toBe(0.35);
	});

	it('clamps an out-of-range saved ratio', () => {
		expect(parseStoredSplitRatio('0.01')).toBe(MIN_SPLIT_RATIO);
	});

	it('uses the default when nothing valid is saved', () => {
		expect(parseStoredSplitRatio(null)).toBe(DEFAULT_SPLIT_RATIO);
		expect(parseStoredSplitRatio('')).toBe(DEFAULT_SPLIT_RATIO);
		expect(parseStoredSplitRatio('wide')).toBe(DEFAULT_SPLIT_RATIO);
	});
});

describe('splitRatioFromPointer', () => {
	it('converts the pointer position to a ratio of the container', () => {
		expect(splitRatioFromPointer(300, { left: 100, width: 800 })).toBe(0.25);
	});

	it('clamps positions outside the container', () => {
		expect(splitRatioFromPointer(0, { left: 100, width: 800 })).toBe(MIN_SPLIT_RATIO);
		expect(splitRatioFromPointer(5000, { left: 100, width: 800 })).toBe(MAX_SPLIT_RATIO);
	});

	it('keeps the default when the container has no width', () => {
		expect(splitRatioFromPointer(300, { left: 0, width: 0 })).toBe(DEFAULT_SPLIT_RATIO);
	});
});

describe('stepSplitRatio', () => {
	it('moves the divider by the given step and clamps it', () => {
		expect(stepSplitRatio(0.5, 0.05)).toBeCloseTo(0.55);
		expect(stepSplitRatio(MAX_SPLIT_RATIO, 0.05)).toBe(MAX_SPLIT_RATIO);
	});
});

describe('isSaveShortcut', () => {
	const base = { key: 's', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };

	it('accepts Cmd+S and Ctrl+S', () => {
		expect(isSaveShortcut({ ...base, metaKey: true })).toBe(true);
		expect(isSaveShortcut({ ...base, ctrlKey: true })).toBe(true);
		expect(isSaveShortcut({ ...base, key: 'S', ctrlKey: true })).toBe(true);
	});

	it('rejects plain S and other modifier combinations', () => {
		expect(isSaveShortcut(base)).toBe(false);
		expect(isSaveShortcut({ ...base, metaKey: true, shiftKey: true })).toBe(false);
		expect(isSaveShortcut({ ...base, ctrlKey: true, altKey: true })).toBe(false);
		expect(isSaveShortcut({ ...base, key: 'a', metaKey: true })).toBe(false);
	});
});

describe('saveShortcutLabel', () => {
	it('uses the command key symbol on Apple platforms', () => {
		expect(saveShortcutLabel('MacIntel')).toBe('⌘S');
		expect(saveShortcutLabel('iPad')).toBe('⌘S');
	});

	it('uses Ctrl elsewhere', () => {
		expect(saveShortcutLabel('Win32')).toBe('Ctrl+S');
		expect(saveShortcutLabel('')).toBe('Ctrl+S');
	});
});
