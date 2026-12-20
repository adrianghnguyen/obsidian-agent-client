import { describe, it, expect, vi } from "vitest";

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<typeof import("obsidian")>();
	return {
		...actual,
		Plugin: class {},
		ItemView: class {},
		Modal: class {},
		FuzzySuggestModal: class {},
		PluginSettingTab: class {},
		MarkdownRenderChild: class {},
		Component: class {},
	};
});

import AgentClientPlugin from "../src/plugin";
import type { SavedSessionInfo } from "../src/types/session";

function createFakePluginHost(options: {
	floatingEnabled: boolean;
	savedSessions: SavedSessionInfo[];
	floatingInstances?: string[];
	openViewSessionIds?: string[];
}) {
	const openNewFloatingChat = vi.fn();
	const openNewChatViewWithAgent = vi.fn().mockResolvedValue("view-1");
	const host = {
		settings: {
			savedSessions: options.savedSessions,
		},
		viewRegistry: {
			getSnapshot: () => ({
				views: (options.openViewSessionIds ?? []).map((id) => ({
					getSessionId: () => id,
				})),
			}),
		},
		claimedPinnedRestores: new Set<string>(),
		isFloatingChatEnabled: () => options.floatingEnabled,
		getFloatingChatInstances: () => options.floatingInstances ?? [],
		openNewFloatingChat,
		openNewChatViewWithAgent,
	};
	return { host, openNewFloatingChat, openNewChatViewWithAgent };
}

describe("AgentClientPlugin.restorePinnedSessions", () => {
	it("does not create a hidden floating chat on startup when there are no pinned sessions", () => {
		const { host, openNewFloatingChat, openNewChatViewWithAgent } =
			createFakePluginHost({
				floatingEnabled: true,
				savedSessions: [
					{
						sessionId: "unpinned-1",
						agentId: "antigravity",
						cwd: "/vault",
						createdAt: "2026-01-01T00:00:00.000Z",
						updatedAt: "2026-01-02T00:00:00.000Z",
					},
				],
			});

		AgentClientPlugin.prototype.restorePinnedSessions.call(host);

		expect(openNewFloatingChat).not.toHaveBeenCalled();
		expect(openNewChatViewWithAgent).not.toHaveBeenCalled();
	});

	it("restores pinned sessions as floating tabs when floating chat is enabled", () => {
		const { host, openNewFloatingChat, openNewChatViewWithAgent } =
			createFakePluginHost({
				floatingEnabled: true,
				savedSessions: [
					{
						sessionId: "pin-1",
						agentId: "antigravity",
						cwd: "/vault",
						createdAt: "2026-01-01T00:00:00.000Z",
						updatedAt: "2026-01-02T00:00:00.000Z",
						pinned: true,
					},
					{
						sessionId: "pin-2",
						agentId: "claude-code-acp",
						cwd: "/vault",
						createdAt: "2026-01-01T00:00:00.000Z",
						updatedAt: "2026-01-03T00:00:00.000Z",
						pinned: true,
					},
				],
			});

		AgentClientPlugin.prototype.restorePinnedSessions.call(host);

		expect(openNewFloatingChat).toHaveBeenCalledTimes(2);
		expect(openNewFloatingChat).toHaveBeenCalledWith(
			true,
			undefined,
			"claude-code-acp",
			"pin-2",
		);
		expect(openNewFloatingChat).toHaveBeenCalledWith(
			true,
			undefined,
			"antigravity",
			"pin-1",
		);
		expect(openNewChatViewWithAgent).not.toHaveBeenCalled();
	});

	it("restores pinned sessions as sidebar views when floating chat is disabled", () => {
		const { host, openNewFloatingChat, openNewChatViewWithAgent } =
			createFakePluginHost({
				floatingEnabled: false,
				savedSessions: [
					{
						sessionId: "pin-1",
						agentId: "antigravity",
						cwd: "/vault",
						createdAt: "2026-01-01T00:00:00.000Z",
						updatedAt: "2026-01-02T00:00:00.000Z",
						pinned: true,
					},
				],
			});

		AgentClientPlugin.prototype.restorePinnedSessions.call(host);

		expect(openNewFloatingChat).not.toHaveBeenCalled();
		expect(openNewChatViewWithAgent).toHaveBeenCalledTimes(1);
		expect(openNewChatViewWithAgent).toHaveBeenCalledWith(
			"antigravity",
			undefined,
			"pin-1",
		);
	});
});
