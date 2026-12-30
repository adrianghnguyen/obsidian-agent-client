import * as React from "react";
const { useState, useRef, useEffect, useMemo, useCallback } = React;
import {
	Notice,
	FileSystemAdapter,
	Platform,
	Menu,
	setIcon,
	TFile,
	type MenuItem,
} from "obsidian";

import type {
	AttachedFile,
	ChatInputState,
	ChatMessage,
	SelectedChatSnippet,
} from "../types/chat";
import {
	appendSelectedSnippet,
	extractSelectionSnippet,
	removeSelectedSnippet,
} from "../services/chat-selection-context";
import type { NoteMetadata } from "../services/vault-service";
import { isSameDirectory } from "../utils/platform";
import {
	computeSessionTitle,
	getDefaultAgentId,
} from "../services/session-helpers";
import { hasActiveSubagentInLatestTurn } from "../services/tool-call-display";
import { planHistoryRestore } from "../services/session-history-restore";
import {
	forkSessionTitle,
	sliceMessagesThrough,
} from "../services/conversation-fork";
import type { PendingForkPayload } from "../services/pending-forks";
import { extractErrorMessage } from "../utils/error-utils";
import { useHistoryModal } from "../hooks/useHistoryModal";
import { useChatActions } from "../hooks/useChatActions";
import { ChangeDirectoryModal } from "./ChangeDirectoryModal";
import { addRenameSessionMenuItem } from "./EditTitleModal";
import { addPinSessionMenuItem } from "./pin-session-menu";

// Service imports
import { getLogger } from "../utils/logger";

// Adapter imports
import type { AcpClient } from "../acp/acp-client";
import type AgentClientPlugin from "../plugin";
import type { TraceVerbosity } from "../types/settings";

// Context imports
import { useChatContext } from "./ChatContext";

// Hooks imports
import { useSettingsSelector } from "../hooks/useSettings";
import { useSuggestions } from "../hooks/useSuggestions";
import { useAgent } from "../hooks/useAgent";
import { useSessionHistory } from "../hooks/useSessionHistory";
import {
	cycleFloatingNoteContextMode,
	resolveActiveNoteAttach,
	selectionForcesAttach,
} from "../services/floating-note-context";

// Domain model imports
import {
	flattenConfigSelectOptions,
	type SlashCommand,
	type SessionModeState,
	type SessionConfigOption,
} from "../types/session";
import {
	listAdvertisedSessionModes,
	getCurrentModeId,
	nextAdvertisedMode,
	type AdvertisedSessionMode,
} from "../services/session-modes";
import {
	chatPanelSettingsEqual,
	selectChatPanelSettings,
} from "../services/chat-panel-settings";
import {
	togglePinnedOptionValue,
} from "../services/pinned-model-defaults";
import { SessionModeSuggestModal } from "./SessionModeModal";
import { checkAgentUpdate } from "../services/update-checker";
import { findAgentSettings } from "../services/session-helpers";
import type { SessionStatus } from "../services/view-registry";
import { PRESET_AGENTS } from "../services/preset-agents";
import {
	cancelComposerSend,
	enqueueComposerSend,
	forgetCancelledComposerSend,
	hasComposerSendPayload,
	rememberCancelledComposerSend,
	resolveComposerSubmit,
	takeFlushableComposerSend,
	wasComposerSendCancelled,
	type QueuedComposerSend,
} from "../services/composer-send-queue";
import {
	peekLivePlacement,
	peekPlacementHandoff,
	releasePlacementHandoff,
	type ChatPlacementSnapshot,
} from "../services/chat-placement";
import {
	adaptVaultAdapter,
	createNodeHostFs,
	discoverLocalSlashCommands,
	mergeSlashCommands,
} from "../services/local-slash-commands";

/** Stable empty array for useSuggestions when no commands available */
const EMPTY_COMMANDS: SlashCommand[] = [];

// Component imports
import { ChatHeader } from "./ChatHeader";
import { MessageList } from "./MessageList";
import { InputArea } from "./InputArea";
import type { ModelPickerHandle } from "./SearchableModelDropdown";
import type { IChatViewHost } from "./view-host";

// ============================================================================
// ChatPanelCallbacks - interface for class-level delegation
// ============================================================================

/**
 * Callbacks that ChatPanel registers with its parent container class.
 * Used by ChatView / FloatingViewContainer to implement IChatViewContainer
 * by delegating to the React component's state and handlers.
 */
export interface ChatPanelCallbacks {
	getDisplayName: () => string;
	getSessionStatus: () => SessionStatus;
	/** True when the turn is finished and the session is idle awaiting the next prompt. */
	isAwaitingReply: () => boolean;
	getSessionTitle: () => string;
	getSessionId: () => string | null;
	getInputState: () => ChatInputState | null;
	setInputState: (state: ChatInputState) => void;
	canSend: () => boolean;
	sendMessage: () => Promise<boolean>;
	cancelOperation: () => Promise<void>;
	openSessionHistory: () => void;
	/** Snapshot used to dock or float this chat without dropping the session. */
	capturePlacement?: () => ChatPlacementSnapshot;
	/** Skip disconnect when this panel unmounts because the chat is moving. */
	armPreserveOnUnmount?: () => void;
}

// ============================================================================
// ChatPanelProps
// ============================================================================

export interface ChatPanelProps {
	variant: "sidebar" | "floating" | "embedded";
	viewId: string;
	workingDirectory?: string;
	initialAgentId?: string;
	/** Initial working directory for a newly opened view (e.g. per-message fork). */
	initialCwd?: string;
	/** Restore this history session after the harness is ready. */
	initialRestoreSessionId?: string;
	config?: {
		agent?: string;
		model?: string;
	};
	/** Embedded variant only (meaningful when variant === "embedded"). */
	embeddedConfig?: {
		persist?: boolean;
		noteContext?: "hosting";
		sourcePath?: string;
		/** Stable block id (from AgentChatBlockConfig.id; used as embedId). */
		id?: string;
	};
	onRegisterCallbacks?: (callbacks: ChatPanelCallbacks) => void;
	/** Called when agent ID changes (sidebar only — persists in Obsidian state) */
	onAgentIdChanged?: (agentId: string) => void;
	/**
	 * Called when the derived session title may have changed (sidebar only —
	 * triggers Obsidian to re-read getDisplayText() and update the tab header).
	 */
	onSessionTitleChanged?: () => void;
	// Floating-specific
	onMinimize?: () => void;
	onClose?: () => void;
	onOpenNewWindow?: () => void;
	/** Tabbed floating only: dock every tab in the shared window. */
	onDockAllTabs?: () => void;
	/** When true (tabbed floating), window chrome lives in the tab bar. */
	floatingWindowControlsInTabBar?: boolean;
	/** Registers the active panel's ⋮ menu handler with the tab bar shell. */
	onRegisterShowMenu?: (
		showMenu: ((e: React.MouseEvent<HTMLElement>) => void) | null,
	) => void;
	/** Mouse down handler for floating header drag area */
	onFloatingHeaderMouseDown?: (e: React.MouseEvent) => void;
	// Sidebar-specific: Obsidian view host for DOM event registration
	viewHost?: IChatViewHost;
	/** External container element for focus tracking (floating uses parent's container) */
	containerEl?: HTMLElement | null;
	/**
	 * One-shot key for a move that starts a fresh client (chat was not
	 * connected yet). Live moves reuse viewId and do not need this.
	 */
	freshPlacementKey?: string;
}

// ============================================================================
// State Definitions
// ============================================================================

// Type definitions for Obsidian internal APIs (sidebar menu)
interface AppWithSettings {
	setting: {
		open: () => void;
		openTabById: (id: string) => void;
	};
}

// ============================================================================
// ChatPanel Component
// ============================================================================

/** Debounce (ms) for re-saving when trailing chunks arrive after a turn ends (#320). */
const TRAILING_SAVE_DEBOUNCE_MS = 800;

async function applyAdvertisedMode(
	mode: AdvertisedSessionMode,
	setMode: (modeId: string) => Promise<void>,
	setConfigOption: (configId: string, value: string) => Promise<void>,
): Promise<void> {
	if (mode.source.type === "config") {
		await setConfigOption(mode.source.configId, mode.id);
	} else {
		await setMode(mode.id);
	}
}

async function applySessionModeCommand(
	plugin: AgentClientPlugin,
	action: "cycle" | "switch",
	opts: {
		modes?: SessionModeState;
		configOptions?: SessionConfigOption[];
		setMode: (modeId: string) => Promise<void>;
		setConfigOption: (configId: string, value: string) => Promise<void>;
	},
): Promise<void> {
	const listed = listAdvertisedSessionModes(opts.modes, opts.configOptions);
	if (listed.length === 0) {
		new Notice("[Agent Client] This session has no modes");
		return;
	}
	const currentId = getCurrentModeId(listed, opts.modes, opts.configOptions);

	if (action === "cycle") {
		const next = nextAdvertisedMode(listed, currentId);
		if (!next) {
			new Notice("[Agent Client] This session has no other modes");
			return;
		}
		await applyAdvertisedMode(next, opts.setMode, opts.setConfigOption);
		new Notice(`[Agent Client] Mode: ${next.name}`);
		return;
	}

	new SessionModeSuggestModal(plugin.app, listed, currentId, (mode) => {
		void applyAdvertisedMode(mode, opts.setMode, opts.setConfigOption).then(
			() => {
				new Notice(`[Agent Client] Mode: ${mode.name}`);
			},
		);
	}).open();
}

/**
 * Core chat panel component that encapsulates all chat logic.
 *
 * This is the single source of truth for chat state and behavior,
 * shared between sidebar (ChatView) and floating (FloatingChatView) variants.
 * It is a 1:1 migration of useChatController into a React component,
 * with workspace event handlers moved from ChatComponent/FloatingChatComponent.
 */
export const ChatPanel = React.memo(function ChatPanel({
	variant,
	viewId,
	workingDirectory,
	initialAgentId,
	initialCwd,
	initialRestoreSessionId,
	config,
	embeddedConfig,
	onRegisterCallbacks,
	onAgentIdChanged,
	onSessionTitleChanged,
	onMinimize,
	onClose,
	onOpenNewWindow,
	onDockAllTabs,
	floatingWindowControlsInTabBar,
	onRegisterShowMenu,
	onFloatingHeaderMouseDown,
	viewHost: viewHostProp,
	containerEl: containerElProp,
	freshPlacementKey,
}: ChatPanelProps) {
	// ============================================================
	// Platform Check
	// ============================================================
	if (!Platform.isDesktopApp) {
		throw new Error("Agent Client is only available on desktop");
	}

	// ============================================================
	// Context
	// ============================================================
	const { plugin, acpClient, vaultService } = useChatContext();

	// ============================================================
	// Memoized Services & Adapters
	// ============================================================
	const logger = getLogger();

	const vaultPath = useMemo(() => {
		if (workingDirectory) {
			return workingDirectory;
		}
		const adapter = plugin.app.vault.adapter;
		if (adapter instanceof FileSystemAdapter) {
			return adapter.getBasePath();
		}
		// Fallback for non-FileSystemAdapter (e.g., mobile)
		return process.cwd();
	}, [plugin, workingDirectory]);

	// A dock/float move stashes the live session under this view id before mount.
	const [adoptedPlacement] = useState(() => {
		const live = peekLivePlacement(viewId);
		if (live) return live;
		if (freshPlacementKey) return peekPlacementHandoff(freshPlacementKey);
		return null;
	});
	const reuseLiveClient =
		adoptedPlacement?.reuseClient === true &&
		adoptedPlacement.sourceViewId === viewId;

	// Agent working directory — defaults to vault path.
	// Can be changed independently via "New chat in directory..." action.
	const [agentCwd, setAgentCwd] = useState(
		() => adoptedPlacement?.cwd ?? initialCwd ?? vaultPath,
	);

	// ============================================================
	// Custom Hooks
	// ============================================================
	const settings = useSettingsSelector(
		plugin,
		selectChatPanelSettings,
		chatPanelSettingsEqual,
	);

	const agent = useAgent(
		acpClient,
		plugin.settingsService,
		vaultService,
		agentCwd,
		initialAgentId,
		reuseLiveClient && adoptedPlacement
			? {
					session: adoptedPlacement.session,
					messages: adoptedPlacement.messages,
					isSending: adoptedPlacement.isSending,
				}
			: null,
	);

	const {
		session,
		isReady: isSessionReady,
		messages,
		isSending,
		errorInfo,
	} = agent;

	const pinnedActiveNote = useMemo<NoteMetadata | null>(() => {
		if (
			embeddedConfig?.noteContext !== "hosting" ||
			!embeddedConfig.sourcePath
		) {
			return null;
		}
		const file = plugin.app.vault.getAbstractFileByPath(
			embeddedConfig.sourcePath,
		);
		if (!(file instanceof TFile)) return null;
		return {
			path: file.path,
			name: file.basename,
			extension: file.extension,
			created: file.stat.ctime,
			modified: file.stat.mtime,
		};
	}, [plugin, embeddedConfig?.noteContext, embeddedConfig?.sourcePath]);

	const [floatingNoteContextMode, setFloatingNoteContextMode] = useState(
		settings.floatingNoteContextMode,
	);

	useEffect(() => {
		if (variant === "floating" && messages.length === 0) {
			setFloatingNoteContextMode(settings.floatingNoteContextMode);
		}
	}, [variant, messages.length, settings.floatingNoteContextMode]);

	const [localSlashCommands, setLocalSlashCommands] =
		useState<SlashCommand[]>(EMPTY_COMMANDS);
	const lastSlashScanRef = useRef<{ agentId: string; at: number } | null>(
		null,
	);
	const slashScanInFlightRef = useRef(false);

	const refreshLocalSlashCommands = useCallback(
		async (force = false) => {
			if (slashScanInFlightRef.current) {
				return;
			}
			const now = Date.now();
			const last = lastSlashScanRef.current;
			if (
				!force &&
				last &&
				last.agentId === session.agentId &&
				now - last.at < 15_000
			) {
				return;
			}
			slashScanInFlightRef.current = true;
			try {
				const cmds = await discoverLocalSlashCommands({
					agentId: session.agentId,
					vault: adaptVaultAdapter(plugin.app.vault.adapter),
					host: createNodeHostFs(),
				});
				lastSlashScanRef.current = {
					agentId: session.agentId,
					at: Date.now(),
				};
				setLocalSlashCommands(cmds.length > 0 ? cmds : EMPTY_COMMANDS);
			} catch (err) {
				logger.log(
					`[ChatPanel] Local slash command scan failed: ${String(err)}`,
				);
				setLocalSlashCommands(EMPTY_COMMANDS);
			} finally {
				slashScanInFlightRef.current = false;
			}
		},
		[plugin, session.agentId, logger],
	);

	useEffect(() => {
		const win = window as Window & {
			requestIdleCallback?: (
				cb: () => void,
				opts?: { timeout: number },
			) => number;
			cancelIdleCallback?: (handle: number) => void;
		};
		if (typeof win.requestIdleCallback === "function") {
			const handle = win.requestIdleCallback(
				() => {
					void refreshLocalSlashCommands();
				},
				{ timeout: 2000 },
			);
			return () => {
				win.cancelIdleCallback?.(handle);
			};
		}
		const timer = window.setTimeout(() => {
			void refreshLocalSlashCommands();
		}, 0);
		return () => {
			window.clearTimeout(timer);
		};
	}, [refreshLocalSlashCommands]);

	const availableCommands = useMemo(() => {
		const merged = mergeSlashCommands(
			session.availableCommands,
			localSlashCommands,
		);
		return merged.length > 0 ? merged : EMPTY_COMMANDS;
	}, [session.availableCommands, localSlashCommands]);

	const suggestions = useSuggestions(
		vaultService,
		plugin,
		availableCommands,
		pinnedActiveNote,
	);

	// Single source of truth for whether the next send attaches the active
	// note. The composer chip's override wins over the mode/selection decision.
	const attachActiveNote = resolveActiveNoteAttach({
		override: suggestions.mentions.activeNoteOverride,
		variant,
		globalAutoMention: settings.autoMentionActiveNote,
		floatingNoteContextMode,
		messageCount: messages.length,
		hasSelection: selectionForcesAttach(suggestions.mentions.activeNote),
	});

	// Session history hook with callback for session load
	const handleSessionLoad = useCallback(
		(
			sessionId: string,
			modes?: SessionModeState,
			configOptions?: SessionConfigOption[],
		) => {
			logger.log(
				`[ChatPanel] Session loaded/resumed/forked: ${sessionId}`,
				{
					modes,
					configOptions,
				},
			);
			void agent.updateSessionFromLoad(sessionId, modes, configOptions);
		},
		[logger, agent.updateSessionFromLoad],
	);

	const sessionHistory = useSessionHistory({
		agentClient: acpClient,
		session,
		settingsAccess: plugin.settingsService,
		cwd: vaultPath,
		agentCwd,
		onSessionLoad: handleSessionLoad,
		onMessagesRestore: agent.setMessagesFromLocal,
		onIgnoreUpdates: agent.setIgnoreUpdates,
		onClearMessages: agent.clearMessages,
	});

	// ============================================================
	// Local State
	// ============================================================
	const [isUpdateAvailable, setIsUpdateAvailable] = useState(false);

	// Input state (for broadcast commands)
	const [inputValue, setInputValue] = useState(
		() => adoptedPlacement?.input?.text ?? "",
	);
	const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>(
		() => adoptedPlacement?.input?.files ?? [],
	);
	const [selectedSnippets, setSelectedSnippets] = useState<
		SelectedChatSnippet[]
	>(() => adoptedPlacement?.input?.selectedSnippets ?? []);
	const selectedSnippetsRef = useRef<SelectedChatSnippet[]>([]);
	selectedSnippetsRef.current = selectedSnippets;
	const messageListContainerRef = useRef<HTMLDivElement | null>(null);

	const handleAddSelectionSnippet = useCallback(
		(snippet: Omit<SelectedChatSnippet, "id">) => {
			setSelectedSnippets((prev) => appendSelectedSnippet(prev, snippet));
		},
		[],
	);

	const handleRemoveSelectionSnippet = useCallback((id: string) => {
		setSelectedSnippets((prev) => removeSelectedSnippet(prev, id));
	}, []);

	const handleClearSelectedSnippets = useCallback(() => {
		setSelectedSnippets([]);
	}, []);

	// Composer submits waiting for harness ready / turn idle (FIFO)
	const [queuedSends, setQueuedSends] = useState<QueuedComposerSend[]>(
		() => adoptedPlacement?.queuedSends ?? [],
	);
	const queuedSendsRef = useRef<QueuedComposerSend[]>([]);
	queuedSendsRef.current = queuedSends;
	const flushingQueuedSendRef = useRef(false);
	const cancelledQueuedSendIdsRef = useRef(new Set<string>());
	const persistRestoreAttemptedRef = useRef(false);
	const pinRestoreAttemptedRef = useRef(false);
	const pinRestartedRef = useRef(false);
	const [forkSeeding, setForkSeeding] = useState(false);
	const pendingForkPayloadRef = useRef<PendingForkPayload | null>(null);
	const forkAppliedRef = useRef(false);
	const forkSavedRef = useRef(false);
	const forkRestartedRef = useRef(false);
	const forkingFromMessageRef = useRef(false);
	const setMessagesFromLocalRef = useRef(agent.setMessagesFromLocal);
	setMessagesFromLocalRef.current = agent.setMessagesFromLocal;
	const setPendingForkContextRef = useRef(agent.setPendingForkContext);
	setPendingForkContextRef.current = agent.setPendingForkContext;
	const restartSessionRef = useRef(agent.restartSession);
	restartSessionRef.current = agent.restartSession;
	const invalidateHistoryRef = useRef(sessionHistory.invalidateCache);
	invalidateHistoryRef.current = sessionHistory.invalidateCache;
	// Tracks whether we've already re-spawned the agent to match a saved
	// conversation before restoring it (prevents a restart loop).
	const persistRestartedRef = useRef(false);
	// Gate the mount-init session-creation effect: run on first mount, then
	// re-run ONLY when an explicit directive (embedded config pin or the
	// view state's initialAgentId) names a different agent than the last
	// launch. The sidebar mounts after Obsidian delivers its view state
	// (ChatView.renderPanel), so initialAgentId is normally static — but a
	// late setState after the fallback mount can still change it, and the
	// guard must keep ignoring agentCwd-driven agent.createSession reference
	// churn (the persist-restore re-spawn race). A bare run-once boolean
	// would break the late-setState path.
	const hasInitializedRef = useRef(false);
	const lastInitAgentRef = useRef<string | undefined>(undefined);

	// ============================================================
	// Refs
	// ============================================================
	const terminalClientRef = useRef<AcpClient>(acpClient);

	// ============================================================
	// Computed Values
	// ============================================================
	const activeAgentLabel = useMemo(() => {
		const activeId = session.agentId;
		if (PRESET_AGENTS.some((def) => def.presetId === activeId)) {
			const preset = settings.presetAgents[activeId];
			if (preset) {
				return preset.displayName || preset.id;
			}
		}
		const custom = settings.customAgents.find(
			(agent) => agent.id === activeId,
		);
		return custom?.displayName || custom?.id || activeId;
	}, [session.agentId, settings.presetAgents, settings.customAgents]);

	const availableAgents = useMemo(() => {
		return plugin.getAvailableAgents();
		// Depend on just the agent identity fields (not the whole slice), so
		// unrelated slice changes (e.g. savedSessions on every turn save)
		// don't rebuild the header dropdown.
	}, [plugin, settings.presetAgents, settings.customAgents]);

	// ============================================================
	// Chat Actions
	// ============================================================
	const actions = useChatActions(
		plugin,
		agent,
		sessionHistory,
		suggestions,
		session,
		messages,
		settings,
		vaultPath,
		embeddedConfig?.persist ? embeddedConfig.id : undefined,
		() => queuedSendsRef.current.length > 0,
		attachActiveNote,
		handleClearSelectedSnippets,
	);

	const {
		handleSendMessage,
		handleStopGeneration,
		handleNewChat,
		handleExportChat,
		handleSwitchAgent,
		handleRestartAgent,
		handleSetMode,
		handleSetConfigOption,
		handleClearError,
		handleClearAgentUpdate,
		handleRestoredMessageConsumed,
		restoredMessage,
		agentUpdateNotification,
		setAgentUpdateNotification,
		autoExportIfEnabled,
	} = actions;

	const handleTraceVerbosityChange = useCallback(
		(value: TraceVerbosity) => {
			const snapshot = plugin.settingsService.getSnapshot();
			void plugin.settingsService.updateSettings({
				displaySettings: {
					...snapshot.displaySettings,
					traceVerbosity: value,
				},
			});
		},
		[plugin.settingsService],
	);

	const handleStreamResponsesDownwardsToggle = useCallback(() => {
		const snapshot = plugin.settingsService.getSnapshot();
		void plugin.settingsService.updateSettings({
			displaySettings: {
				...snapshot.displaySettings,
				streamResponsesDownwards:
					!snapshot.displaySettings.streamResponsesDownwards,
			},
		});
	}, [plugin.settingsService]);

	const { handleOpenHistory } = useHistoryModal(
		plugin,
		agent,
		sessionHistory,
		vaultPath,
		isSessionReady,
		settings.debugMode,
		setAgentCwd,
	);

	// ============================================================
	// Sidebar-specific: handleNewChat wrapper that persists agent ID
	// ============================================================
	const handleNewChatWithPersist = useCallback(
		async (requestedAgentId?: string) => {
			await handleNewChat(requestedAgentId);
			// Persist agent ID for this view (survives Obsidian restart)
			if (requestedAgentId) {
				onAgentIdChanged?.(requestedAgentId);
			}
		},
		[handleNewChat, onAgentIdChanged],
	);

	const composerFlushGates = useMemo(
		() => ({
			isSessionReady,
			isSending,
			isRestoringSession: sessionHistory.loading || forkSeeding,
			sessionState: session.state,
			hasActivePermission: agent.hasActivePermission,
			hasActiveElicitation: agent.hasActiveElicitation,
		}),
		[
			isSessionReady,
			isSending,
			sessionHistory.loading,
			forkSeeding,
			session.state,
			agent.hasActivePermission,
			agent.hasActiveElicitation,
		],
	);

	const enqueueOrSendComposerPayload = useCallback(
		async (
			text: string,
			files?: AttachedFile[],
			snippets?: SelectedChatSnippet[],
		): Promise<boolean> => {
			const result = resolveComposerSubmit(
				queuedSendsRef.current,
				text,
				files,
				composerFlushGates,
				snippets,
			);
			if (result.kind === "empty") return false;
			const sendNow =
				result.kind === "send" && !flushingQueuedSendRef.current;
			if (sendNow) {
				await handleSendMessage(
					result.item.text,
					result.item.files.length > 0
						? result.item.files
						: undefined,
					result.item.selectedSnippets,
				);
				return true;
			}
			setQueuedSends((queue) => {
				const next = enqueueComposerSend(queue, result.item);
				queuedSendsRef.current = next;
				return next;
			});
			return true;
		},
		[composerFlushGates, handleSendMessage],
	);
	const enqueueOrSendComposerPayloadRef = useRef(
		enqueueOrSendComposerPayload,
	);
	enqueueOrSendComposerPayloadRef.current = enqueueOrSendComposerPayload;

	const handleCancelQueuedSend = useCallback((id: string) => {
		rememberCancelledComposerSend(cancelledQueuedSendIdsRef.current, id);
		setQueuedSends((queue) => {
			const next = cancelComposerSend(queue, id);
			queuedSendsRef.current = next;
			return next;
		});
	}, []);

	// ============================================================
	// Sidebar-specific: Header Menu (Obsidian native Menu API)
	// ============================================================
	const handleOpenSettings = useCallback(() => {
		const appWithSettings = plugin.app as unknown as AppWithSettings;
		appWithSettings.setting.open();
		appWithSettings.setting.openTabById(plugin.manifest.id);
	}, [plugin]);

	const handleNewChatInDirectory = useCallback(
		async (directory: string) => {
			// Auto-export current chat before switching
			if (messages.length > 0) {
				await autoExportIfEnabled("newChat", messages, session);
			}
			agent.clearMessages();
			setAgentCwd(directory);
			await agent.restartSession(undefined, directory);
			sessionHistory.invalidateCache();
		},
		[
			messages,
			session,
			autoExportIfEnabled,
			agent.clearMessages,
			agent.restartSession,
			sessionHistory.invalidateCache,
		],
	);

	const handleForkFromMessage = useCallback(
		async (messageId: string) => {
			if (forkingFromMessageRef.current) return;
			const sliced = sliceMessagesThrough(messages, messageId);
			if (!sliced || sliced.length === 0) {
				new Notice("[Agent Client] Could not fork from this message");
				return;
			}
			if (!session.agentId) {
				new Notice("[Agent Client] Wait until the agent is connected");
				return;
			}

			forkingFromMessageRef.current = true;
			try {
				const sourceTitle = computeSessionTitle(
					session.sessionId,
					settings.savedSessions ?? [],
					messages,
				);
				let targetViewId: string | null = null;
				if (variant === "floating" && plugin.isFloatingChatEnabled()) {
					const container = plugin.openNewFloatingChat(
						true,
						undefined,
						session.agentId,
						{ initialCwd: agentCwd },
					);
					targetViewId = container?.viewId ?? null;
				} else {
					targetViewId = await plugin.openNewChatViewWithAgent(
						session.agentId,
						undefined,
						undefined,
						agentCwd,
					);
				}
				if (!targetViewId) {
					new Notice("[Agent Client] Failed to open a new chat");
					return;
				}
				plugin.deliverPendingFork(targetViewId, {
					messages: sliced,
					agentId: session.agentId,
					cwd: agentCwd,
					sourceTitle,
					throughMessageId: messageId,
				});
				new Notice(
					"[Agent Client] Opened a new chat from this message",
				);
			} catch (error) {
				new Notice(
					`[Agent Client] Failed to fork: ${extractErrorMessage(error)}`,
				);
				logger.error("Message fork error:", error);
			} finally {
				forkingFromMessageRef.current = false;
			}
		},
		[
			messages,
			session.agentId,
			session.sessionId,
			settings.savedSessions,
			variant,
			plugin,
			agentCwd,
			logger,
		],
	);

	const handleShowSidebarMenu = useCallback(
		(e: React.MouseEvent<HTMLDivElement>) => {
			const menu = new Menu();

			menu.addItem((item: MenuItem) => {
				item.setTitle("New chat")
					.setIcon("plus")
					.onClick(() => {
						void handleNewChatWithPersist();
					});
			});

			menu.addItem((item: MenuItem) => {
				item.setTitle("Session history")
					.setIcon("history")
					.onClick(() => {
						void handleOpenHistory();
					});
			});

			menu.addItem((item: MenuItem) => {
				item.setTitle("Export chat to Markdown")
					.setIcon("save")
					.onClick(() => {
						void handleExportChat();
					});
			});

			menu.addSeparator();

			// -- Actions section --
			addRenameSessionMenuItem(
				menu,
				plugin,
				session.sessionId,
				plugin.settingsService
					.getSavedSessions()
					.find((s) => s.sessionId === session.sessionId)?.title ??
					"New session",
			);

			addPinSessionMenuItem(menu, plugin, session.sessionId, {
				agentId: session.agentId,
				cwd: agentCwd,
			});

			menu.addItem((item: MenuItem) => {
				item.setTitle("Open new view")
					.setIcon("copy-plus")
					.onClick(() => {
						void plugin.openNewChatViewWithAgent(
							getDefaultAgentId(plugin.settings),
						);
					});
			});

			if (plugin.isFloatingChatEnabled()) {
				menu.addItem((item: MenuItem) => {
					item.setTitle("Float this chat")
						.setIcon("app-window")
						.onClick(() => {
							void plugin.floatChat(viewId);
						});
				});
			}

			menu.addItem((item: MenuItem) => {
				item.setTitle("Restart agent")
					.setIcon("refresh-cw")
					.onClick(() => {
						void handleRestartAgent();
					});
			});

			menu.addItem((item: MenuItem) => {
				item.setTitle("New chat in directory...")
					.setIcon("folder-open")
					.onClick(() => {
						const modal = new ChangeDirectoryModal(
							plugin.app,
							agentCwd,
							(directory) => {
								void handleNewChatInDirectory(directory);
							},
						);
						modal.open();
					});
			});

			menu.addItem((item: MenuItem) => {
				item.setTitle("Open session manager")
					.setIcon("layout-list")
					.onClick(() => {
						void plugin.activateSessionManager();
					});
			});

			menu.addSeparator();

			menu.addItem((item: MenuItem) => {
				item.setTitle("Plugin settings")
					.setIcon("settings")
					.onClick(() => {
						handleOpenSettings();
					});
			});

			menu.showAtMouseEvent(e.nativeEvent);
		},
		[
			session.sessionId,
			session.agentId,
			handleNewChatWithPersist,
			handleOpenHistory,
			handleExportChat,
			plugin,
			handleRestartAgent,
			agentCwd,
			handleNewChatInDirectory,
			handleOpenSettings,
			viewId,
		],
	);

	const handleShowFloatingMenu = useCallback(
		(e: React.MouseEvent<HTMLElement>) => {
			const menu = new Menu();

			menu.addItem((item: MenuItem) => {
				item.setTitle("New chat")
					.setIcon("plus")
					.onClick(() => {
						void handleNewChat();
					});
			});

			menu.addItem((item: MenuItem) => {
				item.setTitle("Session history")
					.setIcon("history")
					.onClick(() => {
						void handleOpenHistory();
					});
			});

			menu.addItem((item: MenuItem) => {
				item.setTitle("Export chat to Markdown")
					.setIcon("save")
					.onClick(() => {
						void handleExportChat();
					});
			});

			menu.addSeparator();

			addRenameSessionMenuItem(
				menu,
				plugin,
				session.sessionId,
				plugin.settingsService
					.getSavedSessions()
					.find((s) => s.sessionId === session.sessionId)?.title ??
					"New session",
			);

			addPinSessionMenuItem(menu, plugin, session.sessionId, {
				agentId: session.agentId,
				cwd: agentCwd,
			});

			if (onOpenNewWindow) {
				menu.addItem((item: MenuItem) => {
					item.setTitle("Open new floating chat")
						.setIcon("copy-plus")
						.onClick(() => {
							onOpenNewWindow();
						});
				});
			}

			menu.addItem((item: MenuItem) => {
				item.setTitle("Dock this chat")
					.setIcon("panel-right")
					.onClick(() => {
						void plugin.dockChat(viewId);
					});
			});

			if (onDockAllTabs) {
				menu.addItem((item: MenuItem) => {
					item.setTitle("Dock all tabs")
						.setIcon("columns")
						.onClick(() => {
							onDockAllTabs();
						});
				});
			}

			menu.addItem((item: MenuItem) => {
				item.setTitle("Restart agent")
					.setIcon("refresh-cw")
					.onClick(() => {
						void handleRestartAgent();
					});
			});

			menu.addItem((item: MenuItem) => {
				item.setTitle("New chat in directory...")
					.setIcon("folder-open")
					.onClick(() => {
						const modal = new ChangeDirectoryModal(
							plugin.app,
							agentCwd,
							(directory) => {
								void handleNewChatInDirectory(directory);
							},
						);
						modal.open();
					});
			});

			menu.addItem((item: MenuItem) => {
				item.setTitle("Open session manager")
					.setIcon("layout-list")
					.onClick(() => {
						void plugin.activateSessionManager();
					});
			});

			menu.addSeparator();

			menu.addItem((item: MenuItem) => {
				item.setTitle("Plugin settings")
					.setIcon("settings")
					.onClick(() => {
						handleOpenSettings();
					});
			});

			menu.showAtMouseEvent(e.nativeEvent);
		},
		[
			handleNewChat,
			handleOpenHistory,
			handleExportChat,
			onOpenNewWindow,
			onDockAllTabs,
			handleRestartAgent,
			agentCwd,
			handleNewChatInDirectory,
			handleOpenSettings,
			session.sessionId,
			session.agentId,
			plugin,
			agentCwd,
			viewId,
		],
	);

	useEffect(() => {
		if (!floatingWindowControlsInTabBar) return;
		onRegisterShowMenu?.(handleShowFloatingMenu);
		return () => {
			onRegisterShowMenu?.(null);
		};
	}, [
		floatingWindowControlsInTabBar,
		handleShowFloatingMenu,
		onRegisterShowMenu,
	]);

	// ============================================================
	// viewHost creation for child components
	// ============================================================
	// Track registered listeners for cleanup (floating variant)
	const registeredListenersRef = useRef<
		{
			target: Window | Document | HTMLElement;
			type: string;
			callback: EventListenerOrEventListenerObject;
		}[]
	>([]);

	const viewHost: IChatViewHost = useMemo(() => {
		// Sidebar: use the provided viewHost from the ChatView class
		if (viewHostProp) {
			return viewHostProp;
		}
		// Floating: create a shim with listener tracking
		return {
			app: plugin.app,
			registerDomEvent: (
				target: Window | Document | HTMLElement,
				type: string,
				callback: EventListenerOrEventListenerObject,
			) => {
				target.addEventListener(type, callback);
				registeredListenersRef.current.push({ target, type, callback });
			},
		};
	}, [viewHostProp, plugin.app]);

	// Cleanup registered listeners on unmount (floating variant)
	useEffect(() => {
		return () => {
			for (const {
				target,
				type,
				callback,
			} of registeredListenersRef.current) {
				target.removeEventListener(type, callback);
			}
			registeredListenersRef.current = [];
		};
	}, []);

	// ============================================================
	// Effects - Session Lifecycle
	// ============================================================
	// Initialize session on mount
	useEffect(() => {
		if (adoptedPlacement) {
			releasePlacementHandoff(adoptedPlacement.sourceViewId);
		}
	}, [adoptedPlacement]);

	useEffect(() => {
		// Only an explicit directive — the embedded config pin or the view
		// state's initialAgentId — may re-run init after mount, and only
		// when it names a different agent than the one this effect last
		// launched. The ambient default is resolved once, at launch; it must
		// NOT be re-resolved for the comparison, or a settings change (new
		// or disabled default agent) would turn an unrelated effect re-run —
		// agentCwd churn from restoring a session in another directory —
		// into a rogue createSession that kills the live session. The
		// directive comparison still covers the fallback-mount path: a late
		// setState delivering the id the default already resolved to
		// compares equal to lastInitAgentRef and is skipped.
		if (reuseLiveClient) {
			if (!hasInitializedRef.current) {
				hasInitializedRef.current = true;
				lastInitAgentRef.current =
					adoptedPlacement?.session.agentId ?? "";
			}
			return;
		}
		const directive = config?.agent || initialAgentId;
		if (
			hasInitializedRef.current &&
			(!directive || directive === lastInitAgentRef.current)
		) {
			return;
		}
		const resolvedAgent =
			directive ||
			getDefaultAgentId(plugin.settingsService.getSnapshot());
		hasInitializedRef.current = true;
		lastInitAgentRef.current = resolvedAgent;
		logger.log("[Debug] Starting connection setup via useSession...");
		void agent.createSession(resolvedAgent);
	}, [
		agent.createSession,
		config?.agent,
		initialAgentId,
		reuseLiveClient,
		adoptedPlacement?.session.agentId,
	]);

	useEffect(() => {
		if (variant !== "embedded") return;
		if (!embeddedConfig?.persist || !embeddedConfig.id) return;
		if (!isSessionReady || !session.sessionId || !session.agentId) return;
		if (persistRestoreAttemptedRef.current) return;

		// Resolve by the device-neutral embedId ALONE — not filtered by the
		// current agent/cwd — so an unpinned block that switched agents, or one
		// whose conversation lives under a custom "New chat in directory…" cwd,
		// still finds its last session (#5, #11).
		const savedSession = plugin.settingsService.getSavedSessionByEmbedId(
			embeddedConfig.id,
		);
		if (!savedSession || savedSession.sessionId === session.sessionId) {
			persistRestoreAttemptedRef.current = true;
			return;
		}

		// restoreSession loads against the CURRENT agent process and cannot
		// switch agents (loadSession/resumeSession run on the live connection).
		// If the saved conversation used a different agent, re-spawn under it
		// first (adopting its cwd), then let this effect re-run to perform the
		// load. setAgentCwd is safe here because the mount-init effect is
		// guarded to run once (hasInitializedRef).
		const restorePlan = planHistoryRestore(savedSession, session.agentId);
		if (
			restorePlan.action === "restart-then-restore" &&
			!persistRestartedRef.current
		) {
			persistRestartedRef.current = true;
			setAgentCwd(savedSession.cwd);
			void agent.restartSession(restorePlan.agentId, restorePlan.cwd);
			return;
		}

		if (!sessionHistory.canRestore) {
			persistRestoreAttemptedRef.current = true;
			return;
		}

		persistRestoreAttemptedRef.current = true;
		// Align agentCwd with the restored conversation so the cwd banner and
		// later first-message saves reflect its real directory (restoreSession
		// itself does not touch agentCwd). Safe under the mount-init guard.
		setAgentCwd(savedSession.cwd);
		void sessionHistory.restoreSession(
			savedSession.sessionId,
			savedSession.cwd,
		);
	}, [
		variant,
		embeddedConfig?.persist,
		embeddedConfig?.id,
		isSessionReady,
		session.sessionId,
		session.agentId,
		sessionHistory.canRestore,
		sessionHistory.restoreSession,
		plugin.settingsService,
		agent.restartSession,
	]);

	useEffect(() => {
		if (!initialRestoreSessionId) return;
		if (!session.agentId) return;
		if (session.state === "initializing") return;
		// Pinned cold-open must restore local transcript even when spawn fails
		// (no live sessionId yet). Normal path waits for ready.
		const connectSettled = isSessionReady || session.state === "error";
		if (!connectSettled) return;
		if (pinRestoreAttemptedRef.current) return;

		const savedSession = plugin.settingsService
			.getSavedSessions()
			.find((s) => s.sessionId === initialRestoreSessionId);
		if (
			!savedSession ||
			(isSessionReady &&
				session.sessionId &&
				savedSession.sessionId === session.sessionId)
		) {
			pinRestoreAttemptedRef.current = true;
			return;
		}

		const restorePlan = planHistoryRestore(savedSession, session.agentId);
		if (
			restorePlan.action === "restart-then-restore" &&
			!pinRestartedRef.current
		) {
			pinRestartedRef.current = true;
			setAgentCwd(savedSession.cwd);
			void agent.restartSession(restorePlan.agentId, restorePlan.cwd);
			return;
		}

		pinRestoreAttemptedRef.current = true;
		setAgentCwd(savedSession.cwd);
		void sessionHistory.restoreSession(
			savedSession.sessionId,
			savedSession.cwd,
		);
	}, [
		initialRestoreSessionId,
		isSessionReady,
		session.sessionId,
		session.agentId,
		session.state,
		sessionHistory.restoreSession,
		plugin.settingsService,
		agent.restartSession,
	]);

	useEffect(() => {
		const payload = pendingForkPayloadRef.current;
		if (!payload) {
			if (forkSeeding) setForkSeeding(false);
			return;
		}

		// Render the sliced transcript and arm fork context immediately rather
		// than waiting for the new ACP process to finish booting.
		if (!forkAppliedRef.current) {
			setMessagesFromLocalRef.current(payload.messages);
			setPendingForkContextRef.current(true);
			forkAppliedRef.current = true;
		}

		const needsCwdRestart = Boolean(
			payload.cwd &&
				!isSameDirectory(payload.cwd, agentCwd) &&
				!forkRestartedRef.current,
		);
		if (!needsCwdRestart && forkSeeding) {
			setForkSeeding(false);
		}

		if (session.state === "initializing") return;
		const connectSettled = isSessionReady || session.state === "error";
		if (!connectSettled) return;

		if (needsCwdRestart && isSessionReady) {
			forkRestartedRef.current = true;
			setAgentCwd(payload.cwd);
			void restartSessionRef.current(payload.agentId, payload.cwd);
			return;
		}

		if (
			!forkSavedRef.current &&
			session.sessionId &&
			(session.agentId || payload.agentId)
		) {
			forkSavedRef.current = true;
			const now = new Date().toISOString();
			const agentId = session.agentId || payload.agentId;
			const sessionId = session.sessionId;
			void plugin.settingsService
				.saveSession({
					sessionId,
					agentId,
					cwd: payload.cwd,
					title: forkSessionTitle(payload.sourceTitle),
					createdAt: now,
					updatedAt: now,
					pendingForkContext: true,
				})
				.then(() => {
					void plugin.settingsService.saveSessionMessages(
						sessionId,
						agentId,
						payload.messages,
					);
					invalidateHistoryRef.current();
				});
		}

		if (forkSeeding) setForkSeeding(false);
	}, [
		forkSeeding,
		isSessionReady,
		session.state,
		session.sessionId,
		session.agentId,
		agentCwd,
		plugin.settingsService,
	]);

	// Apply configured model (a select config option with category "model")
	// when session is ready.
	useEffect(() => {
		if (!config?.model || !isSessionReady) return;

		if (session.configOptions) {
			const modelOption = session.configOptions.find(
				(o) => o.category === "model",
			);
			if (
				modelOption &&
				modelOption.type === "select" &&
				modelOption.currentValue !== config.model
			) {
				const valueExists = flattenConfigSelectOptions(
					modelOption.options,
				).some((o) => o.value === config.model);
				if (valueExists) {
					logger.log(
						"[ChatPanel] Applying configured model via configOptions:",
						config.model,
					);
					void agent.setConfigOption(modelOption.id, config.model);
				}
			}
		}
	}, [
		config?.model,
		isSessionReady,
		session.configOptions,
		agent.setConfigOption,
		logger,
	]);

	// Refs for cleanup (to access latest values in cleanup function)
	const messagesRef = useRef(messages);
	const sessionRef = useRef(session);
	const autoExportRef = useRef(autoExportIfEnabled);
	const closeSessionRef = useRef(agent.closeSession);
	const saveSessionMessagesRef = useRef(sessionHistory.saveSessionMessages);
	// True once the user has actually run a turn in THIS session. The
	// trailing-chunk re-save and close-time flush are armed only after a real
	// turn, so messages that were merely loaded/replayed are never re-saved
	// (which would bump updatedAt and corrupt "last used" ordering). (#320 review)
	const sentThisSessionRef = useRef(false);
	// Reference identity of the messages array last persisted to disk. Used to
	// de-duplicate the turn-end save, the trailing-chunk re-save, and the
	// close-time flush.
	const lastSavedMessagesRef = useRef<ChatMessage[] | null>(null);
	messagesRef.current = messages;
	sessionRef.current = session;
	autoExportRef.current = autoExportIfEnabled;
	closeSessionRef.current = agent.closeSession;
	saveSessionMessagesRef.current = sessionHistory.saveSessionMessages;

	// Cleanup on unmount only - auto-export and close session
	const preserveOnUnmountRef = useRef(false);
	const agentCwdRef = useRef(agentCwd);
	agentCwdRef.current = agentCwd;
	const queuedSendsSnapshotRef = useRef(queuedSends);
	queuedSendsSnapshotRef.current = queuedSends;

	useEffect(() => {
		return () => {
			if (preserveOnUnmountRef.current) {
				logger.log(
					"[ChatPanel] Handoff: keeping the live session connected",
				);
				return;
			}
			logger.log("[ChatPanel] Cleanup: auto-export and close session");
			// Flush trailing-chunk content the debounced save may not have
			// persisted yet (view closed within the debounce window). Only when a
			// real turn ran this session and there is unsaved content. (#320 review)
			const latest = messagesRef.current;
			const sid = sessionRef.current.sessionId;
			if (
				sentThisSessionRef.current &&
				sid &&
				latest.length > 0 &&
				lastSavedMessagesRef.current !== latest
			) {
				saveSessionMessagesRef.current(sid, latest);
			}
			void (async () => {
				await autoExportRef.current(
					"closeChat",
					latest,
					sessionRef.current,
				);
				await closeSessionRef.current();
			})();
		};
	}, [logger]);

	// ============================================================
	// Effects - Update Check
	// ============================================================
	useEffect(() => {
		plugin
			.checkForUpdates()
			.then(setIsUpdateAvailable)
			.catch((error) => {
				logger.error("Failed to check for updates:", error);
			});
	}, [plugin, logger]);

	// ============================================================
	// Effects - Agent Update Check
	// ============================================================
	useEffect(() => {
		if (!isSessionReady || (!session.agentId && !session.agentInfo?.name)) {
			return;
		}

		const agentSettings = session.agentId
			? findAgentSettings(plugin.settings, session.agentId)
			: null;

		checkAgentUpdate({
			agentId: session.agentId || undefined,
			name: session.agentInfo?.name,
			version: session.agentInfo?.version,
			command: agentSettings?.command,
			args: agentSettings?.args,
			wslMode: plugin.settings.windowsWslMode,
			wslDistribution: plugin.settings.windowsWslDistribution,
		})
			.then(setAgentUpdateNotification)
			.catch((error) => {
				logger.error("Failed to check agent update:", error);
			});
	}, [isSessionReady, session.agentId, session.agentInfo, plugin, logger]);

	// ============================================================
	// Effects - Save Session Messages on Turn End
	// ============================================================
	const prevIsSendingRef = useRef<boolean>(false);

	// Re-loading/switching sessions disarms the trailing-chunk save & flush, so
	// freshly loaded/replayed messages are never re-saved (which would bump
	// updatedAt and corrupt "last used" ordering). (#320 review)
	useEffect(() => {
		// A live dock/float already has a transcript. Keep the trailing save
		// armed so quitting before the next turn still writes it. A plain
		// load/replay must stay disarmed so it does not bump "last used".
		if (
			reuseLiveClient &&
			adoptedPlacement &&
			adoptedPlacement.messages.length > 0
		) {
			sentThisSessionRef.current = true;
			return;
		}
		sentThisSessionRef.current = false;
	}, [session.sessionId, reuseLiveClient, adoptedPlacement]);

	const pendingCompletionNotifyRef = useRef(false);

	useEffect(() => {
		const wasSending = prevIsSendingRef.current;
		prevIsSendingRef.current = isSending;

		if (isSending) {
			pendingCompletionNotifyRef.current = false;
			return;
		}

		// Save when turn ends (isSending: true -> false) and has messages
		if (
			wasSending &&
			!isSending &&
			session.sessionId &&
			messages.length > 0
		) {
			sentThisSessionRef.current = true;
			lastSavedMessagesRef.current = messages;
			sessionHistory.saveSessionMessages(session.sessionId, messages);
			logger.log(
				`[ChatPanel] Session messages saved: ${session.sessionId}`,
			);

			// System notification on response completion (defer while a live
			// subagent in this turn is still running).
			const subagentStillActive =
				hasActiveSubagentRef.current ||
				hasActiveSubagentInLatestTurn(messages);
			if (subagentStillActive) {
				pendingCompletionNotifyRef.current = true;
			} else {
				if (
					settings.enableSystemNotifications &&
					!activeDocument.hasFocus()
				) {
					new Notification("Agent Client", {
						body: `${activeAgentLabel} has completed the response.`,
					});
				}

				// Mark the finished turn unread unless this view is already the
				// active chat in an OS-focused window. Focusing the view (or
				// opening it) clears the flag again.
				const registry = plugin.viewRegistry;
				const isActiveAndForeground =
					registry.getFocusedId() === viewId &&
					activeDocument.hasFocus();
				if (!isActiveAndForeground) {
					registry.markUnread(viewId);
				}
			}
		}
	}, [
		isSending,
		session.sessionId,
		messages,
		sessionHistory.saveSessionMessages,
		settings.enableSystemNotifications,
		activeAgentLabel,
		plugin.viewRegistry,
		viewId,
		logger,
	]);

	// Flush deferred turn-completion notification / unread mark once a live
	// post-end_turn subagent finishes.
	useEffect(() => {
		if (
			!pendingCompletionNotifyRef.current ||
			isSending ||
			agent.hasActiveSubagent
		) {
			return;
		}
		pendingCompletionNotifyRef.current = false;
		if (!session.sessionId || messages.length === 0) return;

		if (settings.enableSystemNotifications && !activeDocument.hasFocus()) {
			new Notification("Agent Client", {
				body: `${activeAgentLabel} has completed the response.`,
			});
		}
		const registry = plugin.viewRegistry;
		const isActiveAndForeground =
			registry.getFocusedId() === viewId && activeDocument.hasFocus();
		if (!isActiveAndForeground) {
			registry.markUnread(viewId);
		}
	}, [
		agent.hasActiveSubagent,
		isSending,
		session.sessionId,
		messages.length,
		settings.enableSystemNotifications,
		activeAgentLabel,
		plugin.viewRegistry,
		viewId,
	]);

	// Some agents (e.g. OpenCode) emit trailing message chunks *after* end_turn,
	// so the turn-end save above runs before they arrive and the persisted copy
	// is truncated. Re-save when messages change while idle, debounced so rapid
	// trailing updates coalesce into a single write (avoids racing the file). (#320)
	useEffect(() => {
		const sessionId = session.sessionId;
		if (isSending || !sessionId || messages.length === 0) return;
		if (!sentThisSessionRef.current) return;
		if (lastSavedMessagesRef.current === messages) return;
		const timer = window.setTimeout(() => {
			lastSavedMessagesRef.current = messages;
			sessionHistory.saveSessionMessages(sessionId, messages);
		}, TRAILING_SAVE_DEBOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [
		isSending,
		session.sessionId,
		messages,
		sessionHistory.saveSessionMessages,
	]);

	// ============================================================
	// Effects - Notify ViewRegistry of State Changes
	// ============================================================
	// `hasMessages` flips false → true on first message and then stays stable
	// for the rest of the conversation. The Session Manager's title and
	// status only depend on this boolean transition, not on per-chunk growth,
	// so we avoid notifying on every streamed token.
	const hasMessages = messages.length > 0;
	useEffect(() => {
		plugin.viewRegistry.notifyChange();
	}, [
		plugin.viewRegistry,
		session.state,
		session.sessionId,
		isSending,
		agent.hasActiveSubagent,
		agent.hasActivePermission,
		agent.hasActiveElicitation,
		sessionHistory.loading,
		hasMessages,
	]);

	// ============================================================
	// Effects - Notify Sidebar Container of Session Title Changes
	// ============================================================
	const sessionTitle = useMemo(
		() =>
			computeSessionTitle(
				session.sessionId,
				settings.savedSessions ?? [],
				messages,
			),
		[session.sessionId, settings.savedSessions, messages],
	);
	const onSessionTitleChangedRef = useRef(onSessionTitleChanged);
	onSessionTitleChangedRef.current = onSessionTitleChanged;
	// Fires on initial mount + every sessionTitle change so the tab reflects the current title.
	useEffect(() => {
		onSessionTitleChangedRef.current?.();
	}, [sessionTitle]);

	// ============================================================
	// Effects - System Notification on Permission / Question Request
	// ============================================================
	const prevHasActivePermissionRef = useRef<boolean>(false);
	const prevHasActiveElicitationRef = useRef<boolean>(false);

	useEffect(() => {
		const wasActive = prevHasActivePermissionRef.current;
		prevHasActivePermissionRef.current = agent.hasActivePermission;

		// Notify when permission transitions from inactive to active
		if (
			!wasActive &&
			agent.hasActivePermission &&
			settings.enableSystemNotifications &&
			!activeDocument.hasFocus()
		) {
			new Notification("Agent Client", {
				body: `${activeAgentLabel} is requesting permission.`,
			});
		}
	}, [
		agent.hasActivePermission,
		settings.enableSystemNotifications,
		activeAgentLabel,
	]);

	useEffect(() => {
		const wasActive = prevHasActiveElicitationRef.current;
		prevHasActiveElicitationRef.current = agent.hasActiveElicitation;

		if (
			!wasActive &&
			agent.hasActiveElicitation &&
			settings.enableSystemNotifications &&
			!activeDocument.hasFocus()
		) {
			new Notification("Agent Client", {
				body: `${activeAgentLabel} has a question.`,
			});
		}
	}, [
		agent.hasActiveElicitation,
		settings.enableSystemNotifications,
		activeAgentLabel,
	]);

	// ============================================================
	// Effects - Auto-mention Active Note Tracking
	// ============================================================
	useEffect(() => {
		let isMounted = true;

		const refreshActiveNote = async () => {
			if (!isMounted) return;
			await suggestions.mentions.updateActiveNote();
		};

		const unsubscribe = vaultService.subscribeSelectionChanges(() => {
			void refreshActiveNote();
		});

		void refreshActiveNote();

		return () => {
			isMounted = false;
			unsubscribe();
		};
	}, [suggestions.mentions.updateActiveNote, vaultService]);

	// ============================================================
	// Effects - Workspace Events (Hotkeys)
	// ============================================================

	// Refs for workspace event handlers (avoids re-registering on every render)
	const handleNewChatWithPersistRef = useRef(handleNewChatWithPersist);
	const handleNewChatRef = useRef(handleNewChat);
	const approveActivePermissionRef = useRef(agent.approveActivePermission);
	const rejectActivePermissionRef = useRef(agent.rejectActivePermission);
	const handleStopGenerationRef = useRef(handleStopGeneration);
	const handleExportChatRef = useRef(handleExportChat);
	const handleSetModeRef = useRef(handleSetMode);
	const handleSetConfigOptionRef = useRef(handleSetConfigOption);
	const sessionModesRef = useRef(session.modes);
	const sessionConfigOptionsRef = useRef(session.configOptions);
	const modelPickerHandleRef = useRef<ModelPickerHandle | null>(null);
	const attachActiveNoteRef = useRef(attachActiveNote);
	const setActiveNoteOverrideRef = useRef(
		suggestions.mentions.setActiveNoteOverride,
	);
	handleNewChatWithPersistRef.current = handleNewChatWithPersist;
	handleNewChatRef.current = handleNewChat;
	approveActivePermissionRef.current = agent.approveActivePermission;
	rejectActivePermissionRef.current = agent.rejectActivePermission;
	handleStopGenerationRef.current = handleStopGeneration;
	handleExportChatRef.current = handleExportChat;
	handleSetModeRef.current = handleSetMode;
	handleSetConfigOptionRef.current = handleSetConfigOption;
	sessionModesRef.current = session.modes;
	sessionConfigOptionsRef.current = session.configOptions;
	attachActiveNoteRef.current = attachActiveNote;
	setActiveNoteOverrideRef.current =
		suggestions.mentions.setActiveNoteOverride;

	const captureCurrentChatSelection = useCallback((): boolean => {
		const msgContainer = messageListContainerRef.current;
		if (!msgContainer) return false;
		const doc = msgContainer.ownerDocument ?? document;
		const selection = doc.getSelection();
		const snippet = extractSelectionSnippet(selection, msgContainer);
		if (!snippet) return false;
		handleAddSelectionSnippet(snippet);
		selection?.removeAllRanges();
		const chatRoot = containerElProp ?? containerRef.current;
		const textarea = chatRoot?.querySelector<HTMLTextAreaElement>(
			".agent-client-chat-input-textarea",
		);
		textarea?.focus();
		return true;
	}, [handleAddSelectionSnippet, containerElProp]);
	const captureCurrentChatSelectionRef = useRef(
		captureCurrentChatSelection,
	);
	captureCurrentChatSelectionRef.current = captureCurrentChatSelection;

	useEffect(() => {
		const workspace = plugin.app.workspace;
		const ws = workspace as unknown as {
			on: (
				name: string,
				callback: (...args: never[]) => void,
			) => ReturnType<typeof workspace.on>;
		};

		const refs = [
			// Toggle active-note context: remove if attached, force attach if not
			ws.on(
				"agent-client:toggle-auto-mention",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					setActiveNoteOverrideRef.current(
						attachActiveNoteRef.current ? "remove" : "attach",
					);
				},
			),

			// New chat requested (from "New chat" or "Switch agent to" commands)
			ws.on(
				"agent-client:new-chat-requested",
				(targetViewId?: string, agentId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					if (variant === "sidebar") {
						void handleNewChatWithPersistRef.current(agentId);
					} else {
						void handleNewChatRef.current(agentId);
					}
				},
			),

			// Approve active permission
			ws.on(
				"agent-client:approve-active-permission",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					void (async () => {
						const success =
							await approveActivePermissionRef.current();
						if (!success) {
							new Notice(
								"[Agent Client] No active permission request",
							);
						}
					})();
				},
			),

			// Reject active permission
			ws.on(
				"agent-client:reject-active-permission",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					void (async () => {
						const success =
							await rejectActivePermissionRef.current();
						if (!success) {
							new Notice(
								"[Agent Client] No active permission request",
							);
						}
					})();
				},
			),

			// Cancel current message
			ws.on("agent-client:cancel-message", (targetViewId?: string) => {
				if (targetViewId && targetViewId !== viewId) return;
				void handleStopGenerationRef.current();
			}),

			// Export chat
			ws.on("agent-client:export-chat", (targetViewId?: string) => {
				if (targetViewId && targetViewId !== viewId) return;
				void handleExportChatRef.current();
			}),

			ws.on(
				"agent-client:cycle-session-mode",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					void applySessionModeCommand(plugin, "cycle", {
						modes: sessionModesRef.current,
						configOptions: sessionConfigOptionsRef.current,
						setMode: handleSetModeRef.current,
						setConfigOption: handleSetConfigOptionRef.current,
					});
				},
			),

			ws.on(
				"agent-client:switch-session-mode",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					void applySessionModeCommand(plugin, "switch", {
						modes: sessionModesRef.current,
						configOptions: sessionConfigOptionsRef.current,
						setMode: handleSetModeRef.current,
						setConfigOption: handleSetConfigOptionRef.current,
					});
				},
			),

			ws.on(
				"agent-client:add-selection-to-context",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					captureCurrentChatSelectionRef.current();
				},
			),

			ws.on(
				"agent-client:select-model-effort",
				(targetViewId?: string) => {
					if (targetViewId && targetViewId !== viewId) return;
					if (modelPickerHandleRef.current) {
						modelPickerHandleRef.current.toggleFromHotkey();
					} else {
						new Notice(
							"This agent does not expose model or effort choices.",
						);
					}
				},
			),
		];

		return () => {
			for (const ref of refs) {
				workspace.offref(ref);
			}
		};
	}, [plugin.app.workspace, plugin.lastActiveChatViewId, viewId, variant]);

	// Deterministic prompt delivery: register a handler the plugin invokes
	// directly (or that drains a queued prompt) instead of a timed workspace
	// broadcast. setInputValue / enqueueOrSendComposerPayloadRef are stable,
	// so [plugin, viewId] deps suffice.
	useEffect(() => {
		return plugin.registerPendingForkHandler(viewId, (payload) => {
			pendingForkPayloadRef.current = payload;
			forkAppliedRef.current = true;
			forkSavedRef.current = false;
			forkRestartedRef.current = false;
			setMessagesFromLocalRef.current(payload.messages);
			setPendingForkContextRef.current(true);
			setForkSeeding(true);
		});
	}, [plugin, viewId]);

	useEffect(() => {
		return plugin.registerPendingPromptHandler(
			viewId,
			(prompt, autoSend) => {
				if (typeof prompt !== "string" || prompt.length === 0) return;
				// Injected prompts are a fresh message — don't carry over any
				// attachments already staged in this panel (#341/#6).
				setAttachedFiles([]);
				setSelectedSnippets([]);
				if (autoSend) {
					setInputValue("");
					void enqueueOrSendComposerPayloadRef.current(prompt);
					return;
				}
				setInputValue(prompt);
			},
		);
	}, [plugin, viewId]);

	// ============================================================
	// Effects - Drain queued composer sends when session becomes ready
	// ============================================================
	useEffect(() => {
		if (flushingQueuedSendRef.current) return;
		const taken = takeFlushableComposerSend(
			queuedSends,
			composerFlushGates,
		);
		if (!taken) return;

		const itemId = taken.item.id;
		if (
			wasComposerSendCancelled(cancelledQueuedSendIdsRef.current, itemId)
		) {
			forgetCancelledComposerSend(
				cancelledQueuedSendIdsRef.current,
				itemId,
			);
			setQueuedSends((queue) => {
				const next = cancelComposerSend(queue, itemId);
				queuedSendsRef.current = next;
				return next;
			});
			return;
		}

		// Keep the chip until send is committed so X still wins a same-tick
		// drain (cancel after take used to be a no-op).
		flushingQueuedSendRef.current = true;
		let cancelled = false;
		void (async () => {
			await Promise.resolve();
			if (
				wasComposerSendCancelled(
					cancelledQueuedSendIdsRef.current,
					itemId,
				)
			) {
				cancelled = true;
				forgetCancelledComposerSend(
					cancelledQueuedSendIdsRef.current,
					itemId,
				);
				setQueuedSends((queue) => {
					const next = cancelComposerSend(queue, itemId);
					queuedSendsRef.current = next;
					return next;
				});
				flushingQueuedSendRef.current = false;
				return;
			}

			setQueuedSends((queue) => {
				const next = cancelComposerSend(queue, itemId);
				queuedSendsRef.current = next;
				return next;
			});
			try {
				await handleSendMessage(
					taken.item.text,
					taken.item.files.length > 0 ? taken.item.files : undefined,
					taken.item.selectedSnippets,
				);
			} finally {
				if (!cancelled) {
					flushingQueuedSendRef.current = false;
				}
			}
		})();
	}, [queuedSends, composerFlushGates, handleSendMessage]);

	// ============================================================
	// Effects - Focus Tracking
	// ============================================================
	const containerRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const handleFocus = () => {
			plugin.setLastActiveChatViewId(viewId);
			void refreshLocalSlashCommands();
		};

		const handleContainerKeyDown = (e: KeyboardEvent) => {
			if (
				(e.metaKey || e.ctrlKey) &&
				e.shiftKey &&
				!e.altKey &&
				e.key.toLowerCase() === "l"
			) {
				if (captureCurrentChatSelectionRef.current()) {
					e.preventDefault();
					e.stopPropagation();
				}
			}
		};

		const container = containerElProp ?? containerRef.current;
		if (!container) return;

		container.addEventListener("focus", handleFocus, true);
		container.addEventListener("click", handleFocus);
		container.addEventListener("keydown", handleContainerKeyDown);

		// Set as active on mount (first opened view becomes active)
		plugin.setLastActiveChatViewId(viewId);

		return () => {
			container.removeEventListener("focus", handleFocus, true);
			container.removeEventListener("click", handleFocus);
			container.removeEventListener("keydown", handleContainerKeyDown);
		};
	}, [plugin, viewId, containerElProp, refreshLocalSlashCommands]);

	// ============================================================
	// Callback Registration for IChatViewContainer
	// ============================================================
	// Use refs so callbacks always access latest values
	const inputValueRef = useRef(inputValue);
	const attachedFilesRef = useRef(attachedFiles);
	const isSendingRef = useRef(isSending);
	const sessionStateRef = useRef(session.state);
	const sessionIdRef = useRef(session.sessionId);
	const hasActivePermissionRef = useRef(agent.hasActivePermission);
	const hasActiveElicitationRef = useRef(agent.hasActiveElicitation);
	const hasActiveSubagentRef = useRef(agent.hasActiveSubagent);
	const sessionHistoryLoadingRef = useRef(sessionHistory.loading);
	const handleOpenHistoryRef = useRef(handleOpenHistory);
	inputValueRef.current = inputValue;
	attachedFilesRef.current = attachedFiles;
	isSendingRef.current = isSending;
	sessionStateRef.current = session.state;
	sessionIdRef.current = session.sessionId;
	hasActivePermissionRef.current = agent.hasActivePermission;
	hasActiveElicitationRef.current = agent.hasActiveElicitation;
	hasActiveSubagentRef.current = agent.hasActiveSubagent;
	sessionHistoryLoadingRef.current = sessionHistory.loading;
	handleOpenHistoryRef.current = handleOpenHistory;

	useEffect(() => {
		onRegisterCallbacks?.({
			getDisplayName: () => activeAgentLabel,
			getSessionStatus: () => {
				const state = sessionStateRef.current;
				if (state === "error") return "error";
				if (state === "disconnected") return "disconnected";
				if (
					hasActivePermissionRef.current ||
					hasActiveElicitationRef.current
				)
					return "permission";
				if (
					isSendingRef.current ||
					hasActiveSubagentRef.current ||
					sessionHistoryLoadingRef.current
				)
					return "busy";
				if (state === "ready") return "ready";
				return "busy";
			},
			isAwaitingReply: () =>
				sessionStateRef.current === "ready" &&
				messagesRef.current.length > 0 &&
				!isSendingRef.current &&
				!hasActiveSubagentRef.current &&
				!hasActivePermissionRef.current &&
				!hasActiveElicitationRef.current &&
				!sessionHistoryLoadingRef.current,
			getSessionTitle: () =>
				computeSessionTitle(
					sessionIdRef.current,
					plugin.settingsService.getSnapshot().savedSessions ?? [],
					messagesRef.current,
				),
			getSessionId: () => sessionIdRef.current,
			getInputState: () => ({
				text: inputValueRef.current,
				files: attachedFilesRef.current,
				selectedSnippets: selectedSnippetsRef.current,
			}),
			setInputState: (state) => {
				setInputValue(state.text);
				setAttachedFiles(state.files);
				setSelectedSnippets(state.selectedSnippets ?? []);
			},
			canSend: () => {
				return hasComposerSendPayload(
					inputValueRef.current,
					attachedFilesRef.current,
					selectedSnippetsRef.current,
				);
			},
			sendMessage: async () => {
				const currentInput = inputValueRef.current;
				const currentFiles = attachedFilesRef.current;
				const currentSnippets = selectedSnippetsRef.current;
				if (
					!hasComposerSendPayload(
						currentInput,
						currentFiles,
						currentSnippets,
					)
				) {
					return false;
				}

				const messageToSend = currentInput.trim();
				const filesToSend =
					currentFiles.length > 0 ? [...currentFiles] : undefined;
				const snippetsToSend =
					currentSnippets.length > 0
						? [...currentSnippets]
						: undefined;
				setInputValue("");
				setAttachedFiles([]);
				setSelectedSnippets([]);

				return enqueueOrSendComposerPayloadRef.current(
					messageToSend,
					filesToSend,
					snippetsToSend,
				);
			},
			cancelOperation: async () => {
				if (isSendingRef.current) {
					await handleStopGenerationRef.current();
				}
			},
			openSessionHistory: () => {
				handleOpenHistoryRef.current();
			},
			capturePlacement: () => {
				const state = sessionStateRef.current;
				const blockedReason =
					state === "initializing" || state === "authenticating"
						? "[Agent Client] Wait for this chat to finish connecting before moving it."
						: null;
				const current = sessionRef.current;
				return {
					sourceViewId: viewId,
					reuseClient: !blockedReason && acpClient.isInitialized(),
					agentId: current.agentId,
					cwd: agentCwdRef.current,
					session: { ...current },
					messages: messagesRef.current.slice(),
					isSending: isSendingRef.current,
					input: {
						text: inputValueRef.current,
						files: attachedFilesRef.current.slice(),
						selectedSnippets: selectedSnippetsRef.current.slice(),
					},
					queuedSends: queuedSendsSnapshotRef.current.map((item) => ({
						...item,
						files: item.files.slice(),
						selectedSnippets: item.selectedSnippets?.slice(),
					})),
					blockedReason,
				};
			},
			armPreserveOnUnmount: () => {
				preserveOnUnmountRef.current = true;
			},
		});
	}, [onRegisterCallbacks, activeAgentLabel]);

	// ============================================================
	// Render
	// ============================================================
	const chatFontSizeStyle =
		settings.displaySettings.fontSize !== null
			? ({
					"--ac-chat-font-size": `${settings.displaySettings.fontSize}px`,
				} as React.CSSProperties)
			: undefined;

	const headerElement =
		variant === "sidebar" ? (
			<ChatHeader
				variant="sidebar"
				agentLabel={activeAgentLabel}
				availableAgents={availableAgents}
				currentAgentId={session.agentId}
				onAgentChange={(agentId) =>
					void handleNewChatWithPersist(agentId)
				}
				isUpdateAvailable={isUpdateAvailable}
				onNewChat={() => void handleNewChatWithPersist()}
				onExportChat={() => void handleExportChat()}
				onShowMenu={handleShowSidebarMenu}
				onOpenHistory={handleOpenHistory}
				onFloatChat={
					plugin.isFloatingChatEnabled()
						? () => {
								void plugin.floatChat(viewId);
							}
						: undefined
				}
				placementViewId={viewId}
			/>
		) : variant === "floating" ? (
			// Floating variant always shows the agent selector (no agent pinning).
			<ChatHeader
				variant="floating"
				agentLabel={activeAgentLabel}
				availableAgents={availableAgents}
				currentAgentId={session.agentId}
				isUpdateAvailable={isUpdateAvailable}
				onAgentChange={(agentId) => void handleSwitchAgent(agentId)}
				onShowMenu={handleShowFloatingMenu}
				onOpenHistory={handleOpenHistory}
				onMinimize={onMinimize}
				onClose={onClose}
				hideWindowControls={floatingWindowControlsInTabBar}
				onDockChat={() => {
					void plugin.dockChat(viewId);
				}}
				placementViewId={viewId}
			/>
		) : (
			// Embedded variant: hide the agent selector when the block pins an
			// agent (config.agent) by passing undefined for the selector props.
			<ChatHeader
				variant="embedded"
				agentLabel={activeAgentLabel}
				isUpdateAvailable={isUpdateAvailable}
				availableAgents={config?.agent ? undefined : availableAgents}
				currentAgentId={session.agentId}
				onAgentChange={
					config?.agent
						? undefined
						: (agentId) => void handleSwitchAgent(agentId)
				}
				onShowMenu={handleShowFloatingMenu}
			/>
		);

	const cwdBanner =
		agentCwd !== vaultPath && !isSameDirectory(agentCwd, vaultPath) ? (
			<div className="agent-client-cwd-banner" title={agentCwd}>
				<span
					className="agent-client-cwd-banner-icon"
					ref={(el) => {
						if (el) setIcon(el, "folder-open");
					}}
				/>
				<span className="agent-client-cwd-banner-path">{agentCwd}</span>
			</div>
		) : null;

	const messageListElement = (
		<MessageList
			messages={messages}
			isSending={isSending}
			isSessionReady={isSessionReady}
			isRestoringSession={sessionHistory.loading}
			agentLabel={activeAgentLabel}
			agentId={session.agentId}
			sessionState={session.state}
			bootStartedAtMs={session.createdAt.getTime()}
			plugin={plugin}
			view={viewHost}
			terminalClient={terminalClientRef.current}
			sessionId={session.sessionId}
			traceVerbosity={settings.displaySettings.traceVerbosity}
			toolCallFailureAnalysis={
				settings.displaySettings.toolCallFailureAnalysis
			}
			showLinkedNotesOnAssistantMessages={
				settings.displaySettings.showLinkedNotesOnAssistantMessages
			}
			streamResponsesDownwards={
				settings.displaySettings.streamResponsesDownwards
			}
			onToggleStreamResponsesDownwards={
				handleStreamResponsesDownwardsToggle
			}
			onApprovePermission={agent.approvePermission}
			onRespondElicitation={agent.respondToElicitation}
			hasActivePermission={agent.hasActivePermission}
			hasActiveElicitation={agent.hasActiveElicitation}
			onForkFromMessage={(messageId) => {
				void handleForkFromMessage(messageId);
			}}
			onQuickReply={(text) => {
				void enqueueOrSendComposerPayload(text);
			}}
			onAddSelectionContext={handleAddSelectionSnippet}
			messageContainerRef={messageListContainerRef}
		/>
	);

	const inputAreaElement = (
		<InputArea
			viewId={viewId}
			isSending={isSending}
			isSessionReady={isSessionReady}
			isRestoringSession={sessionHistory.loading}
			sessionState={session.state}
			bootStartedAtMs={session.createdAt.getTime()}
			hasActivePermission={agent.hasActivePermission}
			hasActiveElicitation={agent.hasActiveElicitation}
			agentLabel={activeAgentLabel}
			availableCommands={availableCommands}
			chatVariant={variant}
			floatingNoteContextMode={floatingNoteContextMode}
			attachActiveNote={attachActiveNote}
			onRemoveActiveNote={() =>
				suggestions.mentions.setActiveNoteOverride("remove")
			}
			onAttachActiveNote={() =>
				suggestions.mentions.setActiveNoteOverride("attach")
			}
			onFloatingNoteContextCycle={() => {
				// A mode change starts fresh: drop any chip override so the
				// new mode decides.
				suggestions.mentions.resetActiveNoteOverride();
				setFloatingNoteContextMode((mode) =>
					cycleFloatingNoteContextMode(mode),
				);
			}}
			restoredMessage={restoredMessage}
			suggestions={suggestions}
			plugin={plugin}
			view={viewHost}
			onSendMessage={async (content, attachments, snippets) => {
				await enqueueOrSendComposerPayload(
					content,
					attachments,
					snippets,
				);
			}}
			onStopGeneration={handleStopGeneration}
			onRestoredMessageConsumed={handleRestoredMessageConsumed}
			queuedSends={queuedSends}
			onCancelQueuedSend={handleCancelQueuedSend}
			modes={session.modes}
			onModeChange={(modeId) => void handleSetMode(modeId)}
			configOptions={session.configOptions}
			onConfigOptionChange={(configId, value) =>
				void handleSetConfigOption(configId, value)
			}
			pinnedModelDefault={settings.pinnedModelDefaults?.[session.agentId]}
			onTogglePinConfigOption={(option, value) => {
				const agentId = session.agentId;
				if (!agentId) return;
				const latestPinnedMap =
					plugin.settingsService.getSnapshot().pinnedModelDefaults ??
					{};
				const nextPinned = togglePinnedOptionValue(
					latestPinnedMap[agentId],
					option,
					value,
				);
				const nextMap = { ...latestPinnedMap };
				if (nextPinned) {
					nextMap[agentId] = nextPinned;
				} else {
					delete nextMap[agentId];
				}
				void plugin.settingsService.updateSettings({
					pinnedModelDefaults: nextMap,
				});
			}}
			traceVerbosity={settings.displaySettings.traceVerbosity}
			onTraceVerbosityChange={handleTraceVerbosityChange}
			usage={session.usage}
			supportsImages={session.promptCapabilities?.image ?? false}
			agentId={session.agentId}
			// Controlled component props (for broadcast commands)
			inputValue={inputValue}
			onInputChange={setInputValue}
			attachedFiles={attachedFiles}
			onAttachedFilesChange={setAttachedFiles}
			// Error overlay props
			errorInfo={errorInfo}
			onClearError={handleClearError}
			// Agent update notification props
			agentUpdateNotification={agentUpdateNotification}
			onClearAgentUpdate={handleClearAgentUpdate}
			messages={messages}
			selectedSnippets={selectedSnippets}
			onRemoveSnippet={handleRemoveSelectionSnippet}
			onClearSelectedSnippets={handleClearSelectedSnippets}
			modelPickerHandleRef={modelPickerHandleRef}
		/>
	);

	if (variant === "floating") {
		// Floating layout: no wrapper div. Parent agent-client-floating-window is the flex container.
		// Focus tracking uses containerElProp (from FloatingChatView's containerRef).
		return (
			<>
				<div
					className="agent-client-floating-header"
					onMouseDown={onFloatingHeaderMouseDown}
				>
					{headerElement}
				</div>
				{cwdBanner}
				<div className="agent-client-floating-content">
					<div className="agent-client-floating-messages-container">
						{messageListElement}
					</div>
					{inputAreaElement}
				</div>
			</>
		);
	}

	if (variant === "embedded") {
		return (
			<div
				ref={containerRef}
				className="agent-client-chat-view-container agent-client-embedded-chat-panel"
				style={chatFontSizeStyle}
			>
				<div className="agent-client-embedded-header">
					{headerElement}
				</div>
				{cwdBanner}
				<div className="agent-client-embedded-messages-container">
					{messageListElement}
				</div>
				{inputAreaElement}
			</div>
		);
	}

	// Sidebar layout
	return (
		<div
			ref={containerRef}
			className="agent-client-chat-view-container"
			style={chatFontSizeStyle}
		>
			{headerElement}
			{cwdBanner}
			{messageListElement}
			{inputAreaElement}
		</div>
	);
});
