/**
 * Default plugin settings. Lives in services/ because it depends on
 * PRESET_AGENTS and voice defaults (types/ stays zero-runtime-deps).
 */

import type { AgentClientPluginSettings } from "../types/settings";
import { PRESET_AGENTS, DEFAULT_PRESET_AGENT_ID } from "./preset-agents";
import { defaultPresetAgentSettings } from "./settings-normalizer";
import { DEFAULT_VOICE_INPUT } from "../voice-input/VoiceInputSettings";

export const DEFAULT_SETTINGS: AgentClientPluginSettings = {
	presetAgents: Object.fromEntries(
		PRESET_AGENTS.map((def) => [
			def.presetId,
			defaultPresetAgentSettings(def),
		]),
	),
	customAgents: [],
	defaultAgentId: DEFAULT_PRESET_AGENT_ID,
	defaultAgentPerDevice: false,
	autoAllowPermissions: false,
	autoMentionActiveNote: true,
	floatingNoteContextMode: "first",
	expandWikilinkContext: true,
	enableSystemNotifications: true,
	showAwaitingStatusBar: true,
	promptInjection: {
		enabled: true,
		latex: true,
		wikiLinks: true,
		tables: true,
		interactiveQuestions: true,
	},
	debugMode: false,
	hideUnusedAgents: false,
	nodePath: "",
	exportSettings: {
		defaultFolder: "Agent Client",
		filenameTemplate: "agent_client_{date}_{time}",
		autoExportOnNewChat: false,
		autoExportOnCloseChat: false,
		openFileAfterExport: true,
		includeImages: true,
		imageLocation: "obsidian",
		imageCustomFolder: "Agent Client",
		frontmatterTag: "agent-client",
	},
	windowsWslMode: false,
	windowsWslDistribution: undefined,
	sendMessageShortcut: "enter",
	chatViewLocation: "right-tab",
	displaySettings: {
		autoCollapseDiffs: false,
		diffCollapseThreshold: 10,
		maxNoteLength: 10000,
		maxSelectionLength: 10000,
		showEmojis: true,
		fontSize: null,
		traceVerbosity: "compact",
		toolCallFailureAnalysis: "lenient",
		showLinkedNotesOnAssistantMessages: true,
		streamResponsesDownwards: false,
	},
	savedSessions: [],
	lastUsedModels: {},
	lastUsedModes: {},
	lastUsedConfigOptions: {},
	pinnedModelDefaults: {},
	cachedConfigOptionChoices: {},
	floatingChatEntry: "off",
	enableFloatingChatTabs: false,
	floatingChatOneKeyToggle: true,
	floatingButtonImage: "",
	floatingWindowDefaultSize: { width: 340, height: 400 },
	floatingWindowDefaultPosition: null,
	floatingButtonPosition: null,
	floatingIdleTimeoutMs: 0,
	floatingIdleOpacityPercent: 50,
	floatingTransparencyMode: true,
	voiceInput: { ...DEFAULT_VOICE_INPUT },
};
