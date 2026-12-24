import { describe, expect, it } from "vitest";
import {
	chatPanelSettingsEqual,
	selectChatPanelSettings,
} from "../src/services/chat-panel-settings";
import { DEFAULT_SETTINGS } from "../src/services/default-settings";
import type { AgentClientPluginSettings } from "../src/types/settings";

function makeSettings(
	overrides: Partial<AgentClientPluginSettings> = {},
): AgentClientPluginSettings {
	return {
		...DEFAULT_SETTINGS,
		displaySettings: { ...DEFAULT_SETTINGS.displaySettings },
		...overrides,
	};
}

describe("chatPanelSettingsEqual", () => {
	it("treats identical slices as equal", () => {
		const s = makeSettings({
			pinnedModelDefaults: {
				antigravity: {
					model: "gemini-4-neon",
					effort: { thought_level: "high" },
				},
			},
		});
		const a = selectChatPanelSettings(s);
		const b = selectChatPanelSettings({ ...s });
		expect(chatPanelSettingsEqual(a, b)).toBe(true);
	});

	it("detects pinnedModelDefaults changes so the toolbar pin stays reactive", () => {
		const unpinned = selectChatPanelSettings(
			makeSettings({ pinnedModelDefaults: {} }),
		);
		const pinned = selectChatPanelSettings(
			makeSettings({
				pinnedModelDefaults: {
					antigravity: {
						model: "gemini-4-neon",
						effort: { thought_level: "high" },
					},
				},
			}),
		);
		const repinned = selectChatPanelSettings(
			makeSettings({
				pinnedModelDefaults: {
					antigravity: {
						model: "gemini-4-hydrogen",
						effort: { thought_level: "low" },
					},
				},
			}),
		);

		expect(chatPanelSettingsEqual(unpinned, pinned)).toBe(false);
		expect(chatPanelSettingsEqual(pinned, repinned)).toBe(false);
		expect(chatPanelSettingsEqual(pinned, unpinned)).toBe(false);
	});

	it("detects changes for every selected top-level field", () => {
		const base = makeSettings();
		const a = selectChatPanelSettings(base);
		const patches: Partial<AgentClientPluginSettings>[] = [
			{ autoMentionActiveNote: !base.autoMentionActiveNote },
			{ floatingNoteContextMode: base.floatingNoteContextMode === "follow" ? "manual" : "follow" },
			{ debugMode: !base.debugMode },
			{ windowsWslMode: !base.windowsWslMode },
			{ enableSystemNotifications: !base.enableSystemNotifications },
			{ savedSessions: [...base.savedSessions] },
			{ pinnedModelDefaults: { antigravity: { model: "m" } } },
			{ presetAgents: { ...base.presetAgents } },
			{ customAgents: [...base.customAgents] },
		];
		for (const patch of patches) {
			expect(
				chatPanelSettingsEqual(a, selectChatPanelSettings({ ...base, ...patch })),
			).toBe(false);
		}
	});
});
