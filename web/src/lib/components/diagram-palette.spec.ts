import { describe, expect, it } from 'vitest';

import {
	DIAGRAM_MAX_VIEW_SCALE,
	DIAGRAM_MIN_VIEW_SCALE,
	diagramPalette,
	zoomPercent,
	zoomViewBox
} from './diagram-palette';

describe('diagramPalette', () => {
	it('returns different canvas colors for light and dark mode', () => {
		expect(diagramPalette(false).canvasBg).not.toBe(diagramPalette(true).canvasBg);
	});
});

describe('zoomViewBox', () => {
	const viewBox = { x: 0, y: 0, w: 800, h: 600 };

	it('zooms in around the center', () => {
		expect(zoomViewBox(viewBox, 0.5, 800)).toEqual({ x: 200, y: 150, w: 400, h: 300 });
	});

	it('zooms out around the center', () => {
		expect(zoomViewBox(viewBox, 2, 800)).toEqual({ x: -400, y: -300, w: 1600, h: 1200 });
	});

	it('stops at the maximum zoom level', () => {
		const result = zoomViewBox(viewBox, 0.001, 800);
		expect(result.w).toBe(800 / DIAGRAM_MAX_VIEW_SCALE);
		expect(result.h).toBeCloseTo(600 / DIAGRAM_MAX_VIEW_SCALE);
	});

	it('stops at the minimum zoom level', () => {
		expect(zoomViewBox(viewBox, 1000, 800).w).toBe(800 / DIAGRAM_MIN_VIEW_SCALE);
	});

	it('keeps zooming in the requested direction when already outside the limits', () => {
		const zoomedPastMaximum = { x: 0, y: 0, w: 50, h: 37.5 };
		expect(zoomViewBox(zoomedPastMaximum, 0.8, 800).w).toBe(50);
		expect(zoomViewBox(zoomedPastMaximum, 1.25, 800).w).toBeCloseTo(62.5);

		const zoomedPastMinimum = { x: 0, y: 0, w: 16000, h: 12000 };
		expect(zoomViewBox(zoomedPastMinimum, 1.25, 800).w).toBe(16000);
		expect(zoomViewBox(zoomedPastMinimum, 0.8, 800).w).toBeCloseTo(12800);
	});

	it('leaves an unmeasured view box unchanged', () => {
		expect(zoomViewBox({ x: 0, y: 0, w: 0, h: 0 }, 0.5, 800)).toEqual({ x: 0, y: 0, w: 0, h: 0 });
		expect(zoomViewBox(viewBox, 0.5, 0)).toBe(viewBox);
	});
});

describe('zoomPercent', () => {
	it('reports the zoom level relative to the container width', () => {
		expect(zoomPercent({ x: 0, y: 0, w: 400, h: 300 }, 800)).toBe(200);
		expect(zoomPercent({ x: 0, y: 0, w: 0, h: 0 }, 800)).toBe(100);
	});
});
