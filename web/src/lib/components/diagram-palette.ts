export interface DiagramPalette {
	canvasBg: string;
	canvasDot: string;
	tableBg: string;
	tableHeaderBg: string;
	tableName: string;
	tableBorder: string;
	tableShadow: string;
	refLine: string;
	selection: string;
	rowSeparator: string;
	fieldName: string;
	pkFieldName: string;
	fieldType: string;
	pkColor: string;
	dot: string;
	dotStroke: string;
	noteDot: string;
	noteBg: string;
	noteBorder: string;
	noteAccent: string;
	noteShadow: string;
	noteLabel: string;
	noteText: string;
	emptyText: string;
}

// SVG attributes need concrete colors, so the diagram keeps hex values that
// mirror the CSS tokens in routes/layout.css (neutral base, indigo accent).
const LIGHT_PALETTE: DiagramPalette = {
	canvasBg: '#f8f9fb',
	canvasDot: '#dcdfe5',
	tableBg: '#ffffff',
	tableHeaderBg: '#f4f5f8',
	tableName: '#1f2229',
	tableBorder: '#dcdfe5',
	tableShadow: 'rgba(16,18,24,0.06)',
	refLine: '#9aa0ad',
	selection: '#5b5bd6',
	rowSeparator: '#f0f1f4',
	fieldName: '#3f4350',
	pkFieldName: '#1f2229',
	fieldType: '#7b808c',
	pkColor: '#d97706',
	dot: '#c9ccd4',
	dotStroke: '#ffffff',
	noteDot: '#f59e0b',
	noteBg: '#fef9c3',
	noteBorder: '#fbbf24',
	noteAccent: '#fbbf24',
	noteShadow: 'rgba(0,0,0,0.06)',
	noteLabel: '#b45309',
	noteText: '#78350f',
	emptyText: '#6b7080'
};

const DARK_PALETTE: DiagramPalette = {
	canvasBg: '#141518',
	canvasDot: '#2a2c33',
	tableBg: '#1c1d22',
	tableHeaderBg: '#23252b',
	tableName: '#eceef2',
	tableBorder: '#33353d',
	tableShadow: 'rgba(0,0,0,0.35)',
	refLine: '#666b78',
	selection: '#8f92f2',
	rowSeparator: '#26282e',
	fieldName: '#c9ccd4',
	pkFieldName: '#eceef2',
	fieldType: '#8b909c',
	pkColor: '#fbbf24',
	dot: '#4a4e5a',
	dotStroke: '#1c1d22',
	noteDot: '#fbbf24',
	noteBg: '#1c1406',
	noteBorder: '#ca8a04',
	noteAccent: '#ca8a04',
	noteShadow: 'rgba(0,0,0,0.4)',
	noteLabel: '#fde68a',
	noteText: '#fef3c7',
	emptyText: '#8b909c'
};

export function diagramPalette(darkMode: boolean): DiagramPalette {
	return darkMode ? DARK_PALETTE : LIGHT_PALETTE;
}

export const DIAGRAM_MIN_VIEW_SCALE = 0.1;
export const DIAGRAM_MAX_VIEW_SCALE = 10;

export interface DiagramViewBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

/**
 * Zooms the view box around its center. `factor` < 1 zooms in, > 1 zooms out.
 * `baseWidth` is the container width, used to keep the zoom level within limits.
 */
export function zoomViewBox(
	viewBox: DiagramViewBox,
	factor: number,
	baseWidth: number
): DiagramViewBox {
	if (baseWidth <= 0 || viewBox.w <= 0) return viewBox;
	// Wheel zoom is unbounded, so the current width can already be past a limit.
	// Clamp only in the direction of travel so a button never jumps the other way.
	const minimumWidth = Math.min(viewBox.w, baseWidth / DIAGRAM_MAX_VIEW_SCALE);
	const maximumWidth = Math.max(viewBox.w, baseWidth / DIAGRAM_MIN_VIEW_SCALE);
	const nextWidth = Math.min(maximumWidth, Math.max(minimumWidth, viewBox.w * factor));
	const appliedFactor = nextWidth / viewBox.w;
	const nextHeight = viewBox.h * appliedFactor;
	const centerX = viewBox.x + viewBox.w / 2;
	const centerY = viewBox.y + viewBox.h / 2;
	return { x: centerX - nextWidth / 2, y: centerY - nextHeight / 2, w: nextWidth, h: nextHeight };
}

/** Zoom level in percent, where 100% means one SVG unit per CSS pixel. */
export function zoomPercent(viewBox: DiagramViewBox, baseWidth: number): number {
	if (viewBox.w <= 0 || baseWidth <= 0) return 100;
	return Math.round((baseWidth / viewBox.w) * 100);
}
