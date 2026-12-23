import { describe, it, expect } from "vitest";
import {
	formatPromptInjectionInstructions,
	preparePrompt,
} from "../src/services/message-sender";
import type { IVaultAccess } from "../src/services/vault-service";
import type { IMentionService } from "../src/utils/mention-parser";

const vaultAccess = {
	readNote: async () => "line 1\nline 2\n",
} as unknown as IVaultAccess;

const mentionService = {
	searchNotes: () => [],
	getAllFiles: () => [],
	findFileByNoteTitle: () => undefined,
} as unknown as IMentionService;

describe("preparePrompt embedded context block separators", () => {
	it("separates injected text blocks with blank lines while leaving user text untouched", async () => {
		const result = await preparePrompt(
			{
				message: "Hello world",
				vaultBasePath: "C:\\vault",
				supportsEmbeddedContext: true,
				isFirstMessage: true,
				promptInjection: {
					wikiLinks: true,
					tables: true,
					latex: true,
				},
				activeNote: {
					path: "Notes/Test.md",
					name: "Test",
					modified: 1700000000000,
				},
			},
			vaultAccess,
			mentionService,
		);

		const textBlocks = result.agentContent.filter(
			(b): b is { type: "text"; text: string } => b.type === "text",
		);
		expect(textBlocks.length).toBeGreaterThanOrEqual(4);

		// Every injected block before the final user message ends with "\n\n"
		for (const block of textBlocks.slice(0, -1)) {
			expect(block.text.endsWith("\n\n")).toBe(true);
		}

		// User message block is preserved cleanly
		expect(textBlocks[textBlocks.length - 1].text).toBe(
			"@[[Test]]\nHello world",
		);
	});

	it("keeps slash commands starting at char 0 in their own text block", async () => {
		const result = await preparePrompt(
			{
				message: "/compact",
				vaultBasePath: "C:\\vault",
				supportsEmbeddedContext: true,
				isFirstMessage: true,
				promptInjection: {
					wikiLinks: true,
				},
			},
			vaultAccess,
			mentionService,
		);

		const textBlocks = result.agentContent.filter(
			(b): b is { type: "text"; text: string } => b.type === "text",
		);
		expect(textBlocks).toHaveLength(2);
		expect(textBlocks[0].text.endsWith("\n\n")).toBe(true);
		expect(textBlocks[1].text).toBe("/compact");
	});
});

describe("formatPromptInjectionInstructions", () => {
	it("returns enabled instructions in canonical order and ignores disabled flags", () => {
		expect(formatPromptInjectionInstructions(undefined)).toEqual([]);
		expect(
			formatPromptInjectionInstructions({
				wikiLinks: false,
				tables: false,
				latex: false,
				interactiveQuestions: false,
			}),
		).toEqual([]);
		const all = formatPromptInjectionInstructions({
			wikiLinks: true,
			tables: true,
			latex: true,
			interactiveQuestions: true,
		});
		expect(all).toHaveLength(4);
		expect(all[0]).toContain("[[Note Name]]");
		expect(all[1]).toContain("Markdown tables");
		expect(all[2]).toContain("Obsidian Flavored Markdown");
		expect(all[3]).toContain("ask_question");
	});
});
