import * as React from "react";
const { useRef, useState, useEffect, useCallback, useMemo } = React;
import { Notice } from "obsidian";

import type AgentClientPlugin from "../plugin";
import type { IChatViewHost } from "./view-host";
import type { NoteMetadata } from "../services/vault-service";
import type {
	SlashCommand,
	SessionModeState,
	SessionState,
	SessionUsage,
	SessionConfigOption,
} from "../types/session";
import type {
	AttachedFile,
	ChatMessage,
	SelectedChatSnippet,
} from "../types/chat";
import type { TraceVerbosity } from "../types/settings";
import type { UseSuggestionsReturn } from "../hooks/useSuggestions";
import type { QueuedComposerSend } from "../services/composer-send-queue";
import { SuggestionPopup } from "./SuggestionPopup";
import { ErrorBanner } from "./ErrorBanner";
import { AttachmentStrip } from "./shared/AttachmentStrip";
import { QueuedSendStrip } from "./shared/QueuedSendStrip";
import { SessionConnectingBanner } from "./shared/SessionConnectingBanner";
import type { PinnedModelDefault } from "../services/pinned-model-defaults";
import { InputToolbar } from "./InputToolbar";
import type { ModelPickerHandle } from "./SearchableModelDropdown";
import { VoiceInputInline } from "./VoiceInputInline";
import { useFloatingPresence } from "./FloatingPresenceContext";
import type { TranscriptSink } from "../voice-input/types";
import { VoiceTranscriptAccumulator } from "../voice-input/transcript-accumulation";
import { captureVoiceMessageForSend } from "../voice-input/format-voice-duration";
import { composerEnterShouldSend } from "../voice-input/composer-enter";
import { ComposerContextRow } from "./ComposerContextRow";
import {
	composerShowsActiveNoteChip,
	type ChatContextVariant,
	type FloatingNoteContextMode,
} from "../services/floating-note-context";
import {
	endVoiceTranscriptTurn,
	isCurrentVoiceSink,
} from "../voice-input/voice-turn-end";
import { ENGAGEMENT_VOICE_INPUT } from "../services/engagement-latch";
import { getLogger } from "../utils/logger";
import { removeMentionFromText } from "../utils/mention-parser";
import type { ErrorInfo } from "../types/errors";
import type { AgentUpdateNotification } from "../services/update-checker";
import { useSettings } from "../hooks/useSettings";

// ============================================================================
// Image Constants
// ============================================================================

/** Maximum image size in MB */
const MAX_IMAGE_SIZE_MB = 5;

/** Maximum image size in bytes */
const MAX_IMAGE_SIZE_BYTES = MAX_IMAGE_SIZE_MB * 1024 * 1024;

/** Maximum number of attachments per message (images + files combined) */
const MAX_ATTACHMENT_COUNT = 10;

/** Supported image MIME types (whitelist) */
const SUPPORTED_IMAGE_TYPES = [
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
] as const;

type SupportedImageType = (typeof SUPPORTED_IMAGE_TYPES)[number];

/**
 * Props for InputArea component
 */
// ============================================================================
// Input History Hook
// ============================================================================

/**
 * Hook for navigating through previous user messages with ArrowUp/ArrowDown.
 */
function useInputHistory(
	messages: ChatMessage[],
	onInputChange: (value: string) => void,
): {
	handleHistoryKeyDown: (
		e: React.KeyboardEvent,
		textareaEl: HTMLTextAreaElement | null,
	) => boolean;
	resetHistory: () => void;
} {
	const historyIndexRef = useRef(-1);
	const restoredTextRef = useRef<string | null>(null);

	const userMessages = useMemo(() => {
		return messages
			.filter((m) => m.role === "user")
			.map((m) => {
				const textContent = m.content.find(
					(c) => c.type === "text" || c.type === "text_with_context",
				);
				return textContent && "text" in textContent
					? textContent.text
					: "";
			})
			.filter((text) => text.trim() !== "");
	}, [messages]);

	const handleHistoryKeyDown = useCallback(
		(
			e: React.KeyboardEvent,
			textareaEl: HTMLTextAreaElement | null,
		): boolean => {
			if (!textareaEl) return false;
			if (e.nativeEvent.isComposing) return false;
			if (userMessages.length === 0) return false;

			// Exit history mode if user edited text or moved cursor
			if (historyIndexRef.current !== -1) {
				if (
					e.key === "ArrowLeft" ||
					e.key === "ArrowRight" ||
					(restoredTextRef.current !== null &&
						textareaEl.value !== restoredTextRef.current)
				) {
					historyIndexRef.current = -1;
					restoredTextRef.current = null;
					return false;
				}
			}

			if (e.key === "ArrowUp") {
				if (
					textareaEl.value.trim() !== "" &&
					historyIndexRef.current === -1
				)
					return false;

				e.preventDefault();

				const nextIndex = historyIndexRef.current + 1;
				if (nextIndex >= userMessages.length) {
					return true;
				}

				historyIndexRef.current = nextIndex;
				const messageText =
					userMessages[userMessages.length - 1 - nextIndex];
				restoredTextRef.current = messageText;
				onInputChange(messageText);

				window.setTimeout(() => {
					textareaEl.selectionStart = messageText.length;
					textareaEl.selectionEnd = messageText.length;
				}, 0);

				return true;
			}

			if (e.key === "ArrowDown") {
				const currentIndex = historyIndexRef.current;
				if (currentIndex === -1) return false;

				e.preventDefault();

				const nextIndex = currentIndex - 1;
				historyIndexRef.current = nextIndex;

				if (nextIndex === -1) {
					restoredTextRef.current = null;
					onInputChange("");
				} else {
					const messageText =
						userMessages[userMessages.length - 1 - nextIndex];
					restoredTextRef.current = messageText;
					onInputChange(messageText);

					window.setTimeout(() => {
						textareaEl.selectionStart = messageText.length;
						textareaEl.selectionEnd = messageText.length;
					}, 0);
				}

				return true;
			}

			return false;
		},
		[userMessages, onInputChange],
	);

	const resetHistory = useCallback(() => {
		historyIndexRef.current = -1;
		restoredTextRef.current = null;
	}, []);

	return { handleHistoryKeyDown, resetHistory };
}

// ============================================================================
// InputArea Component
// ============================================================================

export interface InputAreaProps {
	/** View identifier used to scope voice toggle commands and hotkey takeover */
	viewId: string;
	/** Whether a message is currently being sent */
	isSending: boolean;
	/** Whether the session is ready for user input */
	isSessionReady: boolean;
	/** Whether a session is being restored (load/resume/fork) */
	isRestoringSession: boolean;
	/** Session connection state (used for connecting banner above composer) */
	sessionState?: SessionState;
	/** Epoch ms when the current harness boot started (`session.createdAt`). */
	bootStartedAtMs?: number;
	/** Permission request is waiting — keep follow-ups queued */
	hasActivePermission: boolean;
	/** Interactive question is waiting — keep follow-ups queued */
	hasActiveElicitation?: boolean;
	/** Display name of the active agent */
	agentLabel: string;
	/** Available slash commands */
	availableCommands: SlashCommand[];
	/** Sidebar | floating | embedded */
	chatVariant?: ChatContextVariant;
	/** Per-session floating active-note mode (cycles in the composer). */
	floatingNoteContextMode?: FloatingNoteContextMode;
	onFloatingNoteContextCycle?: () => void;
	/** Whether the next send attaches the active note (resolved in ChatPanel). */
	attachActiveNote: boolean;
	/** Chip ×: drop the active note from the next send. */
	onRemoveActiveNote: () => void;
	/** Chip +: force the active note onto the next send. */
	onAttachActiveNote: () => void;
	/** Message to restore (e.g., after cancellation) */
	restoredMessage: string | null;
	/** Input suggestions (mentions + slash commands) */
	suggestions: UseSuggestionsReturn;
	/** Plugin instance */
	plugin: AgentClientPlugin;
	/** View instance for event registration */
	view: IChatViewHost;
	/** Callback to send a message with optional attachments and quoted snippets */
	onSendMessage: (
		content: string,
		attachments?: AttachedFile[],
		selectedSnippets?: SelectedChatSnippet[],
	) => Promise<void>;
	/** Callback to stop the current generation */
	onStopGeneration: () => Promise<void>;
	/** Callback when restored message has been consumed */
	onRestoredMessageConsumed: () => void;
	/** Composer submits waiting for harness ready or turn idle */
	queuedSends: QueuedComposerSend[];
	/** Remove a queued submit so it will not auto-send */
	onCancelQueuedSend: (id: string) => void;
	/** Session mode state (available modes and current mode) */
	modes?: SessionModeState;
	/** Callback when mode is changed */
	onModeChange?: (modeId: string) => void;
	/** Session config options (supersedes modes/models when present) */
	configOptions?: SessionConfigOption[];
	/** Callback when a config option is changed */
	onConfigOptionChange?: (configId: string, value: string) => void;
	/** Pinned model & effort defaults for the active harness */
	pinnedModelDefault?: PinnedModelDefault;
	/** Toggle pin/unpin for a specific model or effort option value */
	onTogglePinConfigOption?: (
		option: SessionConfigOption,
		value: string,
	) => void;
	traceVerbosity: TraceVerbosity;
	onTraceVerbosityChange: (value: TraceVerbosity) => void;
	/** Context window usage (shown as percentage indicator) */
	usage?: SessionUsage;
	/** Whether the agent supports image attachments */
	supportsImages?: boolean;
	/** Current agent ID (used to clear images on agent switch) */
	agentId: string;
	// Controlled component props (for broadcast commands)
	/** Current input text value */
	inputValue: string;
	/** Callback when input text changes */
	onInputChange: (value: string) => void;
	/** Currently attached files (images and non-image files) */
	attachedFiles: AttachedFile[];
	/** Callback when attached files change */
	onAttachedFilesChange: (files: AttachedFile[]) => void;
	/** Error information to display as overlay */
	errorInfo: ErrorInfo | null;
	/** Callback to clear the error */
	onClearError: () => void;
	/** Agent update notification (version update or migration) */
	agentUpdateNotification: AgentUpdateNotification | null;
	/** Callback to dismiss the agent update notification */
	onClearAgentUpdate: () => void;
	/** Messages array for input history navigation */
	messages: ChatMessage[];
	/** Queued chat selection snippets */
	selectedSnippets?: SelectedChatSnippet[];
	/** Remove a queued chat selection snippet */
	onRemoveSnippet?: (id: string) => void;
	/** Clear all queued chat selection snippets */
	onClearSelectedSnippets?: () => void;
	/** Imperative handle for toggling the model/effort picker via hotkey */
	modelPickerHandleRef?: React.MutableRefObject<ModelPickerHandle | null>;
}

/**
 * Input component for the chat view.
 *
 * Handles:
 * - Text input with auto-resize
 * - Mention dropdown (@-mentions)
 * - Slash command dropdown (/-commands)
 * - Auto-mention badge
 * - Hint overlay for slash commands
 * - Send/stop button
 * - Keyboard navigation
 */
export function InputArea({
	viewId,
	isSending,
	isSessionReady,
	isRestoringSession,
	sessionState = "initializing",
	bootStartedAtMs,
	hasActivePermission,
	hasActiveElicitation = false,
	agentLabel,
	availableCommands,
	chatVariant = "sidebar",
	floatingNoteContextMode = "first",
	onFloatingNoteContextCycle,
	attachActiveNote,
	onRemoveActiveNote,
	onAttachActiveNote,
	restoredMessage,
	suggestions,
	plugin,
	view,
	onSendMessage,
	onStopGeneration,
	onRestoredMessageConsumed,
	queuedSends,
	onCancelQueuedSend,
	modes,
	onModeChange,
	configOptions,
	onConfigOptionChange,
	pinnedModelDefault,
	onTogglePinConfigOption,
	traceVerbosity,
	onTraceVerbosityChange,
	usage,
	supportsImages = false,
	agentId,
	// Controlled component props
	inputValue,
	onInputChange,
	attachedFiles,
	onAttachedFilesChange,
	// Error overlay props
	errorInfo,
	onClearError,
	// Agent update notification props
	agentUpdateNotification,
	onClearAgentUpdate,
	// Input history
	messages,
	selectedSnippets = [],
	onRemoveSnippet,
	onClearSelectedSnippets,
	modelPickerHandleRef,
}: InputAreaProps) {
	const { mentions, commands: slashCommands } = suggestions;

	const showActiveNoteChip = composerShowsActiveNoteChip({
		hasActiveNote: !!mentions.activeNote,
	});

	const logger = getLogger();
	const settings = useSettings(plugin);
	const showEmojis = plugin.settings.displaySettings.showEmojis;

	// Unofficial Obsidian API (see src/types/obsidian-internals.d.ts)
	const obsidianSpellcheck =
		(plugin.app.vault.getConfig("spellcheck") as boolean | undefined) ??
		true;

	// Local state (hint and command are still local - not needed for broadcast)
	const [hintText, setHintText] = useState<string | null>(null);
	const [commandText, setCommandText] = useState<string>("");
	const [isDraggingOver, setIsDraggingOver] = useState(false);

	const { handleHistoryKeyDown, resetHistory } = useInputHistory(
		messages,
		onInputChange,
	);

	// Refs
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const dragCounterRef = useRef(0);

	const [isVoiceListening, setIsVoiceListening] = useState(false);
	const [audioLevel, setAudioLevel] = useState(0);
	const [voicePending, setVoicePending] = useState("");
	const [voiceLocked, setVoiceLocked] = useState("");
	const voiceAccumulatorRef = useRef(new VoiceTranscriptAccumulator());
	const voiceSinkGenerationRef = useRef({ current: 0 });
	const inputValueRef = useRef(inputValue);
	inputValueRef.current = inputValue;
	const isVoiceListeningRef = useRef(isVoiceListening);
	isVoiceListeningRef.current = isVoiceListening;
	const presenceLatch = useFloatingPresence();

	const syncVoiceHighlight = useCallback(() => {
		const parts = voiceAccumulatorRef.current.getHighlightParts();
		setVoiceLocked(parts.locked);
		setVoicePending(parts.pending);
	}, []);

	const finishVoiceListeningUi = useCallback(() => {
		setIsVoiceListening(false);
		setAudioLevel(0);
		setVoicePending("");
		setVoiceLocked("");
		presenceLatch?.release(ENGAGEMENT_VOICE_INPUT);
	}, [presenceLatch]);

	/**
	 * Stop Gemini Live. restoreTranscript keeps committed dictation in the
	 * input (Stop button). Turn-ending actions pass false so the previous
	 * utterance cannot refill the next prompt.
	 */
	const stopVoiceListening = useCallback(
		async (options?: { restoreTranscript?: boolean }) => {
			const restoreTranscript = options?.restoreTranscript !== false;
			const voiceInput = plugin.voiceInput;
			if (!restoreTranscript) {
				endVoiceTranscriptTurn(
					voiceAccumulatorRef.current,
					voiceSinkGenerationRef.current,
				);
			}
			if (!voiceInput?.isListening && !isVoiceListeningRef.current) {
				return;
			}
			if (voiceInput?.isListening) {
				await voiceInput.stopListening();
			}
			if (restoreTranscript) {
				onInputChange(voiceAccumulatorRef.current.discardInterim());
			}
			syncVoiceHighlight();
			finishVoiceListeningUi();
		},
		[plugin, onInputChange, finishVoiceListeningUi, syncVoiceHighlight],
	);

	// Clear attached files when agent changes
	useEffect(() => {
		onAttachedFilesChange([]);
	}, [agentId, onAttachedFilesChange]);

	/**
	 * Add multiple attachments at once with limit enforcement.
	 * Single state update avoids stale closure issues.
	 */
	const addAttachments = useCallback(
		(newFiles: AttachedFile[]) => {
			if (newFiles.length === 0) return;
			const remaining = MAX_ATTACHMENT_COUNT - attachedFiles.length;
			if (remaining <= 0) {
				new Notice(
					`[Agent Client] Maximum ${MAX_ATTACHMENT_COUNT} attachments allowed`,
				);
				return;
			}
			const toAdd = newFiles.slice(0, remaining);
			if (toAdd.length < newFiles.length) {
				new Notice(
					`[Agent Client] Maximum ${MAX_ATTACHMENT_COUNT} attachments allowed`,
				);
			}
			onAttachedFilesChange([...attachedFiles, ...toAdd]);
		},
		[attachedFiles, onAttachedFilesChange],
	);

	/**
	 * Remove a file from the attached files list.
	 */
	const removeFile = useCallback(
		(id: string) => {
			onAttachedFilesChange(attachedFiles.filter((f) => f.id !== id));
			textareaRef.current?.focus();
		},
		[attachedFiles, onAttachedFilesChange],
	);

	/**
	 * Remove a `@[[note]]` mention from the composer text (context chip ×),
	 * mirroring the attach-file chip's remove affordance.
	 */
	const removeMention = useCallback(
		(noteTitle: string) => {
			onInputChange(removeMentionFromText(inputValue, noteTitle));
			textareaRef.current?.focus();
		},
		[inputValue, onInputChange],
	);

	/**
	 * Convert a File to Base64 string.
	 */
	const fileToBase64 = useCallback(async (file: File): Promise<string> => {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => {
				const result = reader.result as string;
				// Extract base64 part from "data:image/png;base64,..."
				const base64 = result.split(",")[1];
				resolve(base64);
			};
			reader.onerror = reject;
			reader.readAsDataURL(file);
		});
	}, []);

	/**
	 * Convert image files to Base64 AttachedFile objects.
	 * Returns the converted attachments without updating state.
	 */
	const convertImagesToAttachments = useCallback(
		async (files: File[]): Promise<AttachedFile[]> => {
			const result: AttachedFile[] = [];
			for (const file of files) {
				if (file.size > MAX_IMAGE_SIZE_BYTES) {
					new Notice(
						`[Agent Client] Image too large (max ${MAX_IMAGE_SIZE_MB}MB)`,
					);
					continue;
				}
				try {
					const base64 = await fileToBase64(file);
					result.push({
						id: crypto.randomUUID(),
						kind: "image",
						data: base64,
						mimeType: file.type,
					});
				} catch (error) {
					getLogger().error("Failed to convert image:", error);
					new Notice("[Agent Client] Failed to attach image");
				}
			}
			return result;
		},
		[fileToBase64],
	);

	/**
	 * Convert files to resource_link AttachedFile objects.
	 * Returns the converted attachments without updating state.
	 */
	const convertFilesToAttachments = useCallback(
		(files: File[]): AttachedFile[] => {
			// Get file path via Electron's webUtils API (File.path was removed in Electron 32)
			// eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is a runtime-only module provided by Obsidian's host environment
			const { webUtils } = require("electron") as {
				webUtils: { getPathForFile: (file: File) => string };
			};
			const result: AttachedFile[] = [];
			for (const file of files) {
				const filePath = webUtils.getPathForFile(file);
				if (!filePath) {
					new Notice("[Agent Client] Could not determine file path");
					continue;
				}
				result.push({
					id: crypto.randomUUID(),
					kind: "file",
					mimeType: file.type || "application/octet-stream",
					name: file.name,
					path: filePath,
					size: file.size,
				});
			}
			return result;
		},
		[],
	);

	/**
	 * Handle paste event for file attachment.
	 * Images are embedded as Base64 if agent supports it, otherwise sent as resource_link.
	 * Non-image files are sent as resource_link.
	 */
	const handlePaste = useCallback(
		async (e: React.ClipboardEvent) => {
			const items = e.clipboardData?.items;
			if (!items) return;

			// Extract files from clipboard, split by type
			const imageFiles: File[] = [];
			const nonImageFiles: File[] = [];

			for (const item of Array.from(items)) {
				if (item.kind !== "file") continue;
				const file = item.getAsFile();
				if (!file) continue;

				if (
					SUPPORTED_IMAGE_TYPES.includes(
						item.type as SupportedImageType,
					)
				) {
					imageFiles.push(file);
				} else {
					nonImageFiles.push(file);
				}
			}

			if (imageFiles.length === 0 && nonImageFiles.length === 0) return;

			e.preventDefault();

			const newAttachments: AttachedFile[] = [];

			if (imageFiles.length > 0) {
				if (supportsImages) {
					newAttachments.push(
						...(await convertImagesToAttachments(imageFiles)),
					);
				} else {
					// Try resource_link fallback (works for files copied from Finder, not for screenshots)
					const converted = convertFilesToAttachments(imageFiles);
					if (converted.length > 0) {
						newAttachments.push(...converted);
					} else {
						new Notice(
							"[Agent Client] This agent does not support image paste. Try drag & drop instead.",
						);
					}
				}
			}

			if (nonImageFiles.length > 0) {
				newAttachments.push(
					...convertFilesToAttachments(nonImageFiles),
				);
			}

			addAttachments(newAttachments);
		},
		[
			supportsImages,
			convertImagesToAttachments,
			convertFilesToAttachments,
			addAttachments,
		],
	);

	/**
	 * Handle drag over event to allow drop.
	 */
	const handleDragOver = useCallback((e: React.DragEvent) => {
		if (e.dataTransfer?.types.includes("Files")) {
			e.preventDefault();
			e.dataTransfer.dropEffect = "copy";
		}
	}, []);

	/**
	 * Handle drag enter event for visual feedback.
	 * Uses counter to handle child element enter/leave correctly.
	 */
	const handleDragEnter = useCallback((e: React.DragEvent) => {
		if (e.dataTransfer?.types.includes("Files")) {
			e.preventDefault();
			dragCounterRef.current++;
			if (dragCounterRef.current === 1) {
				setIsDraggingOver(true);
			}
		}
	}, []);

	/**
	 * Handle drag leave event to reset visual feedback.
	 */
	const handleDragLeave = useCallback((_e: React.DragEvent) => {
		dragCounterRef.current--;
		if (dragCounterRef.current === 0) {
			setIsDraggingOver(false);
		}
	}, []);

	/**
	 * Handle drop event for file attachments.
	 * Images are embedded as Base64 if agent supports it, otherwise sent as resource_link.
	 * Non-image files are always sent as resource_link.
	 */
	const handleDrop = useCallback(
		async (e: React.DragEvent) => {
			dragCounterRef.current = 0;
			setIsDraggingOver(false);

			const files = e.dataTransfer?.files;
			if (!files || files.length === 0) return;

			e.preventDefault();

			const droppedFiles = Array.from(files);
			const imageFiles: File[] = [];
			const nonImageFiles: File[] = [];

			for (const file of droppedFiles) {
				if (
					SUPPORTED_IMAGE_TYPES.includes(
						file.type as SupportedImageType,
					)
				) {
					imageFiles.push(file);
				} else if (file.type || file.name) {
					nonImageFiles.push(file);
				}
			}

			// Convert all files, then update state once
			const newAttachments: AttachedFile[] = [];

			if (imageFiles.length > 0) {
				if (supportsImages) {
					newAttachments.push(
						...(await convertImagesToAttachments(imageFiles)),
					);
				} else {
					newAttachments.push(
						...convertFilesToAttachments(imageFiles),
					);
				}
			}

			if (nonImageFiles.length > 0) {
				newAttachments.push(
					...convertFilesToAttachments(nonImageFiles),
				);
			}

			addAttachments(newAttachments);
		},
		[
			supportsImages,
			convertImagesToAttachments,
			convertFilesToAttachments,
			addAttachments,
		],
	);

	/**
	 * Common logic for setting cursor position after text replacement.
	 */
	const setTextAndFocus = useCallback(
		(newText: string) => {
			onInputChange(newText);

			// Set cursor position to end of text
			window.setTimeout(() => {
				const textarea = textareaRef.current;
				if (textarea) {
					const cursorPos = newText.length;
					textarea.selectionStart = cursorPos;
					textarea.selectionEnd = cursorPos;
					textarea.focus();
				}
			}, 0);
		},
		[onInputChange],
	);

	/**
	 * Handle mention selection from dropdown.
	 */
	const selectMention = useCallback(
		(suggestion: NoteMetadata) => {
			const newText = mentions.selectSuggestion(inputValue, suggestion);
			setTextAndFocus(newText);
		},
		[mentions, inputValue, setTextAndFocus],
	);

	/**
	 * Handle slash command selection from dropdown.
	 */
	const handleSelectSlashCommand = useCallback(
		(command: SlashCommand) => {
			const newText = slashCommands.selectSuggestion(inputValue, command);
			onInputChange(newText);

			// Setup hint overlay if command has hint
			if (command.hint) {
				const cmdText = `/${command.name} `;
				setCommandText(cmdText);
				setHintText(command.hint);
			} else {
				// No hint - clear hint state
				setHintText(null);
				setCommandText("");
			}

			// Place cursor right after command name (before hint text)
			window.setTimeout(() => {
				const textarea = textareaRef.current;
				if (textarea) {
					const cursorPos = command.hint
						? `/${command.name} `.length
						: newText.length;
					textarea.selectionStart = cursorPos;
					textarea.selectionEnd = cursorPos;
					textarea.focus();
				}
			}, 0);
		},
		[slashCommands, inputValue, onInputChange],
	);

	/**
	 * Adjust textarea height based on content.
	 */
	const adjustTextareaHeight = useCallback(() => {
		const textarea = textareaRef.current;
		if (textarea) {
			// Remove previous dynamic height classes
			textarea.classList.remove(
				"agent-client-textarea-auto-height",
				"agent-client-textarea-expanded",
			);

			// Temporarily use auto to measure
			textarea.classList.add("agent-client-textarea-auto-height");
			const scrollHeight = textarea.scrollHeight;
			const minHeight = 80;
			const maxHeight = 300;

			// Calculate height
			const calculatedHeight = Math.max(
				minHeight,
				Math.min(scrollHeight, maxHeight),
			);

			// Apply expanded class if needed
			if (calculatedHeight > minHeight) {
				textarea.classList.add("agent-client-textarea-expanded");
				// Set CSS variable for dynamic height
				textarea.style.setProperty(
					"--textarea-height",
					`${calculatedHeight}px`,
				);
			} else {
				textarea.style.removeProperty("--textarea-height");
			}

			textarea.classList.remove("agent-client-textarea-auto-height");
		}
	}, []);

	/**
	 * Queue or send the current composer payload. Does not stop generation.
	 */
	const handleSend = useCallback(async () => {
		if (
			!inputValue.trim() &&
			attachedFiles.length === 0 &&
			selectedSnippets.length === 0
		)
			return;

		const messageToSend = inputValue.trim();
		const filesToSend =
			attachedFiles.length > 0 ? [...attachedFiles] : undefined;
		const snippetsToSend =
			selectedSnippets.length > 0 ? [...selectedSnippets] : undefined;

		await stopVoiceListening({ restoreTranscript: false });

		onInputChange("");
		onAttachedFilesChange([]);
		onClearSelectedSnippets?.();
		setHintText(null);
		setCommandText("");
		resetHistory();

		await onSendMessage(messageToSend, filesToSend, snippetsToSend);
	}, [
		inputValue,
		attachedFiles,
		selectedSnippets,
		onSendMessage,
		onInputChange,
		onAttachedFilesChange,
		onClearSelectedSnippets,
		resetHistory,
		stopVoiceListening,
	]);

	const handleStop = useCallback(async () => {
		await stopVoiceListening({ restoreTranscript: false });
		await onStopGeneration();
	}, [onStopGeneration, stopVoiceListening]);

	// Voice input
	const handleStartVoice = useCallback(() => {
		const voiceInput = plugin.voiceInput;
		if (!voiceInput) return;
		if (voiceInput.isListening || isVoiceListening) return;

		const acc = voiceAccumulatorRef.current;
		acc.begin(inputValue);
		syncVoiceHighlight();
		const sinkGeneration = voiceSinkGenerationRef.current;
		sinkGeneration.current += 1;
		const sinkId = sinkGeneration.current;
		const sink: TranscriptSink = {
			onInterim: (text) => {
				if (!isCurrentVoiceSink(sinkGeneration, sinkId)) return;
				const preview = acc.applyInterim(text);
				if (preview !== null) onInputChange(preview);
				syncVoiceHighlight();
			},
			onFinal: (text) => {
				if (!isCurrentVoiceSink(sinkGeneration, sinkId)) return;
				const committed = acc.applyFinal(text);
				if (committed !== null) onInputChange(committed);
				syncVoiceHighlight();
			},
			onError: (error) => {
				if (!isCurrentVoiceSink(sinkGeneration, sinkId)) return;
				onInputChange(acc.discardInterim());
				syncVoiceHighlight();
				new Notice("[Agent Client] Voice: " + error);
				finishVoiceListeningUi();
			},
		};
		void voiceInput.startListening(sink);
		setIsVoiceListening(true);
		presenceLatch?.hold(ENGAGEMENT_VOICE_INPUT);
		textareaRef.current?.focus();
	}, [
		plugin,
		inputValue,
		onInputChange,
		isVoiceListening,
		presenceLatch,
		finishVoiceListeningUi,
		syncVoiceHighlight,
	]);

	const handleVoiceStopAndSend = useCallback(async () => {
		const messageToSend = captureVoiceMessageForSend(inputValueRef.current);
		const filesToSend =
			attachedFiles.length > 0 ? [...attachedFiles] : undefined;

		await stopVoiceListening({ restoreTranscript: false });

		onInputChange("");
		onAttachedFilesChange([]);
		setHintText(null);
		setCommandText("");
		resetHistory();

		if (!messageToSend && (!filesToSend || filesToSend.length === 0)) {
			return;
		}
		await onSendMessage(messageToSend, filesToSend);
	}, [
		attachedFiles,
		stopVoiceListening,
		onInputChange,
		onAttachedFilesChange,
		resetHistory,
		onSendMessage,
	]);

	const prevInputValueRef = useRef(inputValue);
	useEffect(() => {
		const previous = prevInputValueRef.current;
		prevInputValueRef.current = inputValue;
		if (previous.trim() !== "" && inputValue === "") {
			void stopVoiceListening({ restoreTranscript: false });
		}
	}, [inputValue, stopVoiceListening]);

	// Poll mic amplitude while recording so the mic icon can draw level bars
	useEffect(() => {
		if (!isVoiceListening) {
			setAudioLevel(0);
			return;
		}
		let rafId = 0;
		const tick = () => {
			const level = plugin.voiceInput?.getAudioLevel() ?? 0;
			setAudioLevel(level);
			rafId = requestAnimationFrame(tick);
		};
		rafId = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(rafId);
	}, [isVoiceListening, plugin]);

	// Release presence hold if this input unmounts mid-dictation
	useEffect(() => {
		return () => {
			presenceLatch?.release(ENGAGEMENT_VOICE_INPUT);
		};
	}, [presenceLatch]);

	// Command palette: agent-client:voice-input-toggle
	const handleStartVoiceRef = useRef(handleStartVoice);
	const stopVoiceListeningRef = useRef(stopVoiceListening);
	handleStartVoiceRef.current = handleStartVoice;
	stopVoiceListeningRef.current = stopVoiceListening;

	useEffect(() => {
		if (!plugin.voiceInput) return;
		const workspace = plugin.app.workspace;
		const ws = workspace as unknown as {
			on: (
				name: string,
				callback: (targetViewId?: string) => void,
			) => { e?: unknown };
			offref: (ref: { e?: unknown }) => void;
		};
		const ref = ws.on(
			"agent-client:voice-input-toggle",
			(targetViewId?: string) => {
				if (targetViewId && targetViewId !== viewId) return;
				if (isVoiceListeningRef.current) {
					void stopVoiceListeningRef.current();
				} else {
					handleStartVoiceRef.current();
				}
			},
		);
		return () => {
			ws.offref(ref);
		};
	}, [plugin, viewId]);

	/**
	 * Handle dropdown keyboard navigation.
	 */
	const handleDropdownKeyPress = useCallback(
		(e: React.KeyboardEvent): boolean => {
			const isSlashCommandActive = slashCommands.isOpen;
			const isMentionActive = mentions.isOpen;

			if (!isSlashCommandActive && !isMentionActive) {
				return false;
			}

			// Arrow navigation
			if (e.key === "ArrowDown") {
				e.preventDefault();
				if (isSlashCommandActive) {
					slashCommands.navigate("down");
				} else {
					mentions.navigate("down");
				}
				return true;
			}

			if (e.key === "ArrowUp") {
				e.preventDefault();
				if (isSlashCommandActive) {
					slashCommands.navigate("up");
				} else {
					mentions.navigate("up");
				}
				return true;
			}

			// Select item (Enter or Tab)
			if (e.key === "Enter" || e.key === "Tab") {
				// Skip Enter during IME composition (allow Tab to still work)
				if (e.key === "Enter" && e.nativeEvent.isComposing) {
					return false;
				}
				e.preventDefault();
				if (isSlashCommandActive) {
					const selectedCommand =
						slashCommands.suggestions[slashCommands.selectedIndex];
					if (selectedCommand) {
						handleSelectSlashCommand(selectedCommand);
					}
				} else {
					const selectedSuggestion =
						mentions.suggestions[mentions.selectedIndex];
					if (selectedSuggestion) {
						selectMention(selectedSuggestion);
					}
				}
				return true;
			}

			// Close dropdown (Escape)
			if (e.key === "Escape") {
				e.preventDefault();
				if (isSlashCommandActive) {
					slashCommands.close();
				} else {
					mentions.close();
				}
				return true;
			}

			return false;
		},
		[slashCommands, mentions, handleSelectSlashCommand, selectMention],
	);

	// Send is allowed whenever there is a payload; ChatPanel queues if busy.
	const hasComposerContent =
		inputValue.trim() !== "" ||
		attachedFiles.length > 0 ||
		selectedSnippets.length > 0;
	const isSendDisabled = !hasComposerContent;

	/**
	 * Handle keyboard events in the textarea.
	 */
	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			// Handle dropdown navigation first
			if (handleDropdownKeyPress(e)) {
				return;
			}

			// Handle input history navigation (ArrowUp/ArrowDown)
			if (handleHistoryKeyDown(e, textareaRef.current)) {
				return;
			}

			if (
				composerEnterShouldSend(
					{
						key: e.key,
						shiftKey: e.shiftKey,
						metaKey: e.metaKey,
						ctrlKey: e.ctrlKey,
						isComposing: e.nativeEvent.isComposing,
					},
					settings.sendMessageShortcut,
				)
			) {
				e.preventDefault();
				/*
				 * While live dictation is active, Enter submits the current
				 * composer/transcript buffer (same path as the voice send
				 * control). Do not require the toolbar send button to be
				 * enabled: the buffer lives on the input ref and may include
				 * an in-flight interim. Shift+Enter still falls through as
				 * a newline.
				 */
				if (
					isVoiceListeningRef.current ||
					plugin.voiceInput?.isListening
				) {
					void handleVoiceStopAndSend();
					return;
				}
				if (!isSendDisabled) {
					void handleSend();
				}
			}
		},
		[
			handleDropdownKeyPress,
			handleHistoryKeyDown,
			isSendDisabled,
			handleSend,
			handleVoiceStopAndSend,
			plugin,
			settings.sendMessageShortcut,
		],
	);

	/**
	 * Handle input changes in the textarea.
	 */
	const handleInputChange = useCallback(
		(e: React.ChangeEvent<HTMLTextAreaElement>) => {
			const newValue = e.target.value;
			const cursorPosition = e.target.selectionStart || 0;

			onInputChange(newValue);

			// Hide hint overlay when user modifies the input
			if (hintText) {
				const expectedText = commandText + hintText;
				if (newValue !== expectedText) {
					setHintText(null);
					setCommandText("");
				}
			}

			// Update mention suggestions
			void mentions.updateSuggestions(newValue, cursorPosition);

			// Update slash command suggestions
			slashCommands.updateSuggestions(newValue, cursorPosition);
		},
		[logger, hintText, commandText, mentions, slashCommands, onInputChange],
	);

	// Adjust textarea height when input changes
	useEffect(() => {
		adjustTextareaHeight();
	}, [inputValue, adjustTextareaHeight]);

	// Auto-focus textarea on mount
	useEffect(() => {
		window.setTimeout(() => {
			if (textareaRef.current) {
				textareaRef.current.focus();
			}
		}, 0);
	}, []);

	// Restore message when provided (e.g., after cancellation)
	// Only restore if input is empty to avoid overwriting user's new input
	useEffect(() => {
		if (restoredMessage) {
			if (!inputValue.trim()) {
				onInputChange(restoredMessage);
				// Focus and place cursor at end
				window.setTimeout(() => {
					if (textareaRef.current) {
						textareaRef.current.focus();
						textareaRef.current.selectionStart =
							restoredMessage.length;
						textareaRef.current.selectionEnd =
							restoredMessage.length;
					}
				}, 0);
			}
			onRestoredMessageConsumed();
		}
	}, [restoredMessage, onRestoredMessageConsumed, inputValue, onInputChange]);

	const showConnectingBanner =
		!isSessionReady &&
		!isRestoringSession &&
		sessionState !== "error" &&
		(messages.length > 0 || queuedSends.length > 0);

	// Placeholder text
	const placeholder = isSessionReady
		? `Message ${agentLabel} - @ to mention notes${availableCommands.length > 0 ? ", / for commands" : ""}`
		: `Message ${agentLabel} — sends when connected`;

	return (
		<div className="agent-client-chat-input-container">
			{/* Error Overlay - displayed above input */}
			{errorInfo && (
				<ErrorBanner
					errorInfo={errorInfo}
					onClose={onClearError}
					showEmojis={showEmojis}
					view={view}
				/>
			)}

			{/* Agent Update Notification - hidden when error is showing */}
			{!errorInfo && agentUpdateNotification && (
				<ErrorBanner
					errorInfo={agentUpdateNotification}
					onClose={onClearAgentUpdate}
					showEmojis={showEmojis}
					view={view}
					variant={agentUpdateNotification.variant}
				/>
			)}

			{/* Mention Dropdown */}
			{mentions.isOpen && (
				<SuggestionPopup
					type="mention"
					items={mentions.suggestions}
					selectedIndex={mentions.selectedIndex}
					onSelect={selectMention}
					onClose={mentions.close}
				/>
			)}

			{/* Slash Command Dropdown */}
			{slashCommands.isOpen && (
				<SuggestionPopup
					type="slash-command"
					items={slashCommands.suggestions}
					selectedIndex={slashCommands.selectedIndex}
					onSelect={handleSelectSlashCommand}
					onClose={slashCommands.close}
				/>
			)}

			<SessionConnectingBanner
				visible={showConnectingBanner}
				agentId={agentId ?? ""}
				agentLabel={agentLabel}
				bootStartedAtMs={bootStartedAtMs ?? Date.now()}
				queuedCount={queuedSends.length}
			/>

			<QueuedSendStrip
				items={queuedSends}
				onCancel={onCancelQueuedSend}
			/>

			{/* Input Box - flexbox container with border */}
			<div
				className={`agent-client-chat-input-box ${isDraggingOver ? "agent-client-dragging-over" : ""}`}
				onDragOver={handleDragOver}
				onDragEnter={handleDragEnter}
				onDragLeave={handleDragLeave}
				onDrop={(e) => void handleDrop(e)}
			>
				<ComposerContextRow
					variant={chatVariant}
					activeNote={mentions.activeNote}
					showActiveNoteChip={showActiveNoteChip}
					isAttached={attachActiveNote}
					floatingNoteContextMode={floatingNoteContextMode}
					onCycleNoteContextMode={() =>
						onFloatingNoteContextCycle?.()
					}
					onRemoveActiveNote={onRemoveActiveNote}
					onAttachActiveNote={onAttachActiveNote}
					attachedFiles={attachedFiles}
					onRemoveFile={removeFile}
					message={inputValue}
					onRemoveMention={removeMention}
					selectedSnippets={selectedSnippets}
					onRemoveSnippet={onRemoveSnippet}
				/>

				{/* Inline voice controls (left) + Textarea with Hint Overlay */}
				<div className="agent-client-input-main-row">
					{plugin.voiceInput && (
						<VoiceInputInline
							isListening={isVoiceListening}
							audioLevel={audioLevel}
							onStart={handleStartVoice}
							onStop={() => void stopVoiceListening()}
							disabled={isRestoringSession}
						/>
					)}
					<div
						className={`agent-client-textarea-wrapper${voicePending ? " is-voice-pending" : ""}`}
					>
						<textarea
							ref={textareaRef}
							value={inputValue}
							onChange={handleInputChange}
							onKeyDown={handleKeyDown}
							onPaste={(e) => void handlePaste(e)}
							placeholder={placeholder}
							className={`agent-client-chat-input-textarea ${mentions.activeNote ? "has-auto-mention" : ""}`}
							rows={1}
							spellCheck={obsidianSpellcheck}
						/>
						{voicePending ? (
							<div
								className="agent-client-voice-transcript-overlay"
								aria-hidden="true"
							>
								<span className="agent-client-voice-locked">
									{voiceLocked}
								</span>
								<mark className="agent-client-voice-pending">
									{voicePending}
								</mark>
							</div>
						) : hintText ? (
							<div
								className="agent-client-hint-overlay"
								aria-hidden="true"
							>
								<span className="agent-client-invisible">
									{commandText}
								</span>
								<span className="agent-client-hint-text">
									{hintText}
								</span>
							</div>
						) : null}
					</div>
				</div>

				{/* Attachment Preview Strip (images + file references) */}
				<AttachmentStrip files={attachedFiles} onRemove={removeFile} />

				{/* Input Actions (Config Options / Mode Selector / Model Selector + Send Button) */}
				<InputToolbar
					isSending={isSending}
					isSendDisabled={isSendDisabled}
					hasContent={hasComposerContent}
					queuesOnSend={
						!isSessionReady ||
						isSending ||
						isRestoringSession ||
						hasActivePermission ||
						hasActiveElicitation
					}
					onSend={() => void handleSend()}
					onStop={() => void handleStop()}
					modes={modes}
					onModeChange={onModeChange}
					configOptions={configOptions}
					onConfigOptionChange={onConfigOptionChange}
					pinnedModelDefault={pinnedModelDefault}
					onTogglePinConfigOption={onTogglePinConfigOption}
					traceVerbosity={traceVerbosity}
					onTraceVerbosityChange={onTraceVerbosityChange}
					usage={usage}
					modelPickerHandleRef={modelPickerHandleRef}
					onModelPickerHotkeyClose={() => {
						textareaRef.current?.focus();
					}}
					hotkeyManager={plugin.app.hotkeyManager}
				/>
			</div>
		</div>
	);
}
