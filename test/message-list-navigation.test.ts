// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

const scrollToIndex = vi.fn();
const getOffsetForIndex = vi.fn();

vi.mock("../src/ui/MessageBubble", () => ({
	MessageBubble: ({ message }: { message: ChatMessage }) =>
		React.createElement(
			"div",
			{ "data-msg": message.id },
			message.content[0]?.type === "text"
				? (message.content[0] as { text: string }).text
				: "",
		),
}));

vi.mock("../src/ui/TurnTraceRenderer", () => ({
	TurnTraceRenderer: () => null,
}));

vi.mock("@tanstack/react-virtual", () => ({
	useVirtualizer: (opts: { count: number }) => ({
		getVirtualItems: () =>
			Array.from({ length: opts.count }, (_, i) => ({
				key: i,
				index: i,
				start: i * 120,
				end: i * 120 + 120,
				size: 120,
			})),
		getTotalSize: () => opts.count * 120,
		measurementsCache: Array.from({ length: opts.count }, (_, i) => ({
			key: i,
			index: i,
			start: i * 120,
			end: i * 120 + 120,
			size: 120,
			lane: 0,
		})),
		getOffsetForIndex: (index: number) => {
			getOffsetForIndex(index);
			if (index < 0 || index >= opts.count) return undefined;
			return [index * 120, "start"] as const;
		},
		measureElement: () => {},
		scrollToIndex,
		shouldAdjustScrollPositionOnItemSizeChange: undefined,
	}),
}));

import { MessageList } from "../src/ui/MessageList";
import type { ChatMessage } from "../src/types/chat";

function userMessage(id: string, text: string): ChatMessage {
	return {
		id,
		role: "user",
		content: [{ type: "text", text }],
		timestamp: new Date(),
	};
}

function assistantMessage(id: string, text: string): ChatMessage {
	return {
		id,
		role: "assistant",
		content: [{ type: "text", text }],
		timestamp: new Date(),
	};
}

const view = {
	app: {},
	registerDomEvent: (
		target: EventTarget,
		type: string,
		cb: EventListenerOrEventListenerObject,
	) => {
		target.addEventListener(type, cb);
	},
};

function renderMessages(
	messages: ChatMessage[],
	opts: {
		isSending?: boolean;
		streamResponsesDownwards?: boolean;
		onToggleStreamResponsesDownwards?: () => void;
	} = {},
) {
	return render(
		React.createElement(MessageList, {
			messages,
			isSending: opts.isSending ?? false,
			isSessionReady: true,
			isRestoringSession: false,
			agentLabel: "Agent",
			sessionState: "ready",
			bootStartedAtMs: 0,
			plugin: {},
			view,
			traceVerbosity: "full",
			toolCallFailureAnalysis: "lenient",
			showLinkedNotesOnAssistantMessages: true,
			streamResponsesDownwards: opts.streamResponsesDownwards ?? false,
			onToggleStreamResponsesDownwards:
				opts.onToggleStreamResponsesDownwards,
			hasActivePermission: false,
		} as never),
	);
}

beforeEach(() => {
	scrollToIndex.mockClear();
	getOffsetForIndex.mockClear();
	vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
		cb(0);
		return 1;
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	cleanup();
});

describe("MessageList stream downwards & turn navigation", () => {
	it("renders the stream-downwards toggle button and invokes the toggle handler", () => {
		const onToggle = vi.fn();
		renderMessages([userMessage("u1", "hi")], {
			streamResponsesDownwards: true,
			onToggleStreamResponsesDownwards: onToggle,
		});

		const btn = document.querySelector(
			".agent-client-stream-mode-toggle",
		) as HTMLButtonElement;
		expect(btn).not.toBeNull();
		expect(btn.getAttribute("aria-pressed")).toBe("true");
		expect(btn.classList.contains("is-active")).toBe(true);

		fireEvent.click(btn);
		expect(onToggle).toHaveBeenCalledTimes(1);
	});

	it("anchors newly sent user prompt, auto-jumps once to latest message top, and avoids chunk re-scrolls", () => {
		const messages1 = [
			userMessage("u1", "Turn 1"),
			assistantMessage("a1", "Answer 1"),
		];
		const { rerender } = renderMessages(messages1, {
			isSending: false,
			streamResponsesDownwards: true,
			onToggleStreamResponsesDownwards: () => {},
		});

		const scroller = document.querySelector(
			".agent-client-chat-view-messages",
		) as HTMLElement;
		Object.defineProperty(scroller, "clientHeight", {
			configurable: true,
			value: 400,
		});
		act(() => {
			scroller.dispatchEvent(new Event("scroll"));
		});

		scrollToIndex.mockClear();

		// User sends a new turn
		const messages2 = [...messages1, userMessage("u2", "Turn 2")];
		rerender(
			React.createElement(MessageList, {
				messages: messages2,
				isSending: true,
				isSessionReady: true,
				isRestoringSession: false,
				agentLabel: "Agent",
				sessionState: "ready",
				bootStartedAtMs: 0,
				plugin: {},
				view,
				traceVerbosity: "full",
				toolCallFailureAnalysis: "lenient",
				showLinkedNotesOnAssistantMessages: true,
				streamResponsesDownwards: true,
				onToggleStreamResponsesDownwards: () => {},
				hasActivePermission: false,
			} as never),
		);

		expect(scrollToIndex).toHaveBeenCalledWith(2, { align: "start" });

		const spacer = document.querySelector(
			".agent-client-stream-spacer",
		) as HTMLElement;
		expect(Number.parseInt(spacer.style.height, 10)).toBeGreaterThan(0);
		expect(Number.parseInt(spacer.style.height, 10)).toBeLessThanOrEqual(96);

		scrollToIndex.mockClear();

		// Assistant reply arrives — auto-jumps once to the top of the latest message
		const messages3 = [
			...messages2,
			assistantMessage("a2", "Streaming answer..."),
		];
		rerender(
			React.createElement(MessageList, {
				messages: messages3,
				isSending: true,
				isSessionReady: true,
				isRestoringSession: false,
				agentLabel: "Agent",
				sessionState: "ready",
				bootStartedAtMs: 0,
				plugin: {},
				view,
				traceVerbosity: "full",
				toolCallFailureAnalysis: "lenient",
				showLinkedNotesOnAssistantMessages: true,
				streamResponsesDownwards: true,
				onToggleStreamResponsesDownwards: () => {},
				hasActivePermission: false,
			} as never),
		);

		expect(scrollToIndex).toHaveBeenCalledWith(3, { align: "start" });

		// Once the reply arrives while streaming, spacer lifts the 96px cap so
		// the preceding user prompt can scroll completely off the top edge.
		expect(Number.parseInt(spacer.style.height, 10)).toBeGreaterThan(96);

		scrollToIndex.mockClear();

		// Additional streaming chunks on the same message — should NOT re-jump
		const messages4 = [
			...messages2,
			assistantMessage("a2", "Streaming answer... more text"),
		];
		rerender(
			React.createElement(MessageList, {
				messages: messages4,
				isSending: false,
				isSessionReady: true,
				isRestoringSession: false,
				agentLabel: "Agent",
				sessionState: "ready",
				bootStartedAtMs: 0,
				plugin: {},
				view,
				traceVerbosity: "full",
				toolCallFailureAnalysis: "lenient",
				showLinkedNotesOnAssistantMessages: true,
				streamResponsesDownwards: true,
				onToggleStreamResponsesDownwards: () => {},
				hasActivePermission: false,
			} as never),
		);

		expect(scrollToIndex).not.toHaveBeenCalled();
	});

	it("defers jumping to latest message while tab is hidden and jumps when visible again", () => {
		let resizeCallback: (() => void) | null = null;
		const originalResizeObserver = globalThis.ResizeObserver;
		globalThis.ResizeObserver = class implements ResizeObserver {
			constructor(cb: ResizeObserverCallback) {
				resizeCallback = () => cb([], this);
			}
			observe() {}
			disconnect() {}
			unobserve() {}
		};

		try {
			const messages1 = [
				userMessage("u1", "Turn 1"),
				assistantMessage("a1", "Answer 1"),
			];
			const { rerender } = renderMessages(messages1, {
				isSending: false,
				streamResponsesDownwards: true,
				onToggleStreamResponsesDownwards: () => {},
			});

			const scroller = document.querySelector(
				".agent-client-chat-view-messages",
			) as HTMLElement;
			let height = 400;
			Object.defineProperty(scroller, "clientHeight", {
				configurable: true,
				get: () => height,
			});
			act(() => {
				resizeCallback?.();
			});

			// User sends a prompt, then switches to another tab (height -> 0)
			height = 0;
			act(() => {
				resizeCallback?.();
			});
			scrollToIndex.mockClear();

			const messages2 = [...messages1, userMessage("u2", "Turn 2")];
			rerender(
				React.createElement(MessageList, {
					messages: messages2,
					isSending: true,
					isSessionReady: true,
					isRestoringSession: false,
					agentLabel: "Agent",
					sessionState: "ready",
					bootStartedAtMs: 0,
					plugin: {},
					view,
					traceVerbosity: "full",
					toolCallFailureAnalysis: "lenient",
					showLinkedNotesOnAssistantMessages: true,
					streamResponsesDownwards: true,
					onToggleStreamResponsesDownwards: () => {},
					hasActivePermission: false,
				} as never),
			);

			const messages3 = [
				...messages2,
				assistantMessage("a2", "Answer while away"),
			];
			rerender(
				React.createElement(MessageList, {
					messages: messages3,
					isSending: false,
					isSessionReady: true,
					isRestoringSession: false,
					agentLabel: "Agent",
					sessionState: "ready",
					bootStartedAtMs: 0,
					plugin: {},
					view,
					traceVerbosity: "full",
					toolCallFailureAnalysis: "lenient",
					showLinkedNotesOnAssistantMessages: true,
					streamResponsesDownwards: true,
					onToggleStreamResponsesDownwards: () => {},
					hasActivePermission: false,
				} as never),
			);

			expect(scrollToIndex).not.toHaveBeenCalled();

			// User switches back to the chat tab (height -> 400)
			height = 400;
			act(() => {
				resizeCallback?.();
			});

			expect(scrollToIndex).toHaveBeenCalledWith(3, { align: "start" });

			// Switching away and back again should NOT re-jump once already seen
			scrollToIndex.mockClear();
			height = 0;
			act(() => {
				resizeCallback?.();
			});
			height = 400;
			act(() => {
				resizeCallback?.();
			});
			expect(scrollToIndex).not.toHaveBeenCalled();
		} finally {
			globalThis.ResizeObserver = originalResizeObserver;
		}
	});

	it("hides the turn rail for fewer than 2 turns and shows hover preview + click-to-jump for 2+ turns", () => {
		const { rerender } = renderMessages(
			[userMessage("u1", "Only turn"), assistantMessage("a1", "Reply")],
			{},
		);
		expect(document.querySelector(".agent-client-turn-rail")).toBeNull();

		rerender(
			React.createElement(MessageList, {
				messages: [
					userMessage("u1", "First question"),
					assistantMessage("a1", "First reply"),
					userMessage("u2", "Second question"),
					assistantMessage("a2", "Second reply"),
				],
				isSending: false,
				isSessionReady: true,
				isRestoringSession: false,
				agentLabel: "Agent",
				sessionState: "ready",
				bootStartedAtMs: 0,
				plugin: {},
				view,
				traceVerbosity: "full",
				toolCallFailureAnalysis: "lenient",
				showLinkedNotesOnAssistantMessages: true,
				hasActivePermission: false,
			} as never),
		);

		const markers = document.querySelectorAll(
			".agent-client-turn-rail-marker",
		);
		expect(markers).toHaveLength(2);

		fireEvent.mouseEnter(markers[1]);
		const tooltip = document.querySelector(".agent-client-turn-rail-tooltip");
		expect(tooltip?.textContent).toContain("Turn 2");
		expect(tooltip?.textContent).toContain("Second question");

		scrollToIndex.mockClear();
		fireEvent.click(markers[0]);
		expect(scrollToIndex).toHaveBeenCalledWith(0, { align: "start" });
		expect(getOffsetForIndex).not.toHaveBeenCalled();
	});

	it("centers the empty state and disables the stream spacer when there is no user prompt or turn is idle", () => {
		const { rerender } = renderMessages([], {
			streamResponsesDownwards: true,
		});
		const emptyScroller = document.querySelector(
			".agent-client-chat-view-messages",
		);
		expect(
			emptyScroller?.classList.contains(
				"agent-client-chat-view-messages-empty",
			),
		).toBe(true);

		// Assistant-only message with no user prompt yet -> spacer must be 0
		rerender(
			React.createElement(MessageList, {
				messages: [assistantMessage("a-only", "System notice")],
				isSending: true,
				isSessionReady: true,
				isRestoringSession: false,
				agentLabel: "Agent",
				sessionState: "ready",
				bootStartedAtMs: 0,
				plugin: {},
				view,
				traceVerbosity: "full",
				toolCallFailureAnalysis: "lenient",
				showLinkedNotesOnAssistantMessages: true,
				streamResponsesDownwards: true,
				hasActivePermission: false,
			} as never),
		);
		const scroller = document.querySelector(
			".agent-client-chat-view-messages",
		) as HTMLElement;
		Object.defineProperty(scroller, "clientHeight", {
			configurable: true,
			value: 500,
		});
		act(() => {
			scroller.dispatchEvent(new Event("scroll"));
		});
		const spacerNoPrompt = document.querySelector(
			".agent-client-stream-spacer",
		) as HTMLElement;
		expect(spacerNoPrompt.style.height).toBe("0px");

		// Finished turn with user prompt (isSending: false) -> spacer collapses to 0
		rerender(
			React.createElement(MessageList, {
				messages: [
					userMessage("u1", "Short prompt"),
					assistantMessage("a1", "Short reply"),
				],
				isSending: false,
				isSessionReady: true,
				isRestoringSession: false,
				agentLabel: "Agent",
				sessionState: "ready",
				bootStartedAtMs: 0,
				plugin: {},
				view,
				traceVerbosity: "full",
				toolCallFailureAnalysis: "lenient",
				showLinkedNotesOnAssistantMessages: true,
				streamResponsesDownwards: true,
				hasActivePermission: false,
			} as never),
		);
		const spacerIdle = document.querySelector(
			".agent-client-stream-spacer",
		) as HTMLElement;
		expect(spacerIdle.style.height).toBe("0px");
	});
});
