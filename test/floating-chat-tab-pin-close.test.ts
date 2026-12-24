// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FloatingChatTab } from "../src/ui/FloatingChatView";
import type AgentClientPlugin from "../src/plugin";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

function createMockPlugin() {
	const setSessionPinned = vi.fn().mockResolvedValue(undefined);
	const plugin = {
		settingsService: {
			setSessionPinned,
			getSavedSessions: () => [],
		},
		dockChat: vi.fn().mockResolvedValue(undefined),
	} as unknown as AgentClientPlugin;
	return { plugin, setSessionPinned };
}

describe("FloatingChatTab pinned hold-X unpin & close", () => {
	it("does not unpin or close on a short click of X when pinned", () => {
		vi.useFakeTimers();
		const { plugin, setSessionPinned } = createMockPlugin();
		const onSelect = vi.fn();
		const onClose = vi.fn();

		render(
			React.createElement(FloatingChatTab, {
				plugin,
				viewId: "v1",
				label: "Pinned chat",
				status: "idle",
				isActive: true,
				unread: false,
				pinned: true,
				sessionId: "sess-1",
				onSelect,
				onClose,
			}),
		);

		const closeBtn = screen.getByRole("button", {
			name: "Hold to unpin and close",
		});
		fireEvent.pointerDown(closeBtn, { button: 0 });
		fireEvent.pointerUp(closeBtn, { button: 0 });

		expect(setSessionPinned).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
	});

	it("arms after 800ms hold on X, then unpins and closes on release", () => {
		vi.useFakeTimers();
		const { plugin, setSessionPinned } = createMockPlugin();
		const onSelect = vi.fn();
		const onClose = vi.fn();

		render(
			React.createElement(FloatingChatTab, {
				plugin,
				viewId: "v1",
				label: "Pinned chat",
				status: "idle",
				isActive: true,
				unread: false,
				pinned: true,
				sessionId: "sess-1",
				onSelect,
				onClose,
			}),
		);

		const closeBtn = screen.getByRole("button", {
			name: "Hold to unpin and close",
		});
		expect(closeBtn.getAttribute("title")).toBe("Hold to unpin and close");
		expect(closeBtn.classList.contains("is-armed")).toBe(false);

		fireEvent.pointerDown(closeBtn, { button: 0 });
		act(() => {
			vi.advanceTimersByTime(800);
		});

		expect(closeBtn.classList.contains("is-armed")).toBe(true);
		expect(closeBtn.getAttribute("title")).toBe(
			"Release to unpin and close",
		);
		expect(setSessionPinned).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();

		fireEvent.pointerUp(closeBtn, { button: 0 });
		expect(setSessionPinned).toHaveBeenCalledTimes(1);
		expect(setSessionPinned).toHaveBeenCalledWith("sess-1", false);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("cancels pinned hold-X when pointer leaves or is cancelled", () => {
		vi.useFakeTimers();
		const { plugin, setSessionPinned } = createMockPlugin();
		const onClose = vi.fn();

		render(
			React.createElement(FloatingChatTab, {
				plugin,
				viewId: "v1",
				label: "Pinned chat",
				status: "idle",
				isActive: true,
				unread: false,
				pinned: true,
				sessionId: "sess-1",
				onSelect: vi.fn(),
				onClose,
			}),
		);

		const closeBtn = screen.getByRole("button", {
			name: "Hold to unpin and close",
		});
		fireEvent.pointerDown(closeBtn, { button: 0 });
		act(() => {
			vi.advanceTimersByTime(400);
		});
		fireEvent.pointerLeave(closeBtn, { button: 0 });
		act(() => {
			vi.advanceTimersByTime(800);
		});
		expect(closeBtn.classList.contains("is-armed")).toBe(false);
		expect(setSessionPinned).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();

		fireEvent.pointerDown(closeBtn, { button: 0 });
		act(() => {
			vi.advanceTimersByTime(800);
		});
		expect(closeBtn.classList.contains("is-armed")).toBe(true);
		fireEvent.pointerCancel(closeBtn, { button: 0 });
		expect(closeBtn.classList.contains("is-armed")).toBe(false);
		fireEvent.pointerUp(closeBtn, { button: 0 });
		expect(setSessionPinned).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
	});

	it("does not close or unpin when holding the tab body; clicking selects", () => {
		vi.useFakeTimers();
		const { plugin, setSessionPinned } = createMockPlugin();
		const onSelect = vi.fn();
		const onClose = vi.fn();

		render(
			React.createElement(FloatingChatTab, {
				plugin,
				viewId: "v1",
				label: "Pinned chat",
				status: "idle",
				isActive: false,
				unread: false,
				pinned: true,
				sessionId: "sess-1",
				onSelect,
				onClose,
			}),
		);

		const tab = document.querySelector(
			".agent-client-floating-tab",
		) as HTMLElement;
		expect(tab.getAttribute("title")).not.toContain("hold to close");
		expect(tab.getAttribute("title")).toContain("(pinned)");

		fireEvent.pointerDown(tab, { button: 0 });
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(tab.classList.contains("is-armed")).toBe(false);
		fireEvent.pointerUp(tab, { button: 0 });
		expect(onClose).not.toHaveBeenCalled();
		expect(setSessionPinned).not.toHaveBeenCalled();

		fireEvent.click(tab);
		expect(onSelect).toHaveBeenCalledTimes(1);
	});

	it("closes an unpinned tab on short click of X without calling setSessionPinned", () => {
		vi.useFakeTimers();
		const { plugin, setSessionPinned } = createMockPlugin();
		const onClose = vi.fn();

		render(
			React.createElement(FloatingChatTab, {
				plugin,
				viewId: "v1",
				label: "Regular chat",
				status: "idle",
				isActive: true,
				unread: false,
				pinned: false,
				sessionId: "sess-2",
				onSelect: vi.fn(),
				onClose,
			}),
		);

		const closeBtn = screen.getByRole("button", { name: "Close tab" });
		fireEvent.pointerDown(closeBtn, { button: 0 });
		fireEvent.pointerUp(closeBtn, { button: 0 });

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(setSessionPinned).not.toHaveBeenCalled();
	});

	it("supports keyboard activation (detail: 0) on unpinned X without affecting pinned X", () => {
		const { plugin, setSessionPinned } = createMockPlugin();
		const onCloseUnpinned = vi.fn();
		const onClosePinned = vi.fn();

		const { rerender } = render(
			React.createElement(FloatingChatTab, {
				plugin,
				viewId: "v1",
				label: "Regular chat",
				status: "idle",
				isActive: true,
				unread: false,
				pinned: false,
				sessionId: "sess-2",
				onSelect: vi.fn(),
				onClose: onCloseUnpinned,
			}),
		);

		fireEvent.click(screen.getByRole("button", { name: "Close tab" }), {
			detail: 0,
		});
		expect(onCloseUnpinned).toHaveBeenCalledTimes(1);

		rerender(
			React.createElement(FloatingChatTab, {
				plugin,
				viewId: "v2",
				label: "Pinned chat",
				status: "idle",
				isActive: true,
				unread: false,
				pinned: true,
				sessionId: "sess-1",
				onSelect: vi.fn(),
				onClose: onClosePinned,
			}),
		);

		fireEvent.click(
			screen.getByRole("button", { name: "Hold to unpin and close" }),
			{ detail: 0 },
		);
		expect(onClosePinned).not.toHaveBeenCalled();
		expect(setSessionPinned).not.toHaveBeenCalled();
	});
});
