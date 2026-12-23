/**
 * Plugin settings shape and related UI enums.
 *
 * Zero runtime deps — types only. Defaults live in services/default-settings.ts.
 */

import type { CustomAgentSettings, PresetAgentUserSettings } from "./agent";
import type { SavedSessionInfo } from "./session";
import type {
	CachedConfigOption,
	PinnedModelDefault,
} from "../services/pinned-model-defaults";
import type { VoiceInputSettings } from "../voice-input/VoiceInputSettings";

/**
 * Send message shortcut configuration.
 * - 'enter': Enter to send, Shift+Enter for newline (default)
 * - 'cmd-enter': Cmd/Ctrl+Enter to send, Enter for newline
 */
export type SendMessageShortcut = "enter" | "cmd-enter";

/**
 * Chat view location configuration.
 * - 'right-tab': Open in right pane as tabs (default)
 * - 'right-split': Open in right pane with vertical split
 * - 'editor-tab': Open in editor area as tabs
 * - 'editor-split': Open in editor area with right split
 */
export type ChatViewLocation =
	| "right-tab"
	| "right-split"
	| "editor-tab"
	| "editor-split";

/** How the floating chat UI is entered (FAB, status bar, commands, or off). */
export type FloatingChatEntry = "off" | "button" | "status-bar" | "commands";

/**
 * How floating chat attaches the active note.
 * - first: only the first message of the session
 * - always: every message
 * - off: never
 */
export type FloatingNoteContextMode = "first" | "always" | "off";

/**
 * How much thinking and noisy tool detail to show in chat.
 * Independent of ACP `thought_level` (reasoning effort).
 */
export type TraceVerbosity = "hidden" | "compact" | "full";

/**
 * How failed tool calls are analysed for the error count and status badge.
 * - lenient: a `failed` call with no error evidence (no content, no error
 *   output) is shown as "Not run" and excluded from the "N failed" count — the
 *   Antigravity bridge reports aborted/dropped calls this way.
 * - strict: every ACP `status === "failed"` is counted and shows a red X.
 */
export type ToolCallFailureAnalysis = "lenient" | "strict";

export interface AgentClientPluginSettings {
	/**
	 * Per-preset user overrides, keyed by presetId (see
	 * services/preset-agents.ts for the static registry). Normalization
	 * guarantees an entry for every registry preset; unknown keys written by
	 * a newer plugin version are preserved but never enumerated.
	 */
	presetAgents: Record<string, PresetAgentUserSettings>;
	customAgents: CustomAgentSettings[];
	/** Default agent ID for new views (renamed from activeAgentId for multi-session) */
	defaultAgentId: string;
	/**
	 * When true, defaultAgentId is stored per device (localStorage) and the
	 * synced data.json value is left unchanged. When false, the default is
	 * shared across devices via Obsidian Sync.
	 */
	defaultAgentPerDevice: boolean;
	autoAllowPermissions: boolean;
	autoMentionActiveNote: boolean;
	/**
	 * Default floating-chat active-note mode. The composer cycles the same
	 * three states per session without adding extra chips.
	 * - first: attach only on the first message
	 * - always: keep attaching the active note
	 * - off: attach nothing
	 */
	floatingNoteContextMode: FloatingNoteContextMode;
	/** Surface `[[wikilinks]]` inside note content as resolved metadata so the agent can decide which links to follow */
	expandWikilinkContext: boolean;
	/** Show OS system notifications on response completion and permission requests */
	enableSystemNotifications: boolean;
	/**
	 * Show a subtle status-bar counter of sessions that have finished their
	 * turn and are idle awaiting the user's next prompt. Hidden when 0.
	 */
	showAwaitingStatusBar: boolean;
	/** Prompt injection settings for Obsidian-flavored Markdown guidance */
	promptInjection: {
		/** Master toggle for prompt injection */
		enabled: boolean;
		/** Inject LaTeX math formatting instructions ($...$ and $$...$$) */
		latex: boolean;
		/** Instruct agents to use [[Note Name]] wikilink syntax */
		wikiLinks: boolean;
		/** Instruct agents to leave a blank line before Markdown tables */
		tables: boolean;
		/** Instruct agents to use interactive question/elicitation tools for choices */
		interactiveQuestions: boolean;
	};
	debugMode: boolean;
	/** Hide disabled agents in Settings → Agents (turn off to re-enable them). */
	hideUnusedAgents: boolean;
	nodePath: string;
	exportSettings: {
		defaultFolder: string;
		filenameTemplate: string;
		autoExportOnNewChat: boolean;
		autoExportOnCloseChat: boolean;
		openFileAfterExport: boolean;
		includeImages: boolean;
		imageLocation: "obsidian" | "custom" | "base64";
		imageCustomFolder: string;
		frontmatterTag: string;
	};
	// WSL settings (Windows only)
	windowsWslMode: boolean;
	windowsWslDistribution?: string;
	// Input behavior
	sendMessageShortcut: SendMessageShortcut;
	// View settings
	chatViewLocation: ChatViewLocation;
	// Display settings
	displaySettings: {
		autoCollapseDiffs: boolean;
		diffCollapseThreshold: number;
		maxNoteLength: number;
		maxSelectionLength: number;
		showEmojis: boolean;
		fontSize: number | null;
		/**
		 * How much thinking and noisy tool detail to show in chat.
		 * Independent of ACP thought_level (reasoning effort).
		 */
		traceVerbosity: TraceVerbosity;
		/**
		 * How failed tool calls are analysed for the error count and status
		 * badge. `lenient` (default) treats a failed call with no error
		 * evidence as "Not run" and hides it from the failed count; `strict`
		 * counts every ACP failure.
		 */
		toolCallFailureAnalysis: ToolCallFailureAnalysis;
		/**
		 * Show a footer pill strip of `[[wikilinks]]` and edited vault files
		 * on assistant messages.
		 */
		showLinkedNotesOnAssistantMessages: boolean;
		/**
		 * Anchor newly sent user prompts at the top of the viewport so
		 * assistant responses stream downwards into view without
		 * auto-scrolling to the bottom.
		 */
		streamResponsesDownwards: boolean;
	};
	// Locally saved session metadata (for agents without session/list support)
	savedSessions: SavedSessionInfo[];
	// Last used model per agent (agentId → modelId)
	lastUsedModels: Record<string, string>;
	// Last used mode per agent (agentId → modeId)
	lastUsedModes: Record<string, string>;
	// Last used non-model/mode config options per agent (agentId → {optionId → value})
	lastUsedConfigOptions: Record<string, Record<string, string>>;
	// Pinned default model & effort/thought-level per agent (agentId → {model?, effort?})
	pinnedModelDefaults: Record<string, PinnedModelDefault>;
	// Cached last-advertised model & effort options per agent for Settings dropdowns
	cachedConfigOptionChoices: Record<string, CachedConfigOption[]>;
	// Floating chat settings
	/**
	 * How floating chat is entered from the UI:
	 * - off: floating chat disabled
	 * - button: floating action button (FAB)
	 * - status-bar: status bar icon + Session Manager hover popover
	 * - commands: commands only (no FAB / status bar)
	 */
	floatingChatEntry: FloatingChatEntry;
	/** When true, new floating chats open as tabs in one window instead of separate windows. */
	enableFloatingChatTabs: boolean;
	/** When true, Toggle floating chat opens or minimizes with one hotkey. */
	floatingChatOneKeyToggle: boolean;
	floatingButtonImage: string;
	/** User-configurable default size when no last layout is saved. */
	floatingWindowDefaultSize: { width: number; height: number };
	/** User default position; null = automatic bottom-right. */
	floatingWindowDefaultPosition: { x: number; y: number } | null;
	floatingButtonPosition: { x: number; y: number } | null;
	/**
	 * Fade the floating window this many ms after engagement ends (pointer
	 * leaves, focus leaves the window, and any pointer gesture ends).
	 * 0 disables idle transparency.
	 */
	floatingIdleTimeoutMs: number;
	/**
	 * How visible the floating window stays when faded (10–100%).
	 * Lower values are more transparent. Only applies when floatingIdleTimeoutMs > 0.
	 */
	floatingIdleOpacityPercent: number;
	/**
	 * When true, idle fade may run (current delay/opacity settings).
	 * When false, every floating window stays fully opaque (lock from the
	 * floating header). Default true. Delay 0 already disables fade globally.
	 */
	floatingTransparencyMode: boolean;
	/** Voice Input (Gemini Live) settings */
	voiceInput: VoiceInputSettings;
}
