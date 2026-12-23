/**
 * Cursor ACP vendor extensions (`cursor/task`, `cursor/create_plan`,
 * `cursor/ask_question`). These are not part of the ACP spec; method names
 * do not start with `_`. Keep this file SDK-free so converters are testable.
 */

import type { ToolCall } from "../types/session";
import type {
	ElicitationField,
	ElicitationOption,
	ElicitationResponse,
	ToolKind,
} from "../types/chat";

export interface CursorTaskParams {
	toolCallId: string;
	description: string;
	prompt: string;
	subagentType: string;
	model?: string;
	agentId?: string;
	durationMs?: number;
}

export interface CursorCreatePlanParams {
	toolCallId: string;
	name?: string;
	overview?: string;
	plan: string;
	todos?: Array<{ id: string; content: string; status: string }>;
}

export interface CursorAskQuestionOption {
	id?: string;
	value?: string;
	label?: string;
	title?: string;
}

export interface CursorAskQuestionItem {
	id?: string;
	prompt?: string;
	question?: string;
	title?: string;
	options?: CursorAskQuestionOption[];
	multiSelect?: boolean;
	allowOther?: boolean;
}

export interface CursorAskQuestionParams {
	toolCallId: string;
	title?: string;
	prompt?: string;
	options?: CursorAskQuestionOption[];
	multiSelect?: boolean;
	allowOther?: boolean;
	questions?: CursorAskQuestionItem[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
	if (value && typeof value === "object" && !Array.isArray(value)) {
		return value as Record<string, unknown>;
	}
	return null;
}

function readString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value)
		? value
		: undefined;
}

function formatSubagentType(value: unknown): string {
	if (typeof value === "string" && value.length > 0) return value;
	const record = asRecord(value);
	const custom = readString(record?.custom);
	if (custom) return custom;
	return "unspecified";
}

function kindForSubagentType(subagentType: string): ToolKind {
	switch (subagentType) {
		case "explore":
			return "search";
		case "shell":
		case "computer_use":
		case "vm_setup_helper":
			return "execute";
		case "browser_use":
			return "fetch";
		default:
			return "other";
	}
}

/**
 * Lenient parser for `cursor/task` params. Throws if toolCallId is missing
 * so the SDK can surface a protocol error instead of silently dropping.
 */
export function parseCursorTaskParams(params: unknown): CursorTaskParams {
	const record = asRecord(params);
	const toolCallId = readString(record?.toolCallId)?.trim();
	if (!record || !toolCallId) {
		throw new Error("cursor/task requires toolCallId");
	}
	const subagentType = formatSubagentType(record.subagentType);
	return {
		toolCallId,
		description: readString(record.description)?.trim() || "Subagent task",
		prompt: readString(record.prompt) ?? "",
		subagentType,
		model: readString(record.model),
		agentId: readString(record.agentId),
		durationMs: readNumber(record.durationMs),
	};
}

export function parseCursorCreatePlanParams(
	params: unknown,
): CursorCreatePlanParams {
	const record = asRecord(params);
	const toolCallId = readString(record?.toolCallId)?.trim();
	if (!record || !toolCallId) {
		throw new Error("cursor/create_plan requires toolCallId");
	}
	return {
		toolCallId,
		name: readString(record.name),
		overview: readString(record.overview),
		plan: readString(record.plan) ?? "",
		todos: Array.isArray(record.todos)
			? (record.todos as CursorCreatePlanParams["todos"])
			: undefined,
	};
}

function parseCursorQuestionOptions(
	raw: unknown,
): CursorAskQuestionOption[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const options: CursorAskQuestionOption[] = [];
	for (const entry of raw) {
		if (typeof entry === "string" && entry.trim().length > 0) {
			options.push({ value: entry, label: entry });
			continue;
		}
		const rec = asRecord(entry);
		if (!rec) continue;
		const id = readString(rec.id);
		const value = readString(rec.value);
		const label = readString(rec.label);
		const title = readString(rec.title);
		if (id || value || label || title) {
			options.push({ id, value, label, title });
		}
	}
	return options.length > 0 ? options : undefined;
}

function readBoolean(value: unknown): boolean | undefined {
	return typeof value === "boolean" ? value : undefined;
}

export function parseCursorAskQuestionParams(
	params: unknown,
): CursorAskQuestionParams {
	const record = asRecord(params);
	const toolCallId = readString(record?.toolCallId)?.trim();
	if (!record || !toolCallId) {
		throw new Error("cursor/ask_question requires toolCallId");
	}

	let questions: CursorAskQuestionItem[] | undefined;
	if (Array.isArray(record.questions)) {
		const parsed: CursorAskQuestionItem[] = [];
		for (const item of record.questions) {
			const rec = asRecord(item);
			if (!rec) continue;
			parsed.push({
				id: readString(rec.id),
				prompt: readString(rec.prompt),
				question: readString(rec.question),
				title: readString(rec.title),
				options: parseCursorQuestionOptions(rec.options),
				multiSelect:
					readBoolean(rec.multiSelect) ??
					readBoolean(rec.is_multiselect) ??
					readBoolean(rec.allowMultiple),
				allowOther: readBoolean(rec.allowOther),
			});
		}
		if (parsed.length > 0) {
			questions = parsed;
		}
	}

	return {
		toolCallId,
		title: readString(record.title),
		prompt: readString(record.prompt) ?? readString(record.question),
		options: parseCursorQuestionOptions(record.options),
		multiSelect:
			readBoolean(record.multiSelect) ??
			readBoolean(record.is_multiselect) ??
			readBoolean(record.allowMultiple),
		allowOther: readBoolean(record.allowOther),
		questions,
	};
}

function toCursorElicitationOptions(
	options: CursorAskQuestionOption[],
): ElicitationOption[] {
	return options.map((opt, idx) => {
		const value = opt.value ?? opt.id ?? opt.label ?? opt.title ?? String(idx);
		const label = opt.label ?? opt.title ?? opt.value ?? opt.id ?? value;
		return { value, label };
	});
}

/**
 * Convert `cursor/ask_question` params into normalized `ElicitationField[]`
 * so Cursor shares the exact same interactive question UI as standard ACP
 * `elicitation/create`. Returns null when the payload has no renderable question.
 */
export function cursorAskQuestionToFields(
	params: CursorAskQuestionParams,
): { message: string; fields: ElicitationField[] } | null {
	const items: CursorAskQuestionItem[] =
		params.questions && params.questions.length > 0
			? params.questions
			: params.prompt || params.options
				? [
						{
							id: "answer",
							prompt: params.prompt ?? params.title,
							title: params.title,
							options: params.options,
							multiSelect: params.multiSelect,
							allowOther: params.allowOther,
						},
					]
				: [];

	if (items.length === 0) return null;

	const fields: ElicitationField[] = [];
	items.forEach((item, idx) => {
		const name = item.id?.trim() || `q${idx + 1}`;
		const title =
			item.prompt?.trim() ||
			item.question?.trim() ||
			item.title?.trim() ||
			params.title?.trim() ||
			`Question ${idx + 1}`;
		const options = item.options
			? toCursorElicitationOptions(item.options)
			: [];

		if (options.length > 0) {
			const otherFieldName =
				item.allowOther !== false ? `${name}_other` : undefined;
			if (item.multiSelect) {
				fields.push({
					kind: "multi_select",
					name,
					title,
					required: true,
					options,
					otherFieldName,
					otherPlaceholder: "Other answer...",
				});
			} else {
				fields.push({
					kind: "single_select",
					name,
					title,
					required: true,
					options,
					otherFieldName,
					otherPlaceholder: "Other answer...",
				});
			}
		} else {
			fields.push({
				kind: "string",
				name,
				title,
				required: true,
			});
		}
	});

	const message =
		params.title?.trim() ||
		(fields.length === 1
			? "The agent has a question."
			: `The agent has ${fields.length} questions.`);
	return { message, fields };
}

/**
 * Map a domain `ElicitationResponse` back to Cursor's `cursor/ask_question`
 * RPC outcome shape.
 */
export function cursorAskQuestionOutcome(
	params: CursorAskQuestionParams,
	fields: readonly ElicitationField[],
	response: ElicitationResponse,
): Record<string, unknown> {
	if (response.action !== "accept") {
		return cursorSkippedOutcome(
			response.action === "decline"
				? "User declined the question"
				: "User cancelled the question",
		);
	}

	const answers: Record<string, string | string[]> = {};
	for (const field of fields) {
		const raw = response.content[field.name];
		const otherName =
			field.kind === "single_select" || field.kind === "multi_select"
				? field.otherFieldName
				: undefined;
		const otherRaw = otherName ? response.content[otherName] : undefined;
		const otherText =
			typeof otherRaw === "string" && otherRaw.trim().length > 0
				? otherRaw.trim()
				: null;

		if (field.kind === "multi_select") {
			const values = Array.isArray(raw) ? [...raw] : [];
			if (otherText) values.push(otherText);
			answers[field.name] = values;
		} else if (otherText) {
			answers[field.name] = otherText;
		} else if (typeof raw === "string") {
			answers[field.name] = raw;
		} else if (raw !== undefined) {
			answers[field.name] = String(raw);
		}
	}

	if (!params.questions || params.questions.length === 0) {
		const firstAnswer = answers[fields[0]?.name ?? "answer"];
		return {
			outcome: {
				outcome: "answered",
				answer: firstAnswer ?? "",
				answers,
			},
		};
	}

	return {
		outcome: {
			outcome: "answered",
			answers,
		},
	};
}

export function cursorTaskToToolCall(
	params: CursorTaskParams,
	sessionId: string,
): ToolCall {
	const completed = params.durationMs != null;
	return {
		type: "tool_call",
		sessionId,
		toolCallId: params.toolCallId,
		title: params.description,
		status: completed ? "completed" : "in_progress",
		kind: kindForSubagentType(params.subagentType),
		subagent: true,
		rawInput: {
			prompt: params.prompt,
			subagentType: params.subagentType,
			model: params.model,
			agentId: params.agentId,
			durationMs: params.durationMs,
		},
		content: params.prompt
			? [{ type: "content", text: params.prompt }]
			: undefined,
	};
}

export function cursorCreatePlanToToolCall(
	params: CursorCreatePlanParams,
	sessionId: string,
): ToolCall {
	const body = [params.overview, params.plan]
		.filter((part): part is string => !!part && part.trim().length > 0)
		.join("\n\n");
	return {
		type: "tool_call",
		sessionId,
		toolCallId: params.toolCallId,
		title: params.name || "Create Plan",
		status: "completed",
		kind: "think",
		content: body ? [{ type: "content", text: body }] : undefined,
		rawInput: {
			_toolName: "createPlan",
			name: params.name,
			overview: params.overview,
		},
	};
}

export function cursorCompletedOutcome(extra?: Record<string, unknown>): {
	outcome: { outcome: "completed" } & Record<string, unknown>;
} {
	return { outcome: { outcome: "completed", ...extra } };
}

export function cursorAcceptedOutcome(): {
	outcome: { outcome: "accepted" };
} {
	return { outcome: { outcome: "accepted" } };
}

export function cursorSkippedOutcome(reason: string): {
	outcome: { outcome: "skipped"; reason: string };
} {
	return { outcome: { outcome: "skipped", reason } };
}
