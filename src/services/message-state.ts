/**
 * Pure functions for message state updates.
 *
 * These functions are extracted from useMessages to keep the hook thin
 * and to allow independent testing. They handle message array transformations
 * for streaming updates, tool call management, and permission state.
 */

import type {
	ActiveElicitation,
	ActivePermission,
	ChatMessage,
	ElicitationMessageContent,
	MessageContent,
	PermissionOption,
	ToolCallMessageContent,
	ToolCallContent,
} from "../types/chat";
import type { SessionUpdate } from "../types/session";

export type { ToolCallMessageContent };

// ============================================================================
// Tool Call Merge
// ============================================================================

/**
 * Merge new tool call content into existing tool call.
 * Preserves existing values when new values are undefined.
 */
export function mergeToolCallContent(
	existing: ToolCallMessageContent,
	update: ToolCallMessageContent,
): ToolCallMessageContent {
	// Merge content arrays
	let mergedContent = existing.content || [];
	if (update.content !== undefined) {
		const newContent = update.content || [];

		// If new content contains diff, replace all old diffs
		const hasDiff = newContent.some((item) => item.type === "diff");
		if (hasDiff) {
			mergedContent = mergedContent.filter(
				(item) => item.type !== "diff",
			);
		}

		mergedContent = mergeContentBlocks(mergedContent, newContent);
	}

	let mergedNested = existing.nestedCalls;
	if (update.nestedCalls !== undefined) {
		mergedNested = mergeNestedCalls(
			existing.nestedCalls ?? [],
			update.nestedCalls,
		);
	}

	return {
		...existing,
		toolCallId: update.toolCallId,
		title: update.title !== undefined ? update.title : existing.title,
		kind: update.kind !== undefined ? update.kind : existing.kind,
		status: update.status !== undefined ? update.status : existing.status,
		content: mergedContent,
		locations:
			update.locations !== undefined
				? update.locations
				: existing.locations,
		rawInput:
			update.rawInput !== undefined &&
			Object.keys(update.rawInput).length > 0
				? update.rawInput
				: existing.rawInput,
		rawOutput:
			update.rawOutput !== undefined
				? update.rawOutput
				: existing.rawOutput,
		parentToolUseId:
			update.parentToolUseId !== undefined
				? update.parentToolUseId
				: existing.parentToolUseId,
		subagent:
			update.subagent !== undefined ? update.subagent : existing.subagent,
		nestedCalls: mergedNested,
		permissionRequest:
			update.permissionRequest !== undefined
				? update.permissionRequest
				: existing.permissionRequest,
	};
}

function mergeContentBlocks(
	existing: ToolCallContent[],
	incoming: ToolCallContent[],
): ToolCallContent[] {
	if (incoming.length === 0) return existing;
	const result = [...existing];
	for (const item of incoming) {
		const last = result[result.length - 1];
		if (item.type === "content" && last && last.type === "content") {
			result[result.length - 1] = {
				type: "content",
				text: last.text + item.text,
			};
		} else {
			result.push(item);
		}
	}
	return result;
}

function mergeNestedCalls(
	existing: ToolCallMessageContent[],
	incoming: ToolCallMessageContent[],
): ToolCallMessageContent[] {
	const result = [...existing];
	for (const child of incoming) {
		const idx = result.findIndex((c) => c.toolCallId === child.toolCallId);
		if (idx >= 0) {
			result[idx] = mergeToolCallContent(result[idx], child);
		} else {
			result.push(child);
		}
	}
	return result;
}

// ============================================================================
// Message Array Update Functions (for batching)
// ============================================================================

/**
 * Apply a "last assistant message" update to the messages array.
 * Creates a new assistant message if needed.
 */
export function applyUpdateLastMessage(
	prev: ChatMessage[],
	content: MessageContent,
): ChatMessage[] {
	if (prev.length === 0 || prev[prev.length - 1].role !== "assistant") {
		const newMessage: ChatMessage = {
			id: crypto.randomUUID(),
			role: "assistant",
			content: [content],
			timestamp: new Date(),
		};
		return [...prev, newMessage];
	}

	const lastMessage = prev[prev.length - 1];
	const updatedMessage = { ...lastMessage };

	if (content.type === "text" || content.type === "agent_thought") {
		const existingContentIndex = updatedMessage.content.findIndex(
			(c) => c.type === content.type,
		);
		if (existingContentIndex >= 0) {
			const existingContent =
				updatedMessage.content[existingContentIndex];
			if (
				existingContent.type === "text" ||
				existingContent.type === "agent_thought"
			) {
				updatedMessage.content[existingContentIndex] = {
					type: content.type,
					text: existingContent.text + content.text,
				};
			}
		} else {
			updatedMessage.content.push(content);
		}
	} else {
		const existingIndex = updatedMessage.content.findIndex(
			(c) => c.type === content.type,
		);
		if (existingIndex >= 0) {
			updatedMessage.content[existingIndex] = content;
		} else {
			updatedMessage.content.push(content);
		}
	}

	return [...prev.slice(0, -1), updatedMessage];
}

/**
 * Apply a "last user message" update to the messages array.
 * Creates a new user message if needed. Used for session/load history replay.
 */
export function applyUpdateUserMessage(
	prev: ChatMessage[],
	content: MessageContent,
): ChatMessage[] {
	if (prev.length === 0 || prev[prev.length - 1].role !== "user") {
		const newMessage: ChatMessage = {
			id: crypto.randomUUID(),
			role: "user",
			content: [content],
			timestamp: new Date(),
		};
		return [...prev, newMessage];
	}

	const lastMessage = prev[prev.length - 1];
	const updatedMessage = { ...lastMessage };

	if (content.type === "text") {
		const existingContentIndex = updatedMessage.content.findIndex(
			(c) => c.type === "text",
		);
		if (existingContentIndex >= 0) {
			const existingContent =
				updatedMessage.content[existingContentIndex];
			if (existingContent.type === "text") {
				updatedMessage.content[existingContentIndex] = {
					type: "text",
					text: existingContent.text + content.text,
				};
			}
		} else {
			updatedMessage.content.push(content);
		}
	} else {
		const existingIndex = updatedMessage.content.findIndex(
			(c) => c.type === content.type,
		);
		if (existingIndex >= 0) {
			updatedMessage.content[existingIndex] = content;
		} else {
			updatedMessage.content.push(content);
		}
	}

	return [...prev.slice(0, -1), updatedMessage];
}

/**
 * Walk a tool-call tree (top-level + nestedCalls). Returns true if `visit`
 * returns true (early exit).
 */
function walkToolCalls(
	calls: ToolCallMessageContent[],
	visit: (call: ToolCallMessageContent) => boolean,
): boolean {
	for (const call of calls) {
		if (visit(call)) return true;
		if (call.nestedCalls && walkToolCalls(call.nestedCalls, visit)) {
			return true;
		}
	}
	return false;
}

function toolCallsInMessage(message: ChatMessage): ToolCallMessageContent[] {
	return message.content.filter(
		(c): c is ToolCallMessageContent => c.type === "tool_call",
	);
}

function mapToolCallTree(
	calls: ToolCallMessageContent[],
	toolCallId: string,
	mapper: (call: ToolCallMessageContent) => ToolCallMessageContent,
): { next: ToolCallMessageContent[]; found: boolean } {
	let found = false;
	const next = calls.map((call) => {
		if (call.toolCallId === toolCallId) {
			found = true;
			return mapper(call);
		}
		if (call.nestedCalls && call.nestedCalls.length > 0) {
			const nested = mapToolCallTree(
				call.nestedCalls,
				toolCallId,
				mapper,
			);
			if (nested.found) {
				found = true;
				return { ...call, nestedCalls: nested.next };
			}
		}
		return call;
	});
	return { next, found };
}

function replaceToolCallsInMessage(
	message: ChatMessage,
	nextCalls: ToolCallMessageContent[],
): ChatMessage {
	let i = 0;
	return {
		...message,
		content: message.content.map((c) => {
			if (c.type !== "tool_call") return c;
			return nextCalls[i++] ?? c;
		}),
	};
}

function indexToolCallTree(
	calls: ToolCallMessageContent[],
	msgIdx: number,
	toolCallIndex: Map<string, number>,
): void {
	for (const call of calls) {
		toolCallIndex.set(call.toolCallId, msgIdx);
		if (call.nestedCalls) {
			indexToolCallTree(call.nestedCalls, msgIdx, toolCallIndex);
		}
	}
}

function updateToolCallInMessages(
	prev: ChatMessage[],
	toolCallId: string,
	toolCallIndex: Map<string, number>,
	mapper: (call: ToolCallMessageContent) => ToolCallMessageContent,
): ChatMessage[] | null {
	const hinted = toolCallIndex.get(toolCallId);
	const tryIndex = (msgIdx: number): ChatMessage[] | null => {
		if (msgIdx < 0 || msgIdx >= prev.length) return null;
		const mapped = mapToolCallTree(
			toolCallsInMessage(prev[msgIdx]),
			toolCallId,
			mapper,
		);
		if (!mapped.found) return null;
		const result = [...prev];
		result[msgIdx] = replaceToolCallsInMessage(prev[msgIdx], mapped.next);
		return result;
	};

	if (hinted !== undefined) {
		const hit = tryIndex(hinted);
		if (hit) return hit;
	}

	for (let i = 0; i < prev.length; i++) {
		if (i === hinted) continue;
		const hit = tryIndex(i);
		if (hit) {
			toolCallIndex.set(toolCallId, i);
			return hit;
		}
	}
	return null;
}

/**
 * Apply a tool call upsert to the messages array.
 * Nested calls (parentToolUseId) are stored on the parent tool call.
 */
export function applyUpsertToolCall(
	prev: ChatMessage[],
	content: ToolCallMessageContent,
	toolCallIndex: Map<string, number>,
): ChatMessage[] {
	const existing = updateToolCallInMessages(
		prev,
		content.toolCallId,
		toolCallIndex,
		(call) => mergeToolCallContent(call, content),
	);
	if (existing) return existing;

	const parentId = content.parentToolUseId;
	if (parentId && parentId !== content.toolCallId) {
		const nested = updateToolCallInMessages(
			prev,
			parentId,
			toolCallIndex,
			(parent) => ({
				...parent,
				subagent: parent.subagent ?? true,
				nestedCalls: mergeNestedCalls(parent.nestedCalls ?? [], [
					content,
				]),
			}),
		);
		if (nested) {
			const parentMsgIdx = toolCallIndex.get(parentId);
			if (parentMsgIdx !== undefined) {
				toolCallIndex.set(content.toolCallId, parentMsgIdx);
			}
			return nested;
		}
	}

	toolCallIndex.set(content.toolCallId, prev.length);
	if (content.nestedCalls) {
		indexToolCallTree(content.nestedCalls, prev.length, toolCallIndex);
	}
	return [
		...prev,
		{
			id: crypto.randomUUID(),
			role: "assistant" as const,
			content: [content],
			timestamp: new Date(),
		},
	];
}

/**
 * Append streamed text/thought to a parent tool call's content.
 * Returns null if the parent is not in the message list.
 */
export function appendNestedTranscript(
	prev: ChatMessage[],
	parentToolUseId: string,
	text: string,
	asThought: boolean,
	toolCallIndex: Map<string, number>,
): ChatMessage[] | null {
	return updateToolCallInMessages(
		prev,
		parentToolUseId,
		toolCallIndex,
		(parent) => {
			const incoming: ToolCallContent = {
				type: "content",
				text: asThought ? `*(thinking)* ${text}` : text,
			};
			return {
				...parent,
				content: mergeContentBlocks(parent.content ?? [], [incoming]),
			};
		},
	);
}

/**
 * Rebuild the tool call index from a messages array (including nested calls).
 */
export function rebuildToolCallIndex(
	messages: ChatMessage[],
	toolCallIndex: Map<string, number>,
): void {
	toolCallIndex.clear();
	messages.forEach((msg, msgIdx) => {
		indexToolCallTree(toolCallsInMessage(msg), msgIdx, toolCallIndex);
	});
}

/**
 * Replace an unnamed v1 `plan` block in the last assistant message,
 * or append one if none exists. Preserves named (`planId`) plan blocks.
 */
function applyLegacyPlanUpdate(
	prev: ChatMessage[],
	entries: Extract<MessageContent, { type: "plan" }>["entries"],
): ChatMessage[] {
	const block: MessageContent = {
		type: "plan",
		entries,
	};
	if (prev.length === 0 || prev[prev.length - 1].role !== "assistant") {
		return applyUpdateLastMessage(prev, block);
	}
	const lastMessage = prev[prev.length - 1];
	const existingIdx = lastMessage.content.findIndex(
		(c) => c.type === "plan" && c.planId === undefined,
	);
	if (existingIdx >= 0) {
		const updatedContent = [...lastMessage.content];
		updatedContent[existingIdx] = block;
		return [...prev.slice(0, -1), { ...lastMessage, content: updatedContent }];
	}
	return [
		...prev.slice(0, -1),
		{ ...lastMessage, content: [...lastMessage.content, block] },
	];
}

/**
 * Update a `plan_update` block in place by `planId` across the transcript,
 * or append to the last assistant message when first seen.
 */
function applyPlanUpdateById(
	prev: ChatMessage[],
	planId: string,
	plan: Extract<SessionUpdate, { type: "plan_update" }>["plan"],
): ChatMessage[] {
	const block: MessageContent =
		plan.kind === "items"
			? { type: "plan", planId, kind: "items", entries: plan.entries }
			: plan.kind === "markdown"
				? {
						type: "plan",
						planId,
						kind: "markdown",
						markdown: plan.content,
					}
				: { type: "plan", planId, kind: "file", uri: plan.uri };

	for (let i = prev.length - 1; i >= 0; i--) {
		const msg = prev[i];
		const blockIdx = msg.content.findIndex(
			(c) => c.type === "plan" && c.planId === planId,
		);
		if (blockIdx >= 0) {
			const updatedContent = [...msg.content];
			updatedContent[blockIdx] = block;
			const next = [...prev];
			next[i] = { ...msg, content: updatedContent };
			return next;
		}
	}

	if (prev.length === 0 || prev[prev.length - 1].role !== "assistant") {
		return [
			...prev,
			{
				id: crypto.randomUUID(),
				role: "assistant",
				content: [block],
				timestamp: new Date(),
			},
		];
	}

	const lastMessage = prev[prev.length - 1];
	return [
		...prev.slice(0, -1),
		{ ...lastMessage, content: [...lastMessage.content, block] },
	];
}

/**
 * Remove any `plan` block matching `planId` across the transcript.
 * Drops an assistant message if removing the plan leaves it empty.
 */
function applyPlanRemoved(prev: ChatMessage[], planId: string): ChatMessage[] {
	let changed = false;
	const next: ChatMessage[] = [];
	for (const msg of prev) {
		const filtered = msg.content.filter(
			(c) => !(c.type === "plan" && c.planId === planId),
		);
		if (filtered.length !== msg.content.length) {
			changed = true;
			if (filtered.length > 0) {
				next.push({ ...msg, content: filtered });
			}
		} else {
			next.push(msg);
		}
	}
	return changed ? next : prev;
}

/**
 * Append an elicitation question block to the last assistant message,
 * or create a new assistant message when needed.
 */
function applyElicitationRequest(
	prev: ChatMessage[],
	block: ElicitationMessageContent,
): ChatMessage[] {
	if (prev.length === 0 || prev[prev.length - 1].role !== "assistant") {
		return [
			...prev,
			{
				id: crypto.randomUUID(),
				role: "assistant",
				content: [block],
				timestamp: new Date(),
			},
		];
	}
	const lastMessage = prev[prev.length - 1];
	const existingIdx = lastMessage.content.findIndex(
		(c) => c.type === "elicitation" && c.requestId === block.requestId,
	);
	if (existingIdx >= 0) {
		const updatedContent = [...lastMessage.content];
		updatedContent[existingIdx] = block;
		return [...prev.slice(0, -1), { ...lastMessage, content: updatedContent }];
	}
	return [
		...prev.slice(0, -1),
		{ ...lastMessage, content: [...lastMessage.content, block] },
	];
}

/**
 * Update an existing elicitation block's active state and/or response.
 */
function applyElicitationUpdate(
	prev: ChatMessage[],
	update: Extract<SessionUpdate, { type: "elicitation_update" }>,
): ChatMessage[] {
	for (let i = prev.length - 1; i >= 0; i--) {
		const msg = prev[i];
		const idx = msg.content.findIndex(
			(c) => c.type === "elicitation" && c.requestId === update.requestId,
		);
		if (idx >= 0) {
			const existing = msg.content[idx] as ElicitationMessageContent;
			const updatedContent = [...msg.content];
			updatedContent[idx] = {
				...existing,
				isActive: update.isActive,
				response:
					update.response !== undefined
						? update.response
						: existing.response,
			};
			const next = [...prev];
			next[i] = { ...msg, content: updatedContent };
			return next;
		}
	}
	return prev;
}

/**
 * Decide whether an incoming session update should be ignored by the live
 * message transcript.
 *
 * - Ignores all updates while `ignoreUpdates` is enabled (e.g. during
 *   `session/load` when a local transcript is being restored).
 * - Ignores `user_message_chunk` while a prompt is in flight: `sendMessage`
 *   already appended the clean user message before calling `session/prompt`,
 *   so live `user_message_chunk` notifications (emitted by agents like
 *   `agy acp`) are echoes of the prompt blocks (including injected system
 *   instructions and auto-mention context). Outside an in-flight prompt,
 *   `user_message_chunk` remains enabled for `session/load` history replay.
 */
export function shouldIgnoreSessionUpdate(
	update: SessionUpdate,
	options: {
		ignoreUpdates: boolean;
		hasInflightPrompt: boolean;
	},
): boolean {
	if (options.ignoreUpdates) return true;
	if (update.type === "user_message_chunk" && options.hasInflightPrompt) {
		return true;
	}
	return false;
}

/**
 * Apply a single session update to the messages array.
 * Returns the same array reference if no change (session-level updates).
 */
export function applySingleUpdate(
	prev: ChatMessage[],
	update: SessionUpdate,
	toolCallIndex: Map<string, number>,
): ChatMessage[] {
	switch (update.type) {
		case "agent_message_chunk":
			if (update.parentToolUseId) {
				const nested = appendNestedTranscript(
					prev,
					update.parentToolUseId,
					update.text,
					false,
					toolCallIndex,
				);
				if (nested) return nested;
			}
			return applyUpdateLastMessage(prev, {
				type: "text",
				text: update.text,
			});
		case "agent_thought_chunk":
			if (update.parentToolUseId) {
				const nested = appendNestedTranscript(
					prev,
					update.parentToolUseId,
					update.text,
					true,
					toolCallIndex,
				);
				if (nested) return nested;
			}
			return applyUpdateLastMessage(prev, {
				type: "agent_thought",
				text: update.text,
			});
		case "user_message_chunk":
			return applyUpdateUserMessage(prev, {
				type: "text",
				text: update.text,
			});
		case "tool_call":
		case "tool_call_update":
			return applyUpsertToolCall(
				prev,
				{
					type: "tool_call",
					toolCallId: update.toolCallId,
					title: update.title,
					status: update.status || "pending",
					kind: update.kind,
					content: update.content,
					locations: update.locations,
					rawInput: update.rawInput,
					rawOutput: update.rawOutput,
					parentToolUseId: update.parentToolUseId,
					subagent: update.subagent,
					permissionRequest: update.permissionRequest,
				},
				toolCallIndex,
			);
		case "plan":
			return applyLegacyPlanUpdate(prev, update.entries);
		case "plan_update":
			return applyPlanUpdateById(prev, update.planId, update.plan);
		case "plan_removed":
			return applyPlanRemoved(prev, update.planId);
		case "elicitation_request":
			return applyElicitationRequest(prev, {
				type: "elicitation",
				requestId: update.requestId,
				toolCallId: update.toolCallId,
				message: update.message,
				fields: update.fields,
				isActive: update.isActive,
			});
		case "elicitation_update":
			return applyElicitationUpdate(prev, update);
		default:
			return prev;
	}
}

// ============================================================================
// Permission Helper Functions
// ============================================================================

/**
 * Find the active elicitation (interactive question) request from messages.
 */
export function findActiveElicitation(
	messages: ChatMessage[],
): ActiveElicitation | null {
	for (const message of messages) {
		for (const content of message.content) {
			if (
				content.type === "elicitation" &&
				content.isActive &&
				!content.response
			) {
				return {
					requestId: content.requestId,
					message: content.message,
					fields: content.fields,
				};
			}
		}
	}
	return null;
}

/**
 * Find the active permission request from messages.
 */
export function findActivePermission(
	messages: ChatMessage[],
): ActivePermission | null {
	let found: ActivePermission | null = null;
	for (const message of messages) {
		walkToolCalls(toolCallsInMessage(message), (call) => {
			const permission = call.permissionRequest;
			if (permission?.isActive) {
				found = {
					requestId: permission.requestId,
					toolCallId: call.toolCallId,
					options: permission.options,
				};
				return true;
			}
			return false;
		});
		if (found) return found;
	}
	return null;
}

/**
 * Select an option from the available options based on preferred kinds.
 */
export function selectOption(
	options: PermissionOption[],
	preferredKinds: PermissionOption["kind"][],
	fallback?: (option: PermissionOption) => boolean,
): PermissionOption | undefined {
	for (const kind of preferredKinds) {
		const match = options.find((opt) => opt.kind === kind);
		if (match) return match;
	}
	if (fallback) {
		const fallbackOption = options.find(fallback);
		if (fallbackOption) return fallbackOption;
	}
	return options[0];
}

/**
 * Mark any still-pending/in-progress tool calls (and nested calls) in the
 * latest assistant turn as aborted so cancelled turns stop showing spinners.
 * Returns the original array reference when nothing needed updating.
 */
export function abortInFlightToolCallsInLatestTurn(
	messages: ChatMessage[],
): ChatMessage[] {
	let changed = false;
	const abortCall = (
		call: ToolCallMessageContent,
	): ToolCallMessageContent => {
		let nestedChanged = false;
		const nextNested = call.nestedCalls?.map((child) => {
			const updated = abortCall(child);
			if (updated !== child) nestedChanged = true;
			return updated;
		});
		const inFlight =
			call.status === "in_progress" || call.status === "pending";
		if (!inFlight && !nestedChanged) return call;
		changed = true;
		return {
			...call,
			status: inFlight ? "failed" : call.status,
			rawOutput: inFlight
				? {
						...(call.rawOutput ?? {}),
						cancelled: true,
						message: "Tool call was cancelled before it finished.",
					}
				: call.rawOutput,
			nestedCalls: nestedChanged ? nextNested : call.nestedCalls,
		};
	};

	const next = [...messages];
	for (let i = next.length - 1; i >= 0; i--) {
		const msg = next[i];
		if (msg.role === "user") break;
		let msgChanged = false;
		const content = msg.content.map((block) => {
			if (block.type !== "tool_call") return block;
			const updated = abortCall(block);
			if (updated !== block) msgChanged = true;
			return updated;
		});
		if (msgChanged) {
			next[i] = { ...msg, content };
		}
	}
	return changed ? next : messages;
}

/**
 * Attach measured prompt duration to the last assistant message in the transcript.
 * No-op when there is no assistant message (e.g. empty agent response).
 */
export function applyTurnDurationToLastAssistant(
	messages: ChatMessage[],
	turnDurationMs: number,
): ChatMessage[] {
	if (!Number.isFinite(turnDurationMs) || turnDurationMs < 0) {
		return messages;
	}
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i].role === "assistant") {
			const next = [...messages];
			next[i] = { ...messages[i], turnDurationMs };
			return next;
		}
	}
	return messages;
}
