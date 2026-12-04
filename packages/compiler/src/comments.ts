export type Node = { type: string; start: number; end: number; [key: string]: any };
export type Comment = { type: 'Line' | 'Block'; value: string; start: number; end: number };

/** Comments before and after a JavaScript node. */
export const leadingComments = new WeakMap<Node, Comment[]>();
export const trailingComments = new WeakMap<Node, Comment[]>();
/**
 * Comments that esrap cannot place, printed by our own visitors: those inside an empty
 * expression, keyed by the `JSXEmptyExpression`; those between attributes, keyed by the next
 * attribute, or by the `JSXOpeningElement` after its last attribute; and those on their own
 * line after the last statement of a frontmatter or script, keyed by its `Program`.
 */
export const danglingComments = new WeakMap<Node, Comment[]>();

/** Node types that contain JavaScript inside markup. */
const JAVASCRIPT_IN_MARKUP = new Set([
	'AstroFrontmatter',
	'AstroScript',
	'JSXExpressionContainer',
	'JSXSpreadAttribute',
	'JSXSpreadChild',
]);

/**
 * Attaches each of `root.comments` to a node, so that it stays with the node when the node is
 * moved or printed on its own. A comment belongs to the innermost node containing it, before the
 * next child, unless it is on the same line as the end of the previous child.
 */
export function attachComments(root: Node, source: string) {
	attachWithin(root, root.comments, source);
}

/** Attaches `comments`, which are sorted and all inside `parent`. */
function attachWithin(parent: Node, comments: Comment[], source: string) {
	const children = childNodes(parent);
	let index = 0;
	for (let i = 0; i < children.length; i++) {
		const child = children[i];
		// A `Program` spans only its statements, but owns all the comments in its frontmatter or script.
		const isProgram = child.type === 'Program';
		while (index < comments.length && !isProgram && comments[index].end <= child.start) {
			attach(comments[index++], parent, children[i - 1], child, source);
		}
		const inside: Comment[] = [];
		while (index < comments.length && (isProgram || comments[index].end <= child.end)) {
			inside.push(comments[index++]);
		}
		if (inside.length > 0) attachWithin(child, inside, source);
	}
	while (index < comments.length) {
		attach(comments[index++], parent, children.at(-1), undefined, source);
	}
}

function attach(
	comment: Comment,
	parent: Node,
	previous: Node | undefined,
	next: Node | undefined,
	source: string,
) {
	if (parent.type === 'JSXEmptyExpression') {
		add(danglingComments, parent, comment);
	} else if (parent.type === 'JSXOpeningElement') {
		add(danglingComments, next ?? parent, comment);
	} else if (/^(JSX|Astro)/.test(parent.type) && !JAVASCRIPT_IN_MARKUP.has(parent.type)) {
		// Anything else that is not JavaScript would print the comment as text.
	} else if (previous && !source.slice(previous.end, comment.start).includes('\n')) {
		add(trailingComments, previous, comment);
	} else if (next) {
		add(leadingComments, next, comment);
	} else if (parent.type === 'Program') {
		add(danglingComments, parent, comment);
	} else {
		add(trailingComments, previous ?? parent, comment);
	}
}

function childNodes(node: Node): Node[] {
	const children: Node[] = [];
	for (const [key, value] of Object.entries(node)) {
		if (key === 'comments') continue;
		for (const child of Array.isArray(value) ? value : [value]) {
			if (typeof child?.type === 'string' && typeof child.start === 'number') children.push(child);
		}
	}
	return children.sort((a, b) => a.start - b.start);
}

function add(map: WeakMap<Node, Comment[]>, node: Node, comment: Comment) {
	const comments = map.get(node);
	if (comments) comments.push(comment);
	else map.set(node, [comment]);
}
