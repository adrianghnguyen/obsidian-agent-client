/**
 * Pure helpers for displaying tool calls (titles, subagent detection).
 * No React, no ACP SDK.
 */

import type { ChatMessage, ToolCallMessageContent } from "../types/chat";
import { isRawInputRecord } from "../utils/raw-input";

const SUBAGENT_TITLE_RE =
	/^(?:running?\s+|run\s+)?(task|agent|subagent|invoke_subagent)\b/i;
const GENERIC_SUBAGENT_TITLE_RE =
	/^(?:running?\s+|run\s+)?(?:invoke_subagent|subagent|task|agent)\s*$/i;

export interface SubagentDescriptor {
	role?: string;
	typeName?: string;
	prompt?: string;
}

/**
 * rawInput is normally normalized to an object at the ACP boundary, but
 * guard here too so a malformed value (e.g. a JSON string) can never crash
 * a render via `in` or property access.
 */
function safeRawInput(
	rawInput?: { [k: string]: unknown },
): { [k: string]: unknown } | undefined {
	return isRawInputRecord(rawInput) ? rawInput : undefined;
}

function readString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim().length > 0
		? value.trim()
		: undefined;
}

function toolNameFromRawInput(rawInput?: {
	[k: string]: unknown;
}): string | undefined {
	const raw = safeRawInput(rawInput);
	if (!raw) return undefined;
	return (
		readString(raw._toolName) ??
		readString(raw.toolName) ??
		readString(raw.name)
	);
}

/**
 * Extract structured subagent descriptors from `rawInput`, supporting:
 * - Antigravity `invoke_subagent` (`Subagents: [{ Role, TypeName, Prompt }]`
 *   or single `{ Role, TypeName, Prompt }`)
 * - Cursor / Claude (`{ subagentType, description, prompt }`)
 */
export function extractSubagentDescriptors(
	rawInput?: { [k: string]: unknown },
): SubagentDescriptor[] {
	const raw = safeRawInput(rawInput);
	if (!raw) return [];

	const list = Array.isArray(raw.Subagents)
		? raw.Subagents
		: Array.isArray(raw.subagents)
			? raw.subagents
			: null;
	if (list && list.length > 0) {
		const out: SubagentDescriptor[] = [];
		for (const item of list) {
			if (!isRawInputRecord(item)) continue;
			const role =
				readString(item.Role) ??
				readString(item.role) ??
				readString(item.description);
			const typeName =
				readString(item.TypeName) ??
				readString(item.typeName) ??
				readString(item.subagentType);
			const prompt = readString(item.Prompt) ?? readString(item.prompt);
			if (role || typeName || prompt) {
				out.push({ role, typeName, prompt });
			}
		}
		if (out.length > 0) return out;
	}

	const role = readString(raw.Role) ?? readString(raw.role);
	const typeName =
		readString(raw.TypeName) ??
		readString(raw.typeName) ??
		readString(raw.subagentType);
	const prompt = readString(raw.Prompt) ?? readString(raw.prompt);
	if (role || typeName) {
		return [{ role, typeName, prompt }];
	}
	return [];
}

/**
 * True when this tool call launched (or is) a nested/subagent task.
 */
export function isSubagentToolCall(
	call: Pick<
		ToolCallMessageContent,
		"subagent" | "title" | "rawInput" | "nestedCalls"
	>,
): boolean {
	if (call.subagent) return true;
	if (call.nestedCalls && call.nestedCalls.length > 0) return true;
	const title = readString(call.title ?? undefined);
	if (title && SUBAGENT_TITLE_RE.test(title)) return true;
	const rawInput = safeRawInput(call.rawInput);
	const toolName = toolNameFromRawInput(rawInput);
	if (
		toolName &&
		/^(task|agent|subagent|invoke_subagent)$/i.test(toolName)
	) {
		return true;
	}
	if (
		rawInput &&
		("subagentType" in rawInput ||
			Array.isArray(rawInput.Subagents) ||
			Array.isArray(rawInput.subagents) ||
			("TypeName" in rawInput && "Role" in rawInput))
	) {
		return true;
	}
	return false;
}

/**
 * Number of subagents represented by a subagent tool call (defaults to 1,
 * or the length of Antigravity's `rawInput.Subagents` batch).
 */
export function countSubagentsInCall(
	call: Pick<
		ToolCallMessageContent,
		"subagent" | "title" | "rawInput" | "nestedCalls"
	>,
): number {
	if (!isSubagentToolCall(call)) return 0;
	const descriptors = extractSubagentDescriptors(call.rawInput);
	return Math.max(1, descriptors.length);
}

/**
 * True when this tool call or any descendant in `nestedCalls` is still
 * pending or in progress.
 */
export function isToolCallInFlight(
	call: Pick<ToolCallMessageContent, "status" | "nestedCalls">,
): boolean {
	if (call.status === "in_progress" || call.status === "pending") {
		return true;
	}
	if (!call.nestedCalls || call.nestedCalls.length === 0) return false;
	return call.nestedCalls.some((child) => isToolCallInFlight(child));
}

/**
 * True when the latest assistant turn (after the most recent user message)
 * contains a subagent tool call that is still pending or in progress (including
 * nested child calls). Stops at the last user message so stale historical
 * turns never keep the session stuck in a busy state.
 */
export function hasActiveSubagentInLatestTurn(
	messages: readonly ChatMessage[],
): boolean {
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg.role === "user") break;
		for (const block of msg.content) {
			if (
				block.type === "tool_call" &&
				isSubagentToolCall(block) &&
				isToolCallInFlight(block)
			) {
				return true;
			}
		}
	}
	return false;
}

function formatSubagentDescriptorsTitle(
	descriptors: SubagentDescriptor[],
): string | undefined {
	if (descriptors.length === 0) return undefined;
	const labels = descriptors
		.map((d) => d.role ?? d.typeName)
		.filter((v): v is string => Boolean(v));
	if (labels.length === 0) {
		return descriptors.length === 1
			? "Subagent task"
			: `${descriptors.length} subagents`;
	}
	if (descriptors.length === 1) {
		return labels[0];
	}
	if (labels.length === 2 && labels[0].length + labels[1].length <= 56) {
		return `2 subagents: ${labels[0]}, ${labels[1]}`;
	}
	const remaining = descriptors.length - 1;
	return `${descriptors.length} subagents: ${labels[0]} (+${remaining} more)`;
}

export interface ToolCallTitleInput {
	title?: string | null;
	kind?: string;
	rawInput?: { [k: string]: unknown };
	subagent?: boolean;
	metaTitle?: string;
}

/**
 * Resolve a user-visible title. Subagent launches often arrive with an empty
 * or generic ACP `title` (such as `"Running invoke_subagent"`) and the
 * descriptive role/prompt in `_meta` or `rawInput`.
 */
export function resolveToolCallTitle(input: ToolCallTitleInput): string {
	const raw = safeRawInput(input.rawInput);
	const fromTitle = readString(input.title ?? undefined);
	const descriptors = extractSubagentDescriptors(raw);

	if (fromTitle && !GENERIC_SUBAGENT_TITLE_RE.test(fromTitle)) {
		return fromTitle;
	}

	const fromMeta = readString(input.metaTitle);
	if (fromMeta) return fromMeta;

	const fromSubagents = formatSubagentDescriptorsTitle(descriptors);
	if (fromSubagents) return fromSubagents;

	const fromDescription = readString(raw?.description);
	if (fromDescription) return fromDescription;

	const toolName = toolNameFromRawInput(raw);
	if (
		toolName &&
		!/^(task|agent|subagent|invoke_subagent)$/i.test(toolName)
	) {
		return toolName;
	}

	const fromPrompt = readString(raw?.prompt) ?? readString(raw?.Prompt);
	if (fromPrompt) {
		const firstLine = fromPrompt.split(/\r?\n/, 1)[0].trim();
		if (firstLine.length > 80) return `${firstLine.slice(0, 77)}...`;
		if (firstLine) return firstLine;
	}

	if (
		input.subagent ||
		(fromTitle && GENERIC_SUBAGENT_TITLE_RE.test(fromTitle)) ||
		(toolName && /^(task|agent|subagent|invoke_subagent)$/i.test(toolName))
	) {
		return "Subagent task";
	}

	if (input.kind && input.kind !== "other") {
		return input.kind.replace(/_/g, " ");
	}

	return "Tool";
}
