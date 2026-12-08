/**
 * A tiny DOM, just enough for `react-dom/client` to mount and update simple host trees in the
 * node test environment (the repo has no jsdom/happy-dom). It supports element/text nodes,
 * attributes, inline styles and no-op event listeners; no layout, no events, no selection.
 * Use it to count renders and read attributes, not to test interactions.
 */

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;
const DOCUMENT_NODE = 9;
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

function detachChild(parent: FakeNode, child: FakeNode): void {
	const index = parent.childNodes.indexOf(child);
	if (index >= 0) parent.childNodes.splice(index, 1);
	child.parentNode = null;
}

class FakeNode {
	childNodes: FakeNode[] = [];
	parentNode: FakeNode | null = null;
	nodeValue: string | null = null;

	constructor(
		readonly nodeType: number,
		readonly nodeName: string,
		readonly ownerDocument: FakeDocument | null,
	) {}

	get firstChild() {
		return this.childNodes[0] ?? null;
	}

	get lastChild(): FakeNode | null {
		return this.childNodes.at(-1) ?? null;
	}

	get nextSibling(): FakeNode | null {
		const siblings = this.parentNode?.childNodes;
		if (!siblings) return null;
		return siblings[siblings.indexOf(this) + 1] ?? null;
	}

	get parentElement(): FakeNode | null {
		return this.parentNode?.nodeType === ELEMENT_NODE ? this.parentNode : null;
	}

	get textContent(): string {
		if (this.nodeType === TEXT_NODE || this.nodeType === COMMENT_NODE) {
			return this.nodeValue ?? "";
		}
		return this.childNodes.map((child) => child.textContent).join("");
	}

	set textContent(value: string) {
		for (const child of this.childNodes) child.parentNode = null;
		this.childNodes = [];
		if (value && this.ownerDocument) this.appendChild(this.ownerDocument.createTextNode(value));
	}

	appendChild<T extends FakeNode>(child: T): T {
		return this.insertBefore(child, null);
	}

	insertBefore<T extends FakeNode>(child: T, before: FakeNode | null): T {
		child.remove();
		const index = before ? this.childNodes.indexOf(before) : -1;
		if (index < 0) this.childNodes.push(child);
		else this.childNodes.splice(index, 0, child);
		child.parentNode = this;
		return child;
	}

	remove(): void {
		if (this.parentNode) detachChild(this.parentNode, this);
	}

	removeChild<T extends FakeNode>(child: T): T {
		detachChild(this, child);
		return child;
	}

	contains(node: FakeNode | null): boolean {
		for (let current = node; current; current = current.parentNode) {
			if (current === this) return true;
		}
		return false;
	}

	addEventListener() {
		// Events are never dispatched in this DOM.
	}

	removeEventListener() {
		// Events are never dispatched in this DOM.
	}
}

class FakeStyle {
	[property: string]: unknown;

	setProperty(name: string, value: string) {
		this[name] = value;
	}

	removeProperty(name: string) {
		delete this[name];
	}
}

export class FakeElement extends FakeNode {
	readonly attributes = new Map<string, string>();
	readonly style = new FakeStyle();
	readonly namespaceURI = HTML_NAMESPACE;
	className = "";

	constructor(
		readonly tagName: string,
		ownerDocument: FakeDocument | null,
	) {
		super(ELEMENT_NODE, tagName.toUpperCase(), ownerDocument);
	}

	get localName() {
		return this.tagName.toLowerCase();
	}

	setAttribute(name: string, value: unknown) {
		this.attributes.set(name, String(value));
	}

	getAttribute(name: string) {
		return this.attributes.get(name) ?? null;
	}

	hasAttribute(name: string) {
		return this.attributes.has(name);
	}

	removeAttribute(name: string) {
		this.attributes.delete(name);
	}

	/** All descendant elements with `name` set to `value` (or present when `value` is omitted). */
	findAllByAttribute(name: string, value?: string): FakeElement[] {
		const found: FakeElement[] = [];
		const visit = (node: FakeNode) => {
			if (
				node instanceof FakeElement &&
				node.hasAttribute(name) &&
				(value === undefined || node.getAttribute(name) === value)
			) {
				found.push(node);
			}
			for (const child of node.childNodes) visit(child);
		};
		for (const child of this.childNodes) visit(child);
		return found;
	}
}

class FakeDocument extends FakeNode {
	readonly documentElement: FakeElement;
	readonly body: FakeElement;
	activeElement: FakeElement | null = null;
	defaultView: unknown = null;

	constructor() {
		super(DOCUMENT_NODE, "#document", null);
		this.documentElement = new FakeElement("html", this);
		this.body = new FakeElement("body", this);
		this.appendChild(this.documentElement);
		this.documentElement.appendChild(this.body);
		this.activeElement = this.body;
	}

	createElement(tagName: string) {
		return new FakeElement(tagName, this);
	}

	createElementNS(_namespace: string, tagName: string) {
		return new FakeElement(tagName, this);
	}

	createTextNode(text: string) {
		const node = new FakeNode(TEXT_NODE, "#text", this);
		node.nodeValue = text;
		return node;
	}

	createComment(text: string) {
		const node = new FakeNode(COMMENT_NODE, "#comment", this);
		node.nodeValue = text;
		return node;
	}
}

class FakeIFrameElement extends FakeElement {}

const noop = () => undefined;

/**
 * Installs `window`/`document` globals (removed again by the returned cleanup) and enables
 * React's act environment. Returns a fresh container element attached to the body.
 */
export function installMinimalDom(): { container: FakeElement; cleanup: () => void } {
	const globals = globalThis as Record<string, unknown>;
	const previous = {
		window: globals.window,
		document: globals.document,
		act: globals.IS_REACT_ACT_ENVIRONMENT,
	};
	const document = new FakeDocument();
	const window = {
		document,
		HTMLIFrameElement: FakeIFrameElement,
		addEventListener: noop,
		removeEventListener: noop,
		event: undefined,
	};
	document.defaultView = window;
	globals.window = window;
	globals.document = document;
	globals.IS_REACT_ACT_ENVIRONMENT = true;
	const container = document.createElement("div");
	document.body.appendChild(container);
	return {
		container,
		cleanup: () => {
			globals.window = previous.window;
			globals.document = previous.document;
			globals.IS_REACT_ACT_ENVIRONMENT = previous.act;
		},
	};
}
