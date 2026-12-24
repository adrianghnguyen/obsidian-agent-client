// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import {
	appendSelectedSnippet,
	computeSelectionPillPosition,
	deriveSelectionSourceLabel,
	extractSelectionSnippet,
	formatSelectedSnippetsXml,
	formatSnippetPreview,
	getSelectionEndRect,
	removeSelectedSnippet,
} from "../src/services/chat-selection-context";
import {
	hasComposerSendPayload,
	resolveComposerSubmit,
} from "../src/services/composer-send-queue";
import { preparePrompt } from "../src/services/message-sender";
import { ComposerContextRow } from "../src/ui/ComposerContextRow";
import { MessageList } from "../src/ui/MessageList";
import { InputArea } from "../src/ui/InputArea";
import { Menu as StubMenu } from "./stubs/obsidian";
import type AgentClientPlugin from "../src/plugin";
import type { IChatViewHost } from "../src/ui/view-host";
import type { ChatMessage, SelectedChatSnippet } from "../src/types/chat";
import type { IVaultAccess } from "../src/services/vault-service";
import type { IMentionService } from "../src/utils/mention-parser";
import type { UseSuggestionsReturn } from "../src/hooks/useSuggestions";

afterEach(() => {
	cleanup();
	window.getSelection()?.removeAllRanges();
	StubMenu.lastOpened = null;
});

function createMockViewHost(): IChatViewHost {
	return {
		registerDomEvent: vi.fn(
			(el: HTMLElement, event: string, cb: EventListener) => {
				el.addEventListener(event, cb);
			},
		),
	} as unknown as IChatViewHost;
}

function createMockPlugin(): AgentClientPlugin {
	const snapshot = {
		displaySettings: {
			showEmojis: false,
			fontSize: null,
		},
		sendMessageShortcut: "enter",
		obsidianSpellcheck: false,
	};
	return {
		app: {
			vault: {
				getMarkdownFiles: () => [],
				getConfig: () => false,
			},
			workspace: {
				openLinkText: vi.fn(),
			},
		},
		settings: snapshot,
		settingsService: {
			getSnapshot: () => snapshot,
			subscribe: () => () => {},
		},
	} as unknown as AgentClientPlugin;
}

function createMockSuggestions(): UseSuggestionsReturn {
	return {
		mentions: {
			activeNote: null,
			suggestions: [],
			isOpen: false,
			selectedIndex: 0,
			updateSuggestions: vi.fn(),
			selectSuggestion: vi.fn((t: string) => t),
			navigate: vi.fn(),
			close: vi.fn(),
			setActiveNoteOverride: vi.fn(),
			resetActiveNoteOverride: vi.fn(),
		} as unknown as UseSuggestionsReturn["mentions"],
		commands: {
			suggestions: [],
			isOpen: false,
			selectedIndex: 0,
			updateSuggestions: vi.fn(),
			selectSuggestion: vi.fn((t: string) => t),
			navigate: vi.fn(),
			close: vi.fn(),
		},
	};
}

function selectTextNode(node: Node, start = 0, end?: number): Selection {
	const range = document.createRange();
	const length = node.textContent?.length ?? 0;
	range.setStart(node, start);
	range.setEnd(node, end ?? length);
	range.getBoundingClientRect = () => ({
		left: 120,
		top: 100,
		right: 260,
		bottom: 120,
		width: 140,
		height: 20,
		x: 120,
		y: 100,
		toJSON: () => ({}),
	});
	const selection = window.getSelection()!;
	selection.removeAllRanges();
	selection.addRange(range);
	return selection;
}

function makeEl(
	tag: string,
	className?: string,
	text?: string,
	id?: string,
): HTMLElement {
	const el = document.createElement(tag);
	if (className) el.className = className;
	if (id) el.id = id;
	if (text !== undefined) el.textContent = text;
	return el;
}

describe("chat-selection-context service", () => {
	it("derives lightweight source labels for all message regions", () => {
		const root = makeEl("div");
		const assistant = makeEl(
			"div",
			"agent-client-message-renderer agent-client-message-assistant",
		);
		const planDoc = makeEl("div", "agent-client-plan-document");
		planDoc.appendChild(
			makeEl("span", "agent-client-plan-document-title", "Implementation Plan"),
		);
		planDoc.appendChild(
			makeEl("span", "agent-client-plan-document-path", "plan.md"),
		);
		const planDocBody = makeEl("div", "agent-client-plan-document-body");
		planDocBody.appendChild(
			makeEl("p", undefined, "Step 1: Add tests", "p-doc"),
		);
		planDoc.appendChild(planDocBody);

		const planBlock = makeEl("div", "agent-client-message-plan");
		planBlock.appendChild(
			makeEl("div", undefined, "Execute migration", "p-plan"),
		);

		const thought = makeEl("div", "agent-client-collapsible-thought");
		thought.appendChild(
			makeEl("div", undefined, "Considering edge cases", "p-thought"),
		);

		const toolCall = makeEl("div", "agent-client-message-tool-call");
		toolCall.appendChild(
			makeEl(
				"span",
				"agent-client-message-tool-call-title-text",
				"Read src/ui/ChatPanel.tsx",
			),
		);
		toolCall.appendChild(
			makeEl("div", undefined, "file contents here", "p-tool"),
		);

		assistant.appendChild(planDoc);
		assistant.appendChild(planBlock);
		assistant.appendChild(thought);
		assistant.appendChild(toolCall);
		assistant.appendChild(
			makeEl("div", undefined, "Here is the summary", "p-assistant"),
		);

		const user = makeEl(
			"div",
			"agent-client-message-renderer agent-client-message-user",
		);
		user.appendChild(
			makeEl("div", undefined, "Please check this", "p-user"),
		);

		root.appendChild(assistant);
		root.appendChild(user);

		expect(
			deriveSelectionSourceLabel(
				root.querySelector("#p-doc")!.firstChild,
				root,
			),
		).toBe("plan.md");
		expect(
			deriveSelectionSourceLabel(
				root.querySelector("#p-plan")!.firstChild,
				root,
			),
		).toBe("Plan");
		expect(
			deriveSelectionSourceLabel(
				root.querySelector("#p-thought")!.firstChild,
				root,
			),
		).toBe("Thinking");
		expect(
			deriveSelectionSourceLabel(
				root.querySelector("#p-tool")!.firstChild,
				root,
			),
		).toBe("Tool: Read src/ui/ChatPanel.tsx");
		expect(
			deriveSelectionSourceLabel(
				root.querySelector("#p-assistant")!.firstChild,
				root,
			),
		).toBe("Assistant reply");
		expect(
			deriveSelectionSourceLabel(
				root.querySelector("#p-user")!.firstChild,
				root,
			),
		).toBe("Your message");
	});

	it("ignores empty selections and selections inside composer inputs or buttons", () => {
		const wrapper = makeEl("div");
		const list = makeEl("div", "agent-client-chat-view-messages");
		const assistant = makeEl("div", "agent-client-message-assistant");
		assistant.appendChild(makeEl("p", undefined, "   ", "msg"));
		assistant.appendChild(makeEl("button", undefined, "Copy", "btn"));
		list.appendChild(assistant);

		const inputBox = makeEl("div", "agent-client-chat-input-container");
		inputBox.appendChild(makeEl("span", undefined, "composer text", "comp"));
		wrapper.appendChild(list);
		wrapper.appendChild(inputBox);
		document.body.appendChild(wrapper);

		try {
			const wsSel = selectTextNode(list.querySelector("#msg")!.firstChild!);
			expect(extractSelectionSnippet(wsSel, list)).toBeNull();

			const btnSel = selectTextNode(list.querySelector("#btn")!.firstChild!);
			expect(extractSelectionSnippet(btnSel, list)).toBeNull();

			const compSel = selectTextNode(
				inputBox.querySelector("#comp")!.firstChild!,
			);
			expect(extractSelectionSnippet(compSel, list)).toBeNull();
		} finally {
			wrapper.remove();
		}
	});

	it("stacks multiple snippets, deduplicates exact (sourceLabel, normalizedText), and removes by id", () => {
		let seq = 0;
		const nextId = () => `s-${++seq}`;

		let list: SelectedChatSnippet[] = [];
		list = appendSelectedSnippet(
			list,
			{ text: "First   line\nsecond", sourceLabel: "plan.md" },
			nextId,
		);
		// Exact duplicate after whitespace normalization -> skipped
		list = appendSelectedSnippet(
			list,
			{ text: "First line second", sourceLabel: "plan.md" },
			nextId,
		);
		expect(list).toHaveLength(1);

		// Same text from different source -> stacked
		list = appendSelectedSnippet(
			list,
			{ text: "First line second", sourceLabel: "Assistant reply" },
			nextId,
		);
		expect(list).toHaveLength(2);
		expect(list[0].id).toBe("s-1");
		expect(list[1].id).toBe("s-2");

		const afterRemove = removeSelectedSnippet(list, "s-1");
		expect(afterRemove).toHaveLength(1);
		expect(afterRemove[0].id).toBe("s-2");
	});

	it("resolves the end rect from getClientRects while skipping empty trailing rects", () => {
		const multiLineRange = {
			getClientRects: () =>
				[
					{ left: 20, top: 40, right: 260, bottom: 58, width: 240, height: 18 },
					{ left: 20, top: 60, right: 140, bottom: 78, width: 120, height: 18 },
					{ left: 140, top: 60, right: 140, bottom: 78, width: 0, height: 18 },
					{ left: 20, top: 78, right: 120, bottom: 78, width: 100, height: 0 },
				] as unknown as DOMRectList,
			getBoundingClientRect: () =>
				({ left: 20, top: 40, right: 260, bottom: 78, width: 240, height: 38 }) as DOMRect,
		} as unknown as Range;

		expect(getSelectionEndRect(multiLineRange)).toEqual({
			left: 20,
			top: 60,
			right: 140,
			bottom: 78,
			width: 120,
			height: 18,
		});

		const emptyClientRectsRange = {
			getClientRects: () => [] as unknown as DOMRectList,
			getBoundingClientRect: () =>
				({ left: 10, top: 20, right: 90, bottom: 38, width: 80, height: 18 }) as DOMRect,
		} as unknown as Range;

		expect(getSelectionEndRect(emptyClientRectsRange)).toEqual({
			left: 10,
			top: 20,
			right: 90,
			bottom: 38,
			width: 80,
			height: 18,
		});
	});

	it("anchors floating pill below and right-aligned to the selection end, clamping edges and flipping above near bottom", () => {
		const normal = computeSelectionPillPosition(
			{ left: 20, top: 150, right: 200, bottom: 170, width: 180 },
			{ left: 0, top: 0, width: 300, height: 400 },
			{ width: 120, height: 28 },
		);
		expect(normal.left).toBe(80); // 200 - 120
		expect(normal.top).toBe(176); // 170 + 6

		const clampLeft = computeSelectionPillPosition(
			{ left: 5, top: 10, right: 85, bottom: 28, width: 80 },
			{ left: 0, top: 0, width: 300, height: 400 },
			{ width: 120, height: 28 },
		);
		expect(clampLeft.left).toBe(8); // clamped from 85 - 120 = -35
		expect(clampLeft.top).toBe(34); // 28 + 6

		const clampRight = computeSelectionPillPosition(
			{ left: 220, top: 150, right: 320, bottom: 170, width: 100 },
			{ left: 0, top: 0, width: 300, height: 400 },
			{ width: 120, height: 28 },
		);
		expect(clampRight.left).toBe(172); // clamped to 300 - 120 - 8
		expect(clampRight.top).toBe(176); // 170 + 6

		const nearBottom = computeSelectionPillPosition(
			{ left: 40, top: 360, right: 200, bottom: 378, width: 160 },
			{ left: 0, top: 0, width: 300, height: 400 },
			{ width: 120, height: 28 },
		);
		expect(nearBottom.left).toBe(80); // 200 - 120
		expect(nearBottom.top).toBe(326); // flipped above: 360 - 28 - 6
	});

	it("formats snippet previews and XML blocks cleanly", () => {
		expect(
			formatSnippetPreview(
				"This is a very long selected snippet that should be truncated cleanly",
				30,
			),
		).toBe("This is a very long selected s...");

		const xml = formatSelectedSnippetsXml([
			{
				id: "1",
				text: "Use `vitest` for tests",
				sourceLabel: 'plan "v2".md',
			},
		]);
		expect(xml).toBe(
			'<selected_context source="plan &quot;v2&quot;.md">\nUse `vitest` for tests\n</selected_context>',
		);
	});
});

describe("ComposerContextRow selection chips", () => {
	it("renders each quoted snippet chip with preview, tooltip, and isolated removal", () => {
		const onRemoveSnippet = vi.fn();
		const snippets: SelectedChatSnippet[] = [
			{
				id: "q1",
				text: "First long selected text from the assistant reply that exceeds thirty characters",
				sourceLabel: "Assistant reply",
			},
			{
				id: "q2",
				text: "Step 2: Run build",
				sourceLabel: "plan.md",
			},
		];

		render(
			React.createElement(ComposerContextRow, {
				variant: "floating",
				activeNote: null,
				showActiveNoteChip: false,
				isAttached: false,
				floatingNoteContextMode: "first",
				onRemoveActiveNote: vi.fn(),
				onAttachActiveNote: vi.fn(),
				attachedFiles: [],
				onRemoveFile: vi.fn(),
				message: "",
				onRemoveMention: vi.fn(),
				selectedSnippets: snippets,
				onRemoveSnippet,
			}),
		);

		const removeButtons = screen.getAllByRole("button", {
			name: "Remove quoted selection",
		});
		expect(removeButtons).toHaveLength(2);
		expect(removeButtons[0].textContent).toContain(
			"First long selected text from...",
		);
		expect(removeButtons[0].getAttribute("title")).toBe(
			"[Assistant reply]\nFirst long selected text from the assistant reply that exceeds thirty characters",
		);
		expect(removeButtons[1].getAttribute("title")).toBe(
			"[plan.md]\nStep 2: Run build",
		);

		fireEvent.click(removeButtons[0]);
		expect(onRemoveSnippet).toHaveBeenCalledTimes(1);
		expect(onRemoveSnippet).toHaveBeenCalledWith("q1");
	});
});

describe("MessageList selection pill & context menu", () => {
	const sampleMessages: ChatMessage[] = [
		{
			id: "m1",
			role: "assistant",
			content: [{ type: "text", text: "Check the plan output carefully." }],
			timestamp: new Date(),
		},
	];

	function renderMessageList(onAddSelectionContext = vi.fn()) {
		const view = createMockViewHost();
		const plugin = createMockPlugin();
		const res = render(
			React.createElement(MessageList, {
				messages: sampleMessages,
				isSending: false,
				isSessionReady: true,
				isRestoringSession: false,
				agentLabel: "Claude",
				sessionState: "ready",
				bootStartedAtMs: Date.now(),
				plugin,
				view,
				traceVerbosity: "compact",
				toolCallFailureAnalysis: "off",
				showLinkedNotesOnAssistantMessages: false,
				hasActivePermission: false,
				onAddSelectionContext,
			}),
		);
		return { ...res, onAddSelectionContext };
	}

	it("shows floating pill on mouseup, prevents blur on mousedown, adds snippet on click, and dismisses on Escape/click-away/scroll", async () => {
		const { container, onAddSelectionContext } = renderMessageList();
		const scroller = container.querySelector(
			".agent-client-chat-view-messages",
		) as HTMLElement;
		const assistantBlock = document.createElement("div");
		assistantBlock.className = "agent-client-message-assistant";
		const p = document.createElement("p");
		p.textContent = "Highlighted assistant sentence";
		assistantBlock.appendChild(p);
		scroller.appendChild(assistantBlock);

		selectTextNode(p.firstChild!);
		fireEvent.mouseUp(scroller);

		const pill = await screen.findByRole("button", {
			name: "Add selection to response context",
		});
		expect(pill.textContent).toContain("Add to context");

		// mousedown must call preventDefault() so selection is not cleared before click
		const mdEvent = new MouseEvent("mousedown", {
			bubbles: true,
			cancelable: true,
		});
		pill.dispatchEvent(mdEvent);
		expect(mdEvent.defaultPrevented).toBe(true);

		fireEvent.click(pill);
		expect(onAddSelectionContext).toHaveBeenCalledWith({
			text: "Highlighted assistant sentence",
			sourceLabel: "Assistant reply",
		});
		expect(
			screen.queryByRole("button", {
				name: "Add selection to response context",
			}),
		).toBeNull();

		// Re-open and dismiss on Escape
		selectTextNode(p.firstChild!);
		fireEvent.mouseUp(scroller);
		await screen.findByRole("button", {
			name: "Add selection to response context",
		});
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => {
			expect(
				screen.queryByRole("button", {
					name: "Add selection to response context",
				}),
			).toBeNull();
		});

		// Re-open and dismiss on scroll
		selectTextNode(p.firstChild!);
		fireEvent.mouseUp(scroller);
		await screen.findByRole("button", {
			name: "Add selection to response context",
		});
		fireEvent.scroll(scroller);
		await waitFor(() => {
			expect(
				screen.queryByRole("button", {
					name: "Add selection to response context",
				}),
			).toBeNull();
		});
	});

	it("opens Obsidian Menu on right-click when text is selected", () => {
		const { container, onAddSelectionContext } = renderMessageList();
		const scroller = container.querySelector(
			".agent-client-chat-view-messages",
		) as HTMLElement;
		const assistantBlock = document.createElement("div");
		assistantBlock.className = "agent-client-message-assistant";
		const p = document.createElement("p");
		p.textContent = "Context menu quote";
		assistantBlock.appendChild(p);
		scroller.appendChild(assistantBlock);

		selectTextNode(p.firstChild!);
		fireEvent.contextMenu(scroller);

		expect(StubMenu.lastOpened).not.toBeNull();
		expect(StubMenu.lastOpened!.items).toHaveLength(1);
		expect(StubMenu.lastOpened!.items[0].title).toBe(
			"Add selection to response context",
		);
		expect(StubMenu.lastOpened!.items[0].icon).toBe("quote-glyph");

		StubMenu.lastOpened!.items[0].triggerClick();
		expect(onAddSelectionContext).toHaveBeenCalledWith({
			text: "Context menu quote",
			sourceLabel: "Assistant reply",
		});
	});
});

describe("message-sender & composer send clearing", () => {
	const emptyVault: IVaultAccess = {
		readNote: vi.fn().mockResolvedValue(""),
		searchNotes: vi.fn().mockResolvedValue([]),
		getActiveNote: vi.fn().mockResolvedValue(null),
		listNotes: vi.fn().mockResolvedValue([]),
	};
	const emptyMentions: IMentionService = {
		searchNotes: vi.fn().mockResolvedValue([]),
		getAllFiles: vi.fn().mockReturnValue([]),
	};

	it("prepends <selected_context> blocks to agentContent while keeping displayContent clean", async () => {
		const snippets: SelectedChatSnippet[] = [
			{ id: "1", text: "Phase 2: Add tests", sourceLabel: "plan.md" },
			{ id: "2", text: "Check edge cases", sourceLabel: "Assistant reply" },
		];

		const textMode = await preparePrompt(
			{
				message: "Explain these two parts",
				vaultBasePath: "/vault",
				supportsEmbeddedContext: false,
				selectedSnippets: snippets,
			},
			emptyVault,
			emptyMentions,
		);

		expect(textMode.displayContent).toEqual([
			{ type: "text", text: "Explain these two parts" },
		]);
		expect(textMode.agentContent).toEqual([
			{
				type: "text",
				text: '<selected_context source="plan.md">\nPhase 2: Add tests\n</selected_context>\n<selected_context source="Assistant reply">\nCheck edge cases\n</selected_context>\n\nExplain these two parts',
			},
		]);

		const embeddedMode = await preparePrompt(
			{
				message: "Explain these two parts",
				vaultBasePath: "/vault",
				supportsEmbeddedContext: true,
				selectedSnippets: snippets,
			},
			emptyVault,
			emptyMentions,
		);
		expect(embeddedMode.displayContent).toEqual([
			{ type: "text", text: "Explain these two parts" },
		]);
		expect(embeddedMode.agentContent[0]).toEqual({
			type: "text",
			text: '<selected_context source="plan.md">\nPhase 2: Add tests\n</selected_context>\n<selected_context source="Assistant reply">\nCheck edge cases\n</selected_context>\n\n',
		});
		expect(embeddedMode.agentContent[1]).toEqual({
			type: "text",
			text: "Explain these two parts",
		});
	});

	it("treats selectedSnippets as a valid send payload and clears them on send in InputArea", async () => {
		const snippets: SelectedChatSnippet[] = [
			{ id: "q1", text: "Quoted line", sourceLabel: "Assistant reply" },
		];
		expect(hasComposerSendPayload("", [], snippets)).toBe(true);

		const submit = resolveComposerSubmit(
			[],
			"",
			[],
			{
				isSessionReady: true,
				isSending: false,
				isRestoringSession: false,
				sessionState: "ready",
				hasActivePermission: false,
			},
			snippets,
		);
		expect(submit.kind).toBe("send");
		if (submit.kind === "send") {
			expect(submit.item.selectedSnippets).toEqual(snippets);
		}

		const onSendMessage = vi.fn().mockResolvedValue(undefined);
		const onClearSelectedSnippets = vi.fn();

		render(
			React.createElement(InputArea, {
				viewId: "v1",
				isSending: false,
				isSessionReady: true,
				isRestoringSession: false,
				hasActivePermission: false,
				agentLabel: "Claude",
				availableCommands: [],
				attachActiveNote: false,
				onRemoveActiveNote: vi.fn(),
				onAttachActiveNote: vi.fn(),
				restoredMessage: null,
				suggestions: createMockSuggestions(),
				plugin: createMockPlugin(),
				view: createMockViewHost(),
				onSendMessage,
				onStopGeneration: vi.fn().mockResolvedValue(undefined),
				onRestoredMessageConsumed: vi.fn(),
				queuedSends: [],
				onCancelQueuedSend: vi.fn(),
				traceVerbosity: "compact",
				onTraceVerbosityChange: vi.fn(),
				agentId: "claude",
				inputValue: "",
				onInputChange: vi.fn(),
				attachedFiles: [],
				onAttachedFilesChange: vi.fn(),
				errorInfo: null,
				onClearError: vi.fn(),
				agentUpdateNotification: null,
				onClearAgentUpdate: vi.fn(),
				messages: [],
				selectedSnippets: snippets,
				onRemoveSnippet: vi.fn(),
				onClearSelectedSnippets,
			}),
		);

		const sendBtn = screen.getByRole("button", { name: "Send message" });
		expect((sendBtn as HTMLButtonElement).disabled).toBe(false);
		fireEvent.click(sendBtn);

		await waitFor(() => {
			expect(onSendMessage).toHaveBeenCalledWith("", undefined, snippets);
			expect(onClearSelectedSnippets).toHaveBeenCalledTimes(1);
		});
	});
});
