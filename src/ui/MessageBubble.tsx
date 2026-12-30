import * as React from "react";
const { useState, useEffect } = React;
import { setIcon } from "obsidian";
import type {
	ChatMessage,
	ElicitationResponse,
	MessageContent,
	SelectedChatSnippet,
	ToolCallMessageContent,
} from "../types/chat";
import { formatSnippetPreview } from "../services/chat-selection-context";
import type { AcpClient } from "../acp/acp-client";
import type AgentClientPlugin from "../plugin";
import { basenameMatchesMentionTitle } from "../utils/simple-search";
import type {
	ToolCallFailureAnalysis,
	TraceVerbosity,
} from "../types/settings";
import {
	groupTraceContent,
	hiddenBufferActiveLabel,
	hiddenTraceSummary,
	noisyToolGroupLabel,
	shouldRenderThought,
	thoughtExpandedByDefault,
	type HiddenTraceItem,
} from "../services/trace-verbosity";
import { isToolCallInFlight } from "../services/tool-call-display";
import { countFailedToolCalls } from "../services/tool-call-status";
import { MarkdownRenderer } from "./shared/MarkdownRenderer";
import { TerminalBlock } from "./TerminalBlock";
import { ToolCallBlock } from "./ToolCallBlock";
import { PlanBlock } from "./PlanBlock";
import { ElicitationBlock } from "./ElicitationBlock";
import { LucideIcon } from "./shared/IconButton";
import { CopyButton } from "./shared/CopyButton";
import { JumpToTopButton } from "./shared/JumpToTopButton";
import { ForkButton } from "./shared/ForkButton";
import { hasCopyableText } from "../utils/message-copy";
import { formatElapsedDuration } from "../utils/format-elapsed-duration";
import { AssistantVaultRefsRow } from "./MessageVaultRefsRow";

// ---------------------------------------------------------------------------
// TextWithMentions (internal helper)
// ---------------------------------------------------------------------------

interface TextWithMentionsProps {
	text: string;
	plugin: AgentClientPlugin;
	autoMentionContext?: {
		noteName: string;
		notePath: string;
		selection?: {
			fromLine: number;
			toLine: number;
		};
	};
	quotedSnippets?: SelectedChatSnippet[];
}

// Function to render text with @mentions and optional auto-mention
function TextWithMentions({
	text,
	plugin,
	autoMentionContext,
	quotedSnippets,
}: TextWithMentionsProps): React.ReactElement {
	// Match @[[filename]] format only
	const mentionRegex = /@\[\[([^\]]+)\]\]/g;
	const parts: React.ReactNode[] = [];

	// Add quoted chat snippets indicator if provided
	if (quotedSnippets && quotedSnippets.length > 0) {
		parts.push(
			<div
				key="quoted-snippets"
				className="agent-client-quoted-snippets-strip"
			>
				{quotedSnippets.map((snippet) => (
					<span
						key={snippet.id}
						className="agent-client-quoted-snippet-badge"
						title={`[${snippet.sourceLabel}]\n${snippet.text}`}
					>
						<span className="agent-client-quoted-snippet-source">
							{snippet.sourceLabel}
						</span>
						<span className="agent-client-quoted-snippet-preview">
							&ldquo;{formatSnippetPreview(snippet.text, 30)}
							&rdquo;
						</span>
					</span>
				))}
			</div>,
		);
	}

	// Add auto-mention badge first if provided
	if (autoMentionContext) {
		const displayText = autoMentionContext.selection
			? `@${autoMentionContext.noteName}:${autoMentionContext.selection.fromLine}-${autoMentionContext.selection.toLine}`
			: `@${autoMentionContext.noteName}`;

		parts.push(
			<span
				key="auto-mention"
				className="agent-client-text-mention"
				onClick={() => {
					void plugin.app.workspace.openLinkText(
						autoMentionContext.notePath,
						"",
					);
				}}
			>
				{displayText}
			</span>,
		);
		parts.push("\n");
	}

	let lastIndex = 0;
	let match;

	while ((match = mentionRegex.exec(text)) !== null) {
		// Add text before the mention
		if (match.index > lastIndex) {
			parts.push(text.slice(lastIndex, match.index));
		}

		// Extract filename from [[brackets]]
		const noteName = match[1];

		// Check if file actually exists
		const markdownFiles = plugin.app.vault.getMarkdownFiles();
		const file =
			markdownFiles.find((f) => f.basename === noteName) ??
			markdownFiles.find((f) =>
				basenameMatchesMentionTitle(f.basename, noteName),
			);

		if (file) {
			// File exists - render as clickable mention
			parts.push(
				<span
					key={match.index}
					className="agent-client-text-mention"
					onClick={() => {
						void plugin.app.workspace.openLinkText(file.path, "");
					}}
				>
					@{noteName}
				</span>,
			);
		} else {
			// File doesn't exist - render as plain text
			parts.push(`@${noteName}`);
		}

		lastIndex = match.index + match[0].length;
	}

	// Add any remaining text
	if (lastIndex < text.length) {
		parts.push(text.slice(lastIndex));
	}

	return <div className="agent-client-text-with-mentions">{parts}</div>;
}

// ---------------------------------------------------------------------------
// CollapsibleThought (internal helper)
// ---------------------------------------------------------------------------

interface CollapsibleThoughtProps {
	text: string;
	plugin: AgentClientPlugin;
	expandedByDefault: boolean;
}

function CollapsibleThought({
	text,
	plugin,
	expandedByDefault,
}: CollapsibleThoughtProps) {
	const [isExpanded, setIsExpanded] = useState(expandedByDefault);
	const showEmojis = plugin.settings.displaySettings.showEmojis;

	useEffect(() => {
		setIsExpanded(expandedByDefault);
	}, [expandedByDefault]);

	return (
		<div
			className="agent-client-collapsible-thought"
			onClick={() => setIsExpanded(!isExpanded)}
		>
			<div className="agent-client-collapsible-thought-header">
				{showEmojis && (
					<LucideIcon
						name="lightbulb"
						className="agent-client-collapsible-thought-label-icon"
					/>
				)}
				Thinking
				<LucideIcon
					name={isExpanded ? "chevron-down" : "chevron-right"}
					className="agent-client-collapsible-thought-icon"
				/>
			</div>
			{isExpanded && (
				<div className="agent-client-collapsible-thought-content">
					<MarkdownRenderer text={text} plugin={plugin} />
				</div>
			)}
		</div>
	);
}

// ---------------------------------------------------------------------------
// ContentBlock (internal helper, formerly MessageContentRenderer)
// ---------------------------------------------------------------------------

interface ContentBlockProps {
	content: MessageContent;
	plugin: AgentClientPlugin;
	messageRole?: "user" | "assistant";
	terminalClient?: AcpClient;
	sessionId?: string | null;
	traceVerbosity: TraceVerbosity;
	toolCallFailureAnalysis: ToolCallFailureAnalysis;
	/** Callback to approve a permission request */
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	) => Promise<void>;
	/** Callback to respond to an elicitation / interactive question */
	onRespondElicitation?: (
		requestId: string,
		response: ElicitationResponse,
	) => Promise<void>;
	onQuickReply?: (text: string) => void;
	isSending?: boolean;
}

function ContentBlock({
	content,
	plugin,
	messageRole,
	terminalClient,
	sessionId,
	traceVerbosity,
	toolCallFailureAnalysis,
	onApprovePermission,
	onRespondElicitation,
	onQuickReply,
	isSending,
}: ContentBlockProps) {
	switch (content.type) {
		case "text":
			// User messages: render with mention support
			// Assistant messages: render as markdown
			if (messageRole === "user") {
				return <TextWithMentions text={content.text} plugin={plugin} />;
			}
			return <MarkdownRenderer text={content.text} plugin={plugin} />;

		case "text_with_context":
			// User messages with auto-mention context and/or quoted snippets
			return (
				<TextWithMentions
					text={content.text}
					autoMentionContext={content.autoMentionContext}
					quotedSnippets={content.quotedSnippets}
					plugin={plugin}
				/>
			);

		case "agent_thought":
			if (!shouldRenderThought(traceVerbosity)) {
				return null;
			}
			return (
				<CollapsibleThought
					text={content.text}
					plugin={plugin}
					expandedByDefault={thoughtExpandedByDefault(traceVerbosity)}
				/>
			);

		case "tool_call":
			return (
				<ToolCallBlock
					content={content}
					plugin={plugin}
					terminalClient={terminalClient}
					sessionId={sessionId}
					traceVerbosity={traceVerbosity}
					toolCallFailureAnalysis={toolCallFailureAnalysis}
					onApprovePermission={onApprovePermission}
					onQuickReply={onQuickReply}
					isSending={isSending}
				/>
			);

		case "plan":
			return (
				<PlanBlock
					content={content}
					plugin={plugin}
					onQuickReply={onQuickReply}
					isSending={isSending}
				/>
			);

		case "elicitation":
			return (
				<ElicitationBlock
					content={content}
					plugin={plugin}
					onRespondElicitation={onRespondElicitation}
				/>
			);

		case "terminal":
			return (
				<TerminalBlock
					terminalId={content.terminalId}
					terminalClient={terminalClient || null}
				/>
			);

		case "image":
			return (
				<div className="agent-client-message-image">
					<img
						src={`data:${content.mimeType};base64,${content.data}`}
						alt="Attached image"
						className="agent-client-message-image-thumbnail"
					/>
				</div>
			);

		case "resource_link":
			return (
				<div className="agent-client-message-resource-link">
					<span
						className="agent-client-message-resource-link-icon"
						ref={(el) => {
							if (el) setIcon(el, "file");
						}}
					/>
					<span className="agent-client-message-resource-link-name">
						{content.name}
					</span>
				</div>
			);

		case "connection_error":
			return (
				<div className="agent-client-chat-error-container">
					<h4 className="agent-client-chat-error-title">
						{content.title}
					</h4>
					<p className="agent-client-chat-error-message">
						{content.message}
					</p>
					{content.suggestion && (
						<p className="agent-client-chat-error-suggestion">
							{content.suggestion}
						</p>
					)}
					{content.link && (
						<a
							className="agent-client-error-overlay-link"
							href={content.link.url}
							target="_blank"
							rel="noopener noreferrer"
						>
							{content.link.text}
						</a>
					)}
				</div>
			);

		default:
			return <span>Unsupported content type</span>;
	}
}

// ---------------------------------------------------------------------------
// MessageBubble (exported, formerly MessageRenderer)
// ---------------------------------------------------------------------------

export interface MessageBubbleProps {
	message: ChatMessage;
	plugin: AgentClientPlugin;
	terminalClient?: AcpClient;
	sessionId?: string | null;
	traceVerbosity: TraceVerbosity;
	toolCallFailureAnalysis: ToolCallFailureAnalysis;
	showLinkedNotesOnAssistantMessages: boolean;
	/** Callback to approve a permission request */
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	) => Promise<void>;
	/** Callback to respond to an elicitation / interactive question */
	onRespondElicitation?: (
		requestId: string,
		response: ElicitationResponse,
	) => Promise<void>;
	/** Fork this message into a sibling chat. */
	onFork?: (messageId: string) => void;
	/** True while this message is still streaming. */
	forkDisabled?: boolean;
	onQuickReply?: (text: string) => void;
	isSending?: boolean;
}

function noisyKindIconName(kind: string): string {
	switch (kind) {
		case "read":
			return "book-open";
		case "search":
			return "search";
		case "fetch":
			return "globe";
		case "execute":
			return "square-terminal";
		case "think":
			return "message-circle-more";
		default:
			return "hammer";
	}
}

interface NoisyToolGroupProps {
	kind: string;
	items: ToolCallMessageContent[];
	plugin: AgentClientPlugin;
	terminalClient?: AcpClient;
	sessionId?: string | null;
	traceVerbosity: TraceVerbosity;
	toolCallFailureAnalysis: ToolCallFailureAnalysis;
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	) => Promise<void>;
}

function HiddenTraceGroup({
	items,
	plugin,
	terminalClient,
	sessionId,
	traceVerbosity,
	toolCallFailureAnalysis,
	onApprovePermission,
}: {
	items: HiddenTraceItem[];
	plugin: AgentClientPlugin;
	terminalClient?: AcpClient;
	sessionId?: string | null;
	traceVerbosity: TraceVerbosity;
	toolCallFailureAnalysis: ToolCallFailureAnalysis;
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	) => Promise<void>;
}) {
	const [expanded, setExpanded] = useState(false);
	const showEmojis = plugin.settings.displaySettings.showEmojis;
	const failedCount = countFailedToolCalls(
		items.filter(
			(item): item is ToolCallMessageContent => item.type === "tool_call",
		),
		{ includeUnexplained: toolCallFailureAnalysis === "strict" },
	);
	const inFlight = items.some(
		(item) => item.type === "tool_call" && isToolCallInFlight(item),
	);
	const label =
		inFlight && items.length > 0
			? hiddenBufferActiveLabel(items)
			: hiddenTraceSummary(items);

	return (
		<div
			className={`agent-client-noisy-tool-group agent-client-hidden-trace${inFlight ? " agent-client-hidden-trace-active" : ""}`}
		>
			<div
				className="agent-client-noisy-tool-group-header"
				role="button"
				tabIndex={0}
				aria-expanded={expanded}
				aria-label={`${label}${failedCount > 0 ? `, ${failedCount} failed` : ""}`}
				onClick={() => setExpanded((v) => !v)}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						setExpanded((v) => !v);
					}
				}}
			>
				{(inFlight || showEmojis) && (
					<LucideIcon
						name={inFlight ? "loader" : "ellipsis"}
						className="agent-client-noisy-tool-group-icon"
					/>
				)}
				<span className="agent-client-noisy-tool-group-title">
					{label}
				</span>
				{failedCount > 0 && (
					<span className="agent-client-noisy-tool-group-failed">
						{failedCount} failed
					</span>
				)}
				<LucideIcon
					name={expanded ? "chevron-down" : "chevron-right"}
					className="agent-client-noisy-tool-group-chevron"
				/>
			</div>
			{expanded && (
				<div className="agent-client-noisy-tool-group-items agent-client-turn-buffer-expanded">
					{groupTraceContent(items, "compact").map((group, gIdx) => {
						if (group.type === "noisyTools") {
							return (
								<NoisyToolGroup
									key={group.items[0]?.toolCallId ?? gIdx}
									kind={group.kind}
									items={group.items}
									plugin={plugin}
									terminalClient={terminalClient}
									sessionId={sessionId}
									traceVerbosity="compact"
									toolCallFailureAnalysis={
										toolCallFailureAnalysis
									}
									onApprovePermission={onApprovePermission}
								/>
							);
						}
						if (
							group.type === "single" &&
							group.item.type === "agent_thought"
						) {
							return (
								<CollapsibleThought
									key={`thought-${gIdx}`}
									text={group.item.text}
									plugin={plugin}
									expandedByDefault={false}
								/>
							);
						}
						if (
							group.type === "single" &&
							group.item.type === "tool_call"
						) {
							return (
								<ToolCallBlock
									key={group.item.toolCallId}
									content={group.item}
									plugin={plugin}
									terminalClient={terminalClient}
									sessionId={sessionId}
									traceVerbosity="compact"
									toolCallFailureAnalysis={
										toolCallFailureAnalysis
									}
									onApprovePermission={onApprovePermission}
								/>
							);
						}
						return null;
					})}
				</div>
			)}
		</div>
	);
}

function NoisyToolGroup({
	kind,
	items,
	plugin,
	terminalClient,
	sessionId,
	traceVerbosity,
	toolCallFailureAnalysis,
	onApprovePermission,
}: NoisyToolGroupProps) {
	const [expanded, setExpanded] = useState(false);
	const showEmojis = plugin.settings.displaySettings.showEmojis;
	const failedCount = countFailedToolCalls(items, {
		includeUnexplained: toolCallFailureAnalysis === "strict",
	});
	const inFlight = items.some((item) => isToolCallInFlight(item));
	const label = `${noisyToolGroupLabel(kind)} \u00b7 ${items.length}`;

	return (
		<div
			className={`agent-client-noisy-tool-group${inFlight ? " agent-client-hidden-trace-active" : ""}`}
		>
			<div
				className="agent-client-noisy-tool-group-header"
				role="button"
				tabIndex={0}
				aria-expanded={expanded}
				aria-label={`${label}${failedCount > 0 ? `, ${failedCount} failed` : ""}`}
				onClick={() => setExpanded((v) => !v)}
				onKeyDown={(e) => {
					if (e.key === "Enter" || e.key === " ") {
						e.preventDefault();
						setExpanded((v) => !v);
					}
				}}
			>
				{(inFlight || showEmojis) && (
					<LucideIcon
						name={inFlight ? "loader" : noisyKindIconName(kind)}
						className="agent-client-noisy-tool-group-icon"
					/>
				)}
				<span className="agent-client-noisy-tool-group-title">
					{label}
				</span>
				{failedCount > 0 && (
					<span className="agent-client-noisy-tool-group-failed">
						{failedCount} failed
					</span>
				)}
				<LucideIcon
					name={expanded ? "chevron-down" : "chevron-right"}
					className="agent-client-noisy-tool-group-chevron"
				/>
			</div>
			{expanded && (
				<div className="agent-client-noisy-tool-group-items">
					{items.map((content) => (
						<ToolCallBlock
							key={content.toolCallId}
							content={content}
							plugin={plugin}
							terminalClient={terminalClient}
							sessionId={sessionId}
							traceVerbosity={traceVerbosity}
							toolCallFailureAnalysis={toolCallFailureAnalysis}
							onApprovePermission={onApprovePermission}
						/>
					))}
				</div>
			)}
		</div>
	);
}

export const MessageBubble = React.memo(function MessageBubble({
	message,
	plugin,
	terminalClient,
	sessionId,
	traceVerbosity,
	toolCallFailureAnalysis,
	showLinkedNotesOnAssistantMessages,
	onApprovePermission,
	onRespondElicitation,
	onFork,
	forkDisabled,
	onQuickReply,
	isSending,
}: MessageBubbleProps) {
	const groups = groupTraceContent(message.content, traceVerbosity);
	const vaultRefMessages = message.role === "assistant" ? [message] : [];
	const canCopy = hasCopyableText(message.content);
	const showActions = Boolean(onFork) || canCopy;
	const roleClass =
		message.role === "user"
			? "agent-client-message-user"
			: "agent-client-message-assistant";
	const turnDurationMs = message.turnDurationMs;
	const turnDurationLabel =
		message.role === "assistant" &&
		turnDurationMs != null &&
		Number.isFinite(turnDurationMs)
			? formatElapsedDuration(turnDurationMs)
			: null;

	return (
		<div
			className={`agent-client-message-renderer ${roleClass}${canCopy ? " agent-client-message-has-copy" : ""}${showActions ? " agent-client-message-has-actions" : ""}${turnDurationLabel ? " agent-client-message-has-turn-duration" : ""}`}
			title={
				turnDurationLabel
					? `Turn completed in ${turnDurationLabel}`
					: undefined
			}
		>
			{turnDurationLabel && (
				<span
					className="agent-client-message-turn-duration"
					aria-hidden="true"
				>
					{turnDurationLabel}
				</span>
			)}
			{groups.map((group, idx) => {
				if (group.type === "attachments") {
					return (
						<div
							key={idx}
							className="agent-client-message-images-strip"
						>
							{group.items.map((content, imgIdx) => (
								<ContentBlock
									key={imgIdx}
									content={content}
									plugin={plugin}
									messageRole={message.role}
									terminalClient={terminalClient}
									sessionId={sessionId}
									traceVerbosity={traceVerbosity}
									toolCallFailureAnalysis={
										toolCallFailureAnalysis
									}
									onApprovePermission={onApprovePermission}
								/>
							))}
						</div>
					);
				}
				if (group.type === "hiddenTrace") {
					return (
						<HiddenTraceGroup
							key={
								group.items[0]?.type === "tool_call"
									? group.items[0].toolCallId
									: idx
							}
							items={group.items}
							plugin={plugin}
							terminalClient={terminalClient}
							sessionId={sessionId}
							traceVerbosity={traceVerbosity}
							toolCallFailureAnalysis={toolCallFailureAnalysis}
							onApprovePermission={onApprovePermission}
						/>
					);
				}
				if (group.type === "noisyTools") {
					return (
						<NoisyToolGroup
							key={group.items[0]?.toolCallId ?? idx}
							kind={group.kind}
							items={group.items}
							plugin={plugin}
							terminalClient={terminalClient}
							sessionId={sessionId}
							traceVerbosity={traceVerbosity}
							toolCallFailureAnalysis={toolCallFailureAnalysis}
							onApprovePermission={onApprovePermission}
						/>
					);
				}
				return (
					<div key={idx}>
						<ContentBlock
							content={group.item}
							plugin={plugin}
							messageRole={message.role}
							terminalClient={terminalClient}
							sessionId={sessionId}
							traceVerbosity={traceVerbosity}
							toolCallFailureAnalysis={toolCallFailureAnalysis}
							onApprovePermission={onApprovePermission}
							onRespondElicitation={onRespondElicitation}
							onQuickReply={onQuickReply}
							isSending={isSending}
						/>
					</div>
				);
			})}
			{message.role === "assistant" && (
				<AssistantVaultRefsRow
					messages={vaultRefMessages}
					plugin={plugin}
					enabled={showLinkedNotesOnAssistantMessages}
				/>
			)}
			{showActions && (
				<div className="agent-client-message-actions">
					{message.role === "assistant" && <JumpToTopButton />}
					{canCopy && <CopyButton contents={message.content} />}
					{onFork && (
						<ForkButton
							disabled={forkDisabled}
							onClick={() => onFork(message.id)}
						/>
					)}
				</div>
			)}
		</div>
	);
});
