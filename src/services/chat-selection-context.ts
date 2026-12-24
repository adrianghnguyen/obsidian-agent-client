/**
 * Pure helpers for capturing, attributing, stacking, and formatting
 * selected text snippets from the chat MessageList into response context.
 *
 * Zero React imports (per src/services architecture rule).
 */

import type { SelectedChatSnippet } from "../types/chat";

export type { SelectedChatSnippet };

const DEFAULT_PREVIEW_MAX_LENGTH = 30;
const DEFAULT_TOOL_LABEL_MAX_LENGTH = 40;
const PILL_MARGIN_PX = 8;
const PILL_GAP_PX = 6;
const DEFAULT_PILL_WIDTH_PX = 124;
const DEFAULT_PILL_HEIGHT_PX = 28;

const IGNORED_SELECTION_ANCESTOR_SELECTOR =
	'input, textarea, button, [contenteditable="true"], .agent-client-chat-input-container, .agent-client-selection-pill';

let snippetSeq = 0;

function nextSnippetId(): string {
	snippetSeq += 1;
	return `chat-snippet-${snippetSeq}`;
}

/**
 * Collapse internal whitespace and trim for deduplication and chip previews.
 */
export function normalizeSelectionText(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/**
 * Format a concise single-line preview of a selected snippet for composer chips.
 */
export function formatSnippetPreview(
	text: string,
	maxLength = DEFAULT_PREVIEW_MAX_LENGTH,
): string {
	const normalized = normalizeSelectionText(text);
	if (normalized.length <= maxLength) {
		return normalized;
	}
	if (maxLength <= 3) {
		return normalized.slice(0, maxLength);
	}
	return `${normalized.slice(0, maxLength).trimEnd()}...`;
}

function clipText(text: string, maxLength: number): string {
	const normalized = normalizeSelectionText(text);
	if (normalized.length <= maxLength) {
		return normalized;
	}
	return `${normalized.slice(0, maxLength - 3).trimEnd()}...`;
}

function resolveStartElement(node: Node | null): Element | null {
	if (!node) return null;
	// Node.ELEMENT_NODE === 1
	if (node.nodeType === 1) {
		return node as Element;
	}
	return node.parentElement;
}

/**
 * Inspect DOM ancestors of a selection inside MessageList to derive a
 * lightweight, human-readable source label.
 */
export function deriveSelectionSourceLabel(
	node: Node | null,
	rootEl?: Element | null,
): string {
	let current = resolveStartElement(node);
	while (current) {
		if (current.classList.contains("agent-client-plan-document")) {
			const pathText = current
				.querySelector(".agent-client-plan-document-path")
				?.textContent?.trim();
			if (pathText) {
				return pathText;
			}
			const titleText = current
				.querySelector(".agent-client-plan-document-title")
				?.textContent?.trim();
			if (titleText) {
				return titleText;
			}
			return "Plan";
		}

		if (current.classList.contains("agent-client-message-plan")) {
			return "Plan";
		}

		if (current.classList.contains("agent-client-collapsible-thought")) {
			return "Thinking";
		}

		if (current.classList.contains("agent-client-message-tool-call")) {
			const toolTitle = current
				.querySelector(".agent-client-message-tool-call-title-text")
				?.textContent?.trim();
			if (toolTitle) {
				return `Tool: ${clipText(toolTitle, DEFAULT_TOOL_LABEL_MAX_LENGTH)}`;
			}
			return "Tool";
		}

		if (current.classList.contains("agent-client-message-user")) {
			return "Your message";
		}

		if (current.classList.contains("agent-client-message-assistant")) {
			return "Assistant reply";
		}

		if (rootEl && current === rootEl) {
			break;
		}
		current = current.parentElement;
	}

	return "Chat message";
}

function isInsideIgnoredElement(node: Node | null): boolean {
	const el = resolveStartElement(node);
	if (!el) return false;
	return Boolean(el.closest(IGNORED_SELECTION_ANCESTOR_SELECTOR));
}

/**
 * Return true when `selection` is non-empty, inside `messageListEl`, and not
 * inside interactive controls (buttons, inputs, composer, or the pill itself).
 */
export function isSelectionInsideMessageList(
	selection: Selection | null,
	messageListEl: HTMLElement | null,
): boolean {
	if (!selection || !messageListEl) return false;
	if (selection.rangeCount === 0 || selection.isCollapsed) return false;
	if (selection.toString().trim().length === 0) return false;

	const range = selection.getRangeAt(0);
	const common = range.commonAncestorContainer;
	const anchor = selection.anchorNode;
	const focus = selection.focusNode;

	const inContainer =
		messageListEl.contains(common) ||
		(anchor !== null &&
			focus !== null &&
			messageListEl.contains(anchor) &&
			messageListEl.contains(focus));

	if (!inContainer) return false;

	if (
		isInsideIgnoredElement(common) ||
		isInsideIgnoredElement(anchor) ||
		isInsideIgnoredElement(focus)
	) {
		return false;
	}

	return true;
}

/**
 * Extract `{ text, sourceLabel }` from the current browser selection if it
 * originates inside `messageListEl`. Returns null for empty or invalid selections.
 */
export function extractSelectionSnippet(
	selection: Selection | null,
	messageListEl: HTMLElement | null,
): Omit<SelectedChatSnippet, "id"> | null {
	if (!isSelectionInsideMessageList(selection, messageListEl)) {
		return null;
	}
	const text = selection!.toString().trim();
	if (!text) return null;

	const range = selection!.getRangeAt(0);
	const sourceLabel = deriveSelectionSourceLabel(
		range.commonAncestorContainer,
		messageListEl,
	);
	return { text, sourceLabel };
}

/**
 * Append a captured snippet to the queued list, skipping exact duplicates
 * matching `(sourceLabel, normalizedText)`.
 */
export function appendSelectedSnippet(
	snippets: readonly SelectedChatSnippet[],
	candidate: Omit<SelectedChatSnippet, "id">,
	createId: () => string = nextSnippetId,
): SelectedChatSnippet[] {
	const trimmedText = candidate.text.trim();
	if (!trimmedText) {
		return [...snippets];
	}
	const normalizedCandidate = normalizeSelectionText(trimmedText);
	const isDuplicate = snippets.some(
		(existing) =>
			existing.sourceLabel === candidate.sourceLabel &&
			normalizeSelectionText(existing.text) === normalizedCandidate,
	);
	if (isDuplicate) {
		return [...snippets];
	}
	return [
		...snippets,
		{
			id: createId(),
			text: trimmedText,
			sourceLabel: candidate.sourceLabel,
		},
	];
}

/**
 * Remove a single queued snippet by ID.
 */
export function removeSelectedSnippet(
	snippets: readonly SelectedChatSnippet[],
	id: string,
): SelectedChatSnippet[] {
	return snippets.filter((snippet) => snippet.id !== id);
}

export interface SelectionRect {
	left: number;
	top: number;
	right: number;
	bottom: number;
	width: number;
	height?: number;
}

/**
 * Resolve the rect at the end of a selection range (the last non-empty
 * client rect), falling back to `getBoundingClientRect()` when unavailable.
 */
export function getSelectionEndRect(range: Range): SelectionRect {
	if (typeof range.getClientRects === "function") {
		const nonEmpty = Array.from(range.getClientRects()).filter(
			(rect) => rect.width > 0 && rect.height > 0,
		);
		if (nonEmpty.length > 0) {
			const last = nonEmpty[nonEmpty.length - 1];
			return {
				left: last.left,
				top: last.top,
				right: last.right,
				bottom: last.bottom,
				width: last.width,
				height: last.height,
			};
		}
	}
	const fallback = range.getBoundingClientRect();
	return {
		left: fallback.left,
		top: fallback.top,
		right: fallback.right,
		bottom: fallback.bottom,
		width: fallback.width,
		height: fallback.height,
	};
}

/**
 * Compute clamped `{ left, top }` coordinates (relative to `containerRect`)
 * for the floating "Add to context" pill anchored at the end of `endRect`.
 */
export function computeSelectionPillPosition(
	endRect: SelectionRect,
	containerRect: {
		left: number;
		top: number;
		width: number;
		height: number;
	},
	pillSize: { width: number; height: number } = {
		width: DEFAULT_PILL_WIDTH_PX,
		height: DEFAULT_PILL_HEIGHT_PX,
	},
): { left: number; top: number } {
	const width = pillSize.width > 0 ? pillSize.width : DEFAULT_PILL_WIDTH_PX;
	const height =
		pillSize.height > 0 ? pillSize.height : DEFAULT_PILL_HEIGHT_PX;

	const rawLeft = endRect.right - containerRect.left - width;
	const maxLeft = Math.max(
		PILL_MARGIN_PX,
		containerRect.width - width - PILL_MARGIN_PX,
	);
	const left = Math.round(
		Math.max(PILL_MARGIN_PX, Math.min(rawLeft, maxLeft)),
	);

	const belowTop = endRect.bottom - containerRect.top + PILL_GAP_PX;
	const aboveTop = endRect.top - containerRect.top - height - PILL_GAP_PX;
	const fitsBelow =
		belowTop + height <= containerRect.height - PILL_MARGIN_PX;
	const rawTop = fitsBelow || aboveTop < PILL_MARGIN_PX ? belowTop : aboveTop;
	const maxTop = Math.max(
		PILL_MARGIN_PX,
		containerRect.height - height - PILL_MARGIN_PX,
	);
	const top = Math.round(Math.max(PILL_MARGIN_PX, Math.min(rawTop, maxTop)));

	return { left, top };
}

function escapeXmlAttr(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

/**
 * Format queued chat selection snippets as concise `<selected_context>` XML
 * blocks to prepend to the agent-bound prompt.
 */
export function formatSelectedSnippetsXml(
	snippets: readonly SelectedChatSnippet[],
): string {
	if (snippets.length === 0) return "";
	return snippets
		.map(
			(snippet) =>
				`<selected_context source="${escapeXmlAttr(snippet.sourceLabel)}">\n${snippet.text}\n</selected_context>`,
		)
		.join("\n");
}
