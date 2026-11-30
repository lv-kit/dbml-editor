import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

// The editor reads the app's color tokens through CSS variables, so the
// `.dark` class on <html> switches the editor theme without reconfiguring it.
const editorChrome = EditorView.theme({
	'&': {
		height: '100%',
		backgroundColor: 'var(--color-card)',
		color: 'var(--color-card-foreground)',
		fontSize: '13px'
	},
	'.cm-scroller': {
		overflow: 'auto',
		fontFamily: 'var(--font-mono)',
		lineHeight: '1.6'
	},
	'.cm-content': { caretColor: 'var(--color-primary)', padding: '12px 0' },
	'.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-primary)', borderLeftWidth: '2px' },
	'&.cm-focused': { outline: 'none' },
	'&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection':
		{ backgroundColor: 'color-mix(in oklch, var(--color-primary) 22%, transparent)' },
	'.cm-activeLine': { backgroundColor: 'color-mix(in oklch, var(--color-muted) 70%, transparent)' },
	'.cm-gutters': {
		backgroundColor: 'var(--color-card)',
		color: 'var(--color-muted-foreground)',
		border: 'none',
		borderRight: '1px solid var(--color-border)'
	},
	'.cm-activeLineGutter': {
		backgroundColor: 'color-mix(in oklch, var(--color-muted) 70%, transparent)',
		color: 'var(--color-foreground)'
	},
	'.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 16px' },
	'.cm-foldGutter .cm-gutterElement': { padding: '0 4px', color: 'var(--color-muted-foreground)' },
	'.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
		backgroundColor: 'color-mix(in oklch, var(--color-primary) 18%, transparent)',
		outline: '1px solid color-mix(in oklch, var(--color-primary) 45%, transparent)'
	},
	'.cm-selectionMatch': {
		backgroundColor: 'color-mix(in oklch, var(--color-warning) 18%, transparent)'
	},
	'.cm-searchMatch': {
		backgroundColor: 'color-mix(in oklch, var(--color-warning) 28%, transparent)',
		outline: '1px solid color-mix(in oklch, var(--color-warning) 55%, transparent)'
	},
	'.cm-tooltip': {
		backgroundColor: 'var(--color-popover)',
		color: 'var(--color-popover-foreground)',
		border: '1px solid var(--color-border)',
		borderRadius: '6px',
		overflow: 'hidden'
	},
	'.cm-tooltip-autocomplete > ul > li[aria-selected]': {
		backgroundColor: 'var(--color-accent)',
		color: 'var(--color-accent-foreground)'
	},
	'.cm-panels': {
		backgroundColor: 'var(--color-muted)',
		color: 'var(--color-foreground)',
		borderColor: 'var(--color-border)'
	},
	'.cm-panel input, .cm-panel button': { fontSize: '12px' }
});

const syntaxColors = HighlightStyle.define([
	{
		tag: [tags.keyword, tags.operatorKeyword, tags.modifier],
		color: 'var(--color-syntax-keyword)'
	},
	{
		tag: [tags.typeName, tags.standard(tags.name), tags.className],
		color: 'var(--color-syntax-type)'
	},
	{ tag: [tags.string, tags.special(tags.string)], color: 'var(--color-syntax-string)' },
	{ tag: [tags.number, tags.bool, tags.null], color: 'var(--color-syntax-number)' },
	{
		tag: [tags.comment, tags.lineComment, tags.blockComment],
		color: 'var(--color-syntax-comment)',
		fontStyle: 'italic'
	},
	{ tag: [tags.bracket, tags.punctuation], color: 'var(--color-muted-foreground)' }
]);

export const codeEditorTheme = [editorChrome, syntaxHighlighting(syntaxColors)];
