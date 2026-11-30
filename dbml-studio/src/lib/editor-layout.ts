export const SPLIT_RATIO_STORAGE_KEY = 'editorSplitRatio';
export const DEFAULT_SPLIT_RATIO = 0.5;
export const MIN_SPLIT_RATIO = 0.2;
export const MAX_SPLIT_RATIO = 0.8;
export const SPLIT_RATIO_KEYBOARD_STEP = 0.05;

export function clampSplitRatio(ratio: number): number {
	if (!Number.isFinite(ratio)) return DEFAULT_SPLIT_RATIO;
	return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

export function parseStoredSplitRatio(storedValue: string | null): number {
	if (storedValue === null || storedValue.trim() === '') return DEFAULT_SPLIT_RATIO;
	return clampSplitRatio(Number(storedValue));
}

export function splitRatioFromPointer(
	pointerX: number,
	container: { left: number; width: number }
): number {
	if (container.width <= 0) return DEFAULT_SPLIT_RATIO;
	return clampSplitRatio((pointerX - container.left) / container.width);
}

export function stepSplitRatio(ratio: number, step: number): number {
	return clampSplitRatio(ratio + step);
}

interface ShortcutKeyState {
	key: string;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
}

export function isSaveShortcut(event: ShortcutKeyState): boolean {
	return (
		event.key.toLowerCase() === 's' &&
		(event.metaKey || event.ctrlKey) &&
		!event.altKey &&
		!event.shiftKey
	);
}

export function saveShortcutLabel(platform: string): string {
	return /mac|iphone|ipad/i.test(platform) ? '⌘S' : 'Ctrl+S';
}
