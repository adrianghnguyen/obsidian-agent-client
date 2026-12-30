/**
 * Sub-hook for managing chat messages, streaming, and permissions.
 *
 * Handles message state, RAF batching for streaming updates,
 * send/receive operations, and permission approve/reject.
 */

import * as React from "react";
const { useState, useCallback, useMemo, useRef, useEffect } = React;

import type {
	ActiveElicitation,
	ChatMessage,
	ElicitationResponse,
	MessageContent,
	ActivePermission,
	ImagePromptContent,
	ResourceLinkPromptContent,
	SelectedChatSnippet,
} from "../types/chat";
import type { ChatSession, SessionUpdate } from "../types/session";
import type { AcpClient } from "../acp/acp-client";
import type { IVaultAccess, NoteMetadata } from "../services/vault-service";
import type { IWikilinkResolver } from "../utils/wikilink-resolver";
import type { ISettingsAccess } from "../services/settings-service";
import type { ErrorInfo } from "../types/errors";
import type { IMentionService } from "../utils/mention-parser";
import { preparePrompt, sendPreparedPrompt } from "../services/message-sender";
import { consumePendingForkContext } from "../services/conversation-fork";
import { extractErrorMessage, extractErrorCode } from "../utils/error-utils";
import {
	enrichCursorErrorInfo,
	resolveCursorEndpoint,
} from "../harnesses/cursor";
import {
	ANTIGRAVITY_PRESET_ID,
	enrichAntigravityErrorInfo,
	mapAntigravityAcpError,
	resolveAntigravityEndpoint,
} from "../harnesses/antigravity";
import { Platform } from "obsidian";
import {
	rebuildToolCallIndex,
	applySingleUpdate,
	applyTurnDurationToLastAssistant,
	abortInFlightToolCallsInLatestTurn,
	findActiveElicitation,
	findActivePermission,
	selectOption,
	shouldIgnoreSessionUpdate,
} from "../services/message-state";
import { hasActiveSubagentInLatestTurn } from "../services/tool-call-display";
import { findAgentSettings } from "../services/session-helpers";

// ============================================================================
// Types
// ============================================================================

/**
 * Options for sending a message.
 */
export interface SendMessageOptions {
	/** Currently active note for auto-mention */
	activeNote: NoteMetadata | null;
	/** Vault base path for mention resolution */
	vaultBasePath: string;
	/** Whether auto-mention is temporarily disabled */
	isAutoMentionDisabled?: boolean;
	/** Attached images (Base64 embedded) */
	images?: ImagePromptContent[];
	/** Attached file references (resource links) */
	resourceLinks?: ResourceLinkPromptContent[];
	/** Whether this is the first message in the session */
	isFirstMessage?: boolean;
	/** Quoted chat selection snippets queued in the composer */
	selectedSnippets?: SelectedChatSnippet[];
}

export interface UseAgentMessagesReturn {
	// Message state
	messages: ChatMessage[];
	isSending: boolean;
	/** True when the latest live turn still has an in-flight subagent tool call. */
	hasActiveSubagent: boolean;
	lastUserMessage: string | null;

	// Message operations
	sendMessage: (
		content: string,
		options: SendMessageOptions,
	) => Promise<void>;
	clearMessages: () => void;
	setInitialMessages: (
		history: Array<{
			role: string;
			content: Array<{ type: string; text: string }>;
			timestamp?: string;
		}>,
	) => void;
	setMessagesFromLocal: (localMessages: ChatMessage[]) => void;
	/** Mark this session so the next successful send prepends forked history. */
	setPendingForkContext: (pending: boolean) => void;
	clearError: () => void;
	setIgnoreUpdates: (ignore: boolean) => void;
	/** Append a message to the transcript (used for Cursor connection errors). */
	addMessage: (message: ChatMessage) => void;
	/** Discard any pending RAF updates and reset streaming state (call after stop/cancel). */
	clearPendingUpdates: () => void;

	// Permission
	activePermission: ActivePermission | null;
	hasActivePermission: boolean;
	approvePermission: (requestId: string, optionId: string) => Promise<void>;
	approveActivePermission: () => Promise<boolean>;
	rejectActivePermission: () => Promise<boolean>;

	// Elicitation / interactive questions
	activeElicitation: ActiveElicitation | null;
	hasActiveElicitation: boolean;
	respondToElicitation: (
		requestId: string,
		response: ElicitationResponse,
	) => Promise<void>;

	/** Enqueue a message-level update (used by useAgent for unified handler) */
	enqueueUpdate: (update: SessionUpdate) => void;
}

// ============================================================================
// Hook Implementation
// ============================================================================

export function useAgentMessages(
	agentClient: AcpClient,
	settingsAccess: ISettingsAccess,
	vaultAccess: IVaultAccess & IMentionService & IWikilinkResolver,
	session: ChatSession,
	setErrorInfo: (error: ErrorInfo | null, agentId?: string) => void,
	hydration?: { messages: ChatMessage[]; isSending: boolean } | null,
): UseAgentMessagesReturn {
	// ============================================================
	// Message State
	// ============================================================

	const [messages, setMessages] = useState<ChatMessage[]>(
		() => hydration?.messages ?? [],
	);
	const [isSending, setIsSending] = useState(
		() => hydration?.isSending ?? false,
	);
	// Gates `hasActiveSubagent` so a restored session with a stale in_progress
	// subagent from disk does not spin the tab/status bar forever.
	const [liveTurnActive, setLiveTurnActive] = useState(
		() => hydration?.isSending === true,
	);
	const [lastUserMessage, setLastUserMessage] = useState<string | null>(null);

	// Tool call index: toolCallId → message index for O(1) lookup
	const toolCallIndexRef = useRef<Map<string, number>>(new Map());
	const toolIndexReadyRef = useRef(false);
	if (!toolIndexReadyRef.current) {
		toolIndexReadyRef.current = true;
		if (messages.length > 0) {
			rebuildToolCallIndex(messages, toolCallIndexRef.current);
		}
	}

	const watchInflightRef = useRef(hydration?.isSending === true);
	useEffect(() => {
		if (!watchInflightRef.current) return;
		const inflight = agentClient.getInflightPrompt();
		if (!inflight) {
			setIsSending(false);
			return;
		}
		let cancelled = false;
		void inflight.finally(() => {
			if (!cancelled) {
				setIsSending(false);
				setLastUserMessage(null);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [agentClient]);

	// Ignore updates flag (used during session/load to skip history replay)
	const ignoreUpdatesRef = useRef(false);
	const messagesRef = useRef(messages);
	messagesRef.current = messages;
	/** In-memory fork-context flag so the first send can inject before save completes. */
	const pendingForkContextRef = useRef(false);

	const setPendingForkContext = useCallback((pending: boolean): void => {
		pendingForkContextRef.current = pending;
	}, []);

	// Generation counter to prevent stale async callbacks from overwriting
	// state after cancel/stop followed by a new send. Each sendMessage()
	// increments this; completion handlers only update state if the
	// generation hasn't changed (fixes Issue #200).
	const generationRef = useRef(0);

	/** Cleared on cancel so aborted turns do not record duration. */
	const activeTurnTimingRef = useRef<{
		generation: number;
		startedAtMs: number;
	} | null>(null);

	// Track the current send promise so a new sendMessage() can wait for
	// the previous one to settle before starting (avoids interleaved sends).
	const sendPromiseRef = useRef<Promise<void> | null>(null);

	// ============================================================
	// Streaming Update Batching
	// ============================================================

	const pendingUpdatesRef = useRef<SessionUpdate[]>([]);
	const flushScheduledRef = useRef(false);

	const applyUpdatesToMessages = useCallback(
		(prev: ChatMessage[], updates: SessionUpdate[]): ChatMessage[] => {
			let result = prev;
			for (const update of updates) {
				result = applySingleUpdate(
					result,
					update,
					toolCallIndexRef.current,
				);
			}
			return result;
		},
		[],
	);

	const flushPendingUpdates = useCallback(() => {
		flushScheduledRef.current = false;
		const updates = pendingUpdatesRef.current;
		if (updates.length === 0) return;
		pendingUpdatesRef.current = [];

		setMessages((prev) => applyUpdatesToMessages(prev, updates));
	}, [applyUpdatesToMessages]);

	const flushPendingUpdatesAndApplyTurnDuration = useCallback(
		(turnDurationMs: number) => {
			flushScheduledRef.current = false;
			const updates = pendingUpdatesRef.current;
			pendingUpdatesRef.current = [];

			setMessages((prev) => {
				const merged = applyUpdatesToMessages(prev, updates);
				return applyTurnDurationToLastAssistant(merged, turnDurationMs);
			});
		},
		[applyUpdatesToMessages],
	);

	const enqueueUpdate = useCallback(
		(update: SessionUpdate) => {
			if (
				shouldIgnoreSessionUpdate(update, {
					ignoreUpdates: ignoreUpdatesRef.current,
					hasInflightPrompt: agentClient.getInflightPrompt() !== null,
				})
			) {
				return;
			}
			pendingUpdatesRef.current.push(update);
			if (
				update.type === "tool_call" ||
				update.type === "tool_call_update"
			) {
				setLiveTurnActive(true);
			}
			// Elicitation requests/updates must surface immediately (and fire
			// desktop notifications) even when the window is minimized/hidden
			// and Chromium pauses requestAnimationFrame.
			if (
				update.type === "elicitation_request" ||
				update.type === "elicitation_update"
			) {
				flushPendingUpdates();
				return;
			}
			if (!flushScheduledRef.current) {
				flushScheduledRef.current = true;
				if (document.hidden) {
					window.setTimeout(flushPendingUpdates, 0);
				} else {
					window.requestAnimationFrame(flushPendingUpdates);
				}
			}
		},
		[agentClient, flushPendingUpdates],
	);

	// Clean up on unmount
	useEffect(() => {
		return () => {
			pendingUpdatesRef.current = [];
			flushScheduledRef.current = false;
			toolCallIndexRef.current.clear();
		};
	}, []);

	// ============================================================
	// Message Operations
	// ============================================================

	const addMessage = useCallback((message: ChatMessage): void => {
		setMessages((prev) => [...prev, message]);
	}, []);

	const setIgnoreUpdates = useCallback((ignore: boolean): void => {
		ignoreUpdatesRef.current = ignore;
	}, []);

	/**
	 * Cancel-time cleanup. Discards in-flight streaming updates so they don't
	 * bleed into the next reply (#200), but still applies any queued permission
	 * lifecycle updates (cancel/response) so the permission banner clears
	 * instead of staying stuck (#326).
	 */
	const clearPendingUpdates = useCallback((): void => {
		activeTurnTimingRef.current = null;
		const queued = pendingUpdatesRef.current;
		pendingUpdatesRef.current = [];
		flushScheduledRef.current = false;

		// Streaming deltas are dropped; only terminal permission updates
		// (cancelled or answered) are applied so `findActivePermission` stops
		// returning the request. Active/pending permission updates are not
		// replayed, so a cancel can never re-surface an active banner.
		const terminalUpdates = queued.filter(
			(u) =>
				((u.type === "tool_call" || u.type === "tool_call_update") &&
					(u.permissionRequest?.isCancelled === true ||
						u.permissionRequest?.selectedOptionId !== undefined)) ||
				(u.type === "elicitation_update" && u.response !== undefined),
		);
		if (terminalUpdates.length > 0) {
			setMessages((prev) => {
				let result = prev;
				for (const update of terminalUpdates) {
					result = applySingleUpdate(
						result,
						update,
						toolCallIndexRef.current,
					);
				}
				return abortInFlightToolCallsInLatestTurn(result);
			});
		} else {
			setMessages((prev) => abortInFlightToolCallsInLatestTurn(prev));
		}

		setLiveTurnActive(false);
		setIsSending(false);
	}, []);

	const clearMessages = useCallback((): void => {
		setMessages([]);
		toolCallIndexRef.current.clear();
		setLastUserMessage(null);
		setLiveTurnActive(false);
		setIsSending(false);
		setErrorInfo(null);
	}, [setErrorInfo]);

	const setInitialMessages = useCallback(
		(
			history: Array<{
				role: string;
				content: Array<{ type: string; text: string }>;
				timestamp?: string;
			}>,
		): void => {
			const chatMessages: ChatMessage[] = history.map((msg) => ({
				id: crypto.randomUUID(),
				role: msg.role as "user" | "assistant",
				content: msg.content.map((c) => ({
					type: c.type as "text",
					text: c.text,
				})),
				timestamp: msg.timestamp ? new Date(msg.timestamp) : new Date(),
			}));

			setMessages(chatMessages);
			rebuildToolCallIndex(chatMessages, toolCallIndexRef.current);
			setLiveTurnActive(false);
			setIsSending(false);
			setErrorInfo(null);
		},
		[setErrorInfo],
	);

	const setMessagesFromLocal = useCallback(
		(localMessages: ChatMessage[]): void => {
			setMessages(localMessages);
			rebuildToolCallIndex(localMessages, toolCallIndexRef.current);
			setLiveTurnActive(false);
			setIsSending(false);
			setErrorInfo(null);
		},
		[setErrorInfo],
	);

	const clearError = useCallback((): void => {
		setErrorInfo(null);
	}, [setErrorInfo]);

	const shouldConvertToWsl = useMemo(() => {
		const settings = settingsAccess.getSnapshot();
		return Platform.isWin && settings.windowsWslMode;
	}, [settingsAccess]);

	const sendMessage = useCallback(
		async (content: string, options: SendMessageOptions): Promise<void> => {
			if (!session.sessionId) {
				setErrorInfo(
					{
						title: "Cannot Send Message",
						message:
							"No active session. Please wait for connection.",
					},
					session.agentId,
				);
				return;
			}

			// Wait for any in-flight send to settle (e.g. after cancel/stop)
			// before starting a new one to avoid interleaved state updates.
			if (sendPromiseRef.current) {
				try {
					await sendPromiseRef.current;
				} catch {
					/* ignore */
				}
			}

			const currentSessionId = session.sessionId;
			const generation = ++generationRef.current;
			const settings = settingsAccess.getSnapshot();

			const prepared = await preparePrompt(
				{
					message: content,
					images: options.images,
					resourceLinks: options.resourceLinks,
					activeNote: options.activeNote,
					vaultBasePath: options.vaultBasePath,
					isAutoMentionDisabled: options.isAutoMentionDisabled,
					convertToWsl: shouldConvertToWsl,
					supportsEmbeddedContext:
						session.promptCapabilities?.embeddedContext ?? false,
					maxNoteLength: settings.displaySettings.maxNoteLength,
					maxSelectionLength:
						settings.displaySettings.maxSelectionLength,
					isFirstMessage: options.isFirstMessage,
					promptInjection:
						settings.promptInjection.enabled &&
						!agentClient.hasAppliedSystemPromptAppend()
							? {
									latex: settings.promptInjection.latex,
									wikiLinks:
										settings.promptInjection.wikiLinks,
									tables: settings.promptInjection.tables,
									interactiveQuestions:
										settings.promptInjection
											.interactiveQuestions,
								}
							: undefined,
					expandWikilinkContext: settings.expandWikilinkContext,
					wikilinkResolver: vaultAccess,
					selectedSnippets: options.selectedSnippets,
				},
				vaultAccess,
				vaultAccess, // IMentionService (same object)
			);

			const savedPending =
				(settings.savedSessions ?? []).find(
					(s) => s.sessionId === currentSessionId,
				)?.pendingForkContext === true;
			const forkResult = consumePendingForkContext({
				inject: pendingForkContextRef.current || savedPending,
				history: messagesRef.current,
				agentContent: prepared.agentContent,
				maxLength: settings.displaySettings.maxNoteLength,
			});

			const userMessageContent: MessageContent[] = [];

			const hasQuotedSnippets = Boolean(
				options.selectedSnippets && options.selectedSnippets.length > 0,
			);
			if (prepared.autoMentionContext || hasQuotedSnippets) {
				userMessageContent.push({
					type: "text_with_context",
					text: content,
					autoMentionContext: prepared.autoMentionContext,
					quotedSnippets: hasQuotedSnippets
						? options.selectedSnippets
						: undefined,
				});
			} else {
				userMessageContent.push({
					type: "text",
					text: content,
				});
			}

			if (options.images && options.images.length > 0) {
				for (const img of options.images) {
					userMessageContent.push({
						type: "image",
						data: img.data,
						mimeType: img.mimeType,
					});
				}
			}

			if (options.resourceLinks && options.resourceLinks.length > 0) {
				for (const link of options.resourceLinks) {
					userMessageContent.push({
						type: "resource_link",
						uri: link.uri,
						name: link.name,
						mimeType: link.mimeType,
						size: link.size,
					});
				}
			}

			const userMessage: ChatMessage = {
				id: crypto.randomUUID(),
				role: "user",
				content: userMessageContent,
				timestamp: new Date(),
			};
			addMessage(userMessage);

			setLiveTurnActive(true);
			setIsSending(true);
			setLastUserMessage(content);
			activeTurnTimingRef.current = {
				generation,
				startedAtMs: Date.now(),
			};

			const sendPromise = (async () => {
				try {
					const result = await sendPreparedPrompt(
						{
							sessionId: currentSessionId,
							agentContent: forkResult.agentContent,
							displayContent: prepared.displayContent,
							authMethods: session.authMethods,
						},
						agentClient,
					);

					// Discard results if a newer send has started
					if (generationRef.current !== generation) return;

					if (result.success) {
						const timing = activeTurnTimingRef.current;
						if (
							timing &&
							timing.generation === generation &&
							generationRef.current === generation
						) {
							const turnDurationMs =
								Date.now() - timing.startedAtMs;
							flushPendingUpdatesAndApplyTurnDuration(
								turnDurationMs,
							);
						}
						activeTurnTimingRef.current = null;
						setIsSending(false);
						setLastUserMessage(null);
						if (forkResult.injected) {
							pendingForkContextRef.current = false;
							void settingsAccess.updateSession(
								currentSessionId,
								{ pendingForkContext: false },
							);
						}
					} else {
						activeTurnTimingRef.current = null;
						setIsSending(false);
						const agentSettings = findAgentSettings(
							settings,
							session.agentId,
						);
						const fallback = result.error
							? {
									title: result.error.title,
									message: result.error.message,
									suggestion: result.error.suggestion,
									link: result.error.link,
								}
							: {
									title: "Send Message Failed",
									message: "Failed to send message",
								};
						const cursorEnriched = enrichCursorErrorInfo(
							session.agentId,
							fallback,
							{
								command:
									agentSettings?.command.trim() || "agent",
								args: agentSettings?.args ?? ["acp"],
								endpoint: resolveCursorEndpoint(
									agentSettings?.args ?? ["acp"],
								),
								errorMessage: fallback.message,
								acpErrorCode: result.error?.code,
							},
						);
						const antiEndpoint =
							session.agentId === ANTIGRAVITY_PRESET_ID
								? resolveAntigravityEndpoint(
										settings.presetAgents.antigravity
											?.command,
									)
								: "";
						setErrorInfo(
							session.agentId === ANTIGRAVITY_PRESET_ID &&
								result.error
								? mapAntigravityAcpError(
										result.error.code,
										result.error.message,
										antiEndpoint,
									)
								: enrichAntigravityErrorInfo(
										session.agentId,
										antiEndpoint,
										cursorEnriched,
									),
							session.agentId,
						);
					}
				} catch (error) {
					if (generationRef.current !== generation) return;
					activeTurnTimingRef.current = null;
					setIsSending(false);
					const settings = settingsAccess.getSnapshot();
					const agentSettings = findAgentSettings(
						settings,
						session.agentId,
					);
					const message = extractErrorMessage(error);
					const cursorEnriched = enrichCursorErrorInfo(
						session.agentId,
						{
							title: "Send Message Failed",
							message: `Failed to send message: ${message}`,
						},
						{
							command: agentSettings?.command.trim() || "agent",
							args: agentSettings?.args ?? ["acp"],
							endpoint: resolveCursorEndpoint(
								agentSettings?.args ?? ["acp"],
							),
							errorMessage: message,
							acpErrorCode: extractErrorCode(error),
						},
					);
					const antiEndpoint =
						session.agentId === ANTIGRAVITY_PRESET_ID
							? resolveAntigravityEndpoint(
									settings.presetAgents.antigravity?.command,
								)
							: "";
					setErrorInfo(
						enrichAntigravityErrorInfo(
							session.agentId,
							antiEndpoint,
							cursorEnriched,
						),
						session.agentId,
					);
				}
			})();

			sendPromiseRef.current = sendPromise;
			try {
				await sendPromise;
			} catch {
				// Error already handled inside sendPromise
			} finally {
				sendPromiseRef.current = null;
			}
		},
		[
			agentClient,
			vaultAccess,
			settingsAccess,
			session.sessionId,
			session.authMethods,
			session.promptCapabilities,
			shouldConvertToWsl,
			addMessage,
			setErrorInfo,
		],
	);

	// ============================================================
	// Permission State & Operations
	// ============================================================

	const activePermission = useMemo(
		() => findActivePermission(messages),
		[messages],
	);

	const hasActivePermission = activePermission !== null;

	const approvePermission = useCallback(
		async (requestId: string, optionId: string): Promise<void> => {
			try {
				await agentClient.respondToPermission(requestId, optionId);
			} catch (error) {
				setErrorInfo({
					title: "Permission Error",
					message: `Failed to respond to permission request: ${extractErrorMessage(error)}`,
				});
			}
		},
		[agentClient, setErrorInfo],
	);

	const approveActivePermission = useCallback(async (): Promise<boolean> => {
		if (!activePermission || activePermission.options.length === 0)
			return false;
		const option = selectOption(activePermission.options, [
			"allow_once",
			"allow_always",
		]);
		if (!option) return false;
		await approvePermission(activePermission.requestId, option.optionId);
		return true;
	}, [activePermission, approvePermission]);

	const rejectActivePermission = useCallback(async (): Promise<boolean> => {
		if (!activePermission || activePermission.options.length === 0)
			return false;
		const option = selectOption(
			activePermission.options,
			["reject_once", "reject_always"],
			(opt) =>
				opt.name.toLowerCase().includes("reject") ||
				opt.name.toLowerCase().includes("deny"),
		);
		if (!option) return false;
		await approvePermission(activePermission.requestId, option.optionId);
		return true;
	}, [activePermission, approvePermission]);

	// ============================================================
	// Elicitation (Interactive Question) State & Operations
	// ============================================================

	const activeElicitation = useMemo(
		() => findActiveElicitation(messages),
		[messages],
	);

	const hasActiveElicitation = activeElicitation !== null;

	const respondToElicitation = useCallback(
		async (
			requestId: string,
			response: ElicitationResponse,
		): Promise<void> => {
			try {
				await agentClient.respondToElicitation(requestId, response);
			} catch (error) {
				setErrorInfo({
					title: "Question Error",
					message: `Failed to respond to question: ${extractErrorMessage(error)}`,
				});
			}
		},
		[agentClient, setErrorInfo],
	);

	// ============================================================
	// Return
	// ============================================================

	const hasActiveSubagent = useMemo(
		() => liveTurnActive && hasActiveSubagentInLatestTurn(messages),
		[liveTurnActive, messages],
	);

	return {
		messages,
		isSending,
		hasActiveSubagent,
		lastUserMessage,
		sendMessage,
		clearMessages,
		setInitialMessages,
		setMessagesFromLocal,
		setPendingForkContext,
		clearError,
		setIgnoreUpdates,
		clearPendingUpdates,
		addMessage,
		activePermission,
		hasActivePermission,
		approvePermission,
		approveActivePermission,
		rejectActivePermission,
		activeElicitation,
		hasActiveElicitation,
		respondToElicitation,
		enqueueUpdate,
	};
}
