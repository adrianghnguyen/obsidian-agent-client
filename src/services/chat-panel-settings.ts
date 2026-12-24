import type { AgentClientPluginSettings } from "../types/settings";

/**
 * Settings slice actually consumed by ChatPanel. Subscribing to just these
 * fields (rather than the whole settings object) prevents a re-render on every
 * unrelated settings write for every mounted panel — multiple embedded blocks
 * especially (#20).
 */
export function selectChatPanelSettings(s: AgentClientPluginSettings) {
	return {
		autoMentionActiveNote: s.autoMentionActiveNote,
		floatingNoteContextMode: s.floatingNoteContextMode,
		debugMode: s.debugMode,
		// Read by useChatActions (WSL path conversion); rarely changes.
		windowsWslMode: s.windowsWslMode,
		enableSystemNotifications: s.enableSystemNotifications,
		savedSessions: s.savedSessions,
		pinnedModelDefaults: s.pinnedModelDefaults,
		// Agent identity fields back activeAgentLabel + availableAgents (#341/#4).
		// These change rarely (only via SettingsTab), so adding them to the slice
		// does not erode the #20 narrow-subscription intent (no high-frequency
		// fields here).
		presetAgents: s.presetAgents,
		customAgents: s.customAgents,
		displaySettings: {
			fontSize: s.displaySettings.fontSize,
			traceVerbosity: s.displaySettings.traceVerbosity,
			toolCallFailureAnalysis: s.displaySettings.toolCallFailureAnalysis,
			showLinkedNotesOnAssistantMessages:
				s.displaySettings.showLinkedNotesOnAssistantMessages,
			streamResponsesDownwards:
				s.displaySettings.streamResponsesDownwards,
		},
	};
}

export type ChatPanelSettings = ReturnType<typeof selectChatPanelSettings>;

export function chatPanelSettingsEqual(
	a: ChatPanelSettings,
	b: ChatPanelSettings,
): boolean {
	return (
		a.autoMentionActiveNote === b.autoMentionActiveNote &&
		a.floatingNoteContextMode === b.floatingNoteContextMode &&
		a.debugMode === b.debugMode &&
		a.windowsWslMode === b.windowsWslMode &&
		a.enableSystemNotifications === b.enableSystemNotifications &&
		// SessionStorage always writes a fresh array; reference compare suffices.
		a.savedSessions === b.savedSessions &&
		// onTogglePinDefault and SettingsTab emit a fresh pinnedModelDefaults
		// object on update, so a reference compare keeps pin UI reactive.
		a.pinnedModelDefaults === b.pinnedModelDefaults &&
		// SettingsTab.updatePresetAgent emits a fresh presetAgents record and
		// flushSettings emits a fresh customAgents array on edit, so a
		// reference compare detects agent changes (and only those).
		a.presetAgents === b.presetAgents &&
		a.customAgents === b.customAgents &&
		a.displaySettings.fontSize === b.displaySettings.fontSize &&
		a.displaySettings.traceVerbosity === b.displaySettings.traceVerbosity &&
		a.displaySettings.toolCallFailureAnalysis ===
			b.displaySettings.toolCallFailureAnalysis &&
		a.displaySettings.showLinkedNotesOnAssistantMessages ===
			b.displaySettings.showLinkedNotesOnAssistantMessages &&
		a.displaySettings.streamResponsesDownwards ===
			b.displaySettings.streamResponsesDownwards
	);
}
