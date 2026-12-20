import { TFile } from "obsidian";
import { getLogger } from "./logger";
import { basenameMatchesMentionTitle } from "./simple-search";

// Interface for mention service to avoid circular dependency
export interface IMentionService {
	getAllFiles(): TFile[];
}

// Mention detection utilities
export interface MentionContext {
	start: number; // Start index of the @ symbol
	end: number; // Current cursor position
	query: string; // Text after @ symbol
}

// Detect @-mention or standalone [[-mention at current cursor position
export function detectMention(
	text: string,
	cursorPosition: number,
): MentionContext | null {
	const logger = getLogger();

	if (cursorPosition < 0 || cursorPosition > text.length) {
		logger.log("[detectMention] Invalid cursor position:", cursorPosition);
		return null;
	}

	// Get text up to cursor position
	const textUpToCursor = text.slice(0, cursorPosition);

	// Find the last @ symbol and the last standalone [[ trigger
	const atIndex = textUpToCursor.lastIndexOf("@");
	const bracketIndex = textUpToCursor.lastIndexOf("[[");

	if (atIndex === -1 && bracketIndex === -1) {
		return null;
	}

	// Standalone [[ wins when it appears after @ (and is not part of @[[)
	const isStandaloneBracket =
		bracketIndex !== -1 &&
		bracketIndex > atIndex &&
		!(atIndex !== -1 && bracketIndex === atIndex + 1);

	const triggerIndex = isStandaloneBracket ? bracketIndex : atIndex;
	const prefixLength = isStandaloneBracket ? 2 : 1;
	const afterTrigger = textUpToCursor.slice(triggerIndex + prefixLength);

	let query = "";
	let endPos = cursorPosition;

	// If in [[...]] or @[[...]] format, allow spaces inside brackets until ]]
	if (isStandaloneBracket || afterTrigger.startsWith("[[")) {
		const contentOffset = isStandaloneBracket ? 0 : 2;
		const closingBrackets = afterTrigger.indexOf("]]");
		if (closingBrackets === -1) {
			// Still typing inside brackets
			query = afterTrigger.slice(contentOffset);
			endPos = cursorPosition;
		} else {
			// Found closing brackets - check if cursor is after them
			const closingBracketsPos =
				triggerIndex + prefixLength + closingBrackets + 1; // +1 for second ]
			if (cursorPosition > closingBracketsPos) {
				// Cursor is after ]], no longer a mention
				return null;
			}
			// Complete bracket format
			query = afterTrigger.slice(contentOffset, closingBrackets);
			endPos = closingBracketsPos + 1; // Include closing ]]
		}
	} else {
		// Plain @query format - allow spaces/tabs for multi-word note names,
		// stopping only at a newline so an earlier line's @ doesn't hijack the next line
		if (afterTrigger.includes("\n")) {
			return null;
		}
		query = afterTrigger;
		endPos = cursorPosition;
	}

	const mentionContext = {
		start: triggerIndex,
		end: endPos,
		query: query,
	};
	logger.log("[detectMention] Mention context:", mentionContext);
	return mentionContext;
}

// Replace mention in text with the selected note
export function replaceMention(
	text: string,
	mentionContext: MentionContext,
	noteTitle: string,
): { newText: string; newCursorPos: number } {
	const before = text.slice(0, mentionContext.start);
	const after = text.slice(mentionContext.end);

	// Always use @[[filename]] format
	const replacement = ` @[[${noteTitle}]] `;

	const newText = before + replacement + after;
	const newCursorPos = mentionContext.start + replacement.length;

	return { newText, newCursorPos };
}

// Extract the note titles referenced by @[[note]] mentions, in first-seen
// order and de-duplicated. Pure: does not resolve files (no vault access), so
// it is safe to call on every composer keystroke to build the context chips.
export function extractMentionTitles(text: string): string[] {
	const mentionRegex = /@\[\[([^\]]+)\]\]/g;
	const titles: string[] = [];
	const seen = new Set<string>();
	for (const match of text.matchAll(mentionRegex)) {
		const noteTitle = match[1];
		if (seen.has(noteTitle)) continue;
		seen.add(noteTitle);
		titles.push(noteTitle);
	}
	return titles;
}

// Remove every @[[note]] reference (optionally carrying a `:from-to` range)
// from the message text, tidying the whitespace the removal leaves behind.
// Used by the context chip's × so it matches the attach-file chip affordance.
export function removeMentionFromText(
	text: string,
	noteTitle: string,
): string {
	const escaped = noteTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const mentionRegex = new RegExp(
		`@\\[\\[${escaped}\\]\\](?::\\d+-\\d+)?[ \\t]?`,
		"g",
	);
	return text
		.replace(mentionRegex, "")
		.replace(/[ \t]{2,}/g, " ")
		.replace(/[ \t]+$/gm, "");
}

// Extract all @mentions from text
export function extractMentionedNotes(
	text: string,
	noteMentionService: IMentionService,
): Array<{ noteTitle: string; file: TFile | undefined }> {
	const mentionRegex = /@\[\[([^\]]+)\]\]/g;
	const matches = Array.from(text.matchAll(mentionRegex));
	const result: Array<{ noteTitle: string; file: TFile | undefined }> = [];
	const seen = new Set<string>(); // Avoid duplicates

	for (const match of matches) {
		const noteTitle = match[1];
		if (seen.has(noteTitle)) {
			continue;
		}
		seen.add(noteTitle);

		const files = noteMentionService.getAllFiles();
		const file =
			files.find((f: TFile) => f.basename === noteTitle) ??
			files.find((f: TFile) =>
				basenameMatchesMentionTitle(f.basename, noteTitle),
			);

		result.push({ noteTitle, file });
	}

	return result;
}
