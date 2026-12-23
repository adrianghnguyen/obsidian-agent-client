/**
 * Pure helpers for rendering, validating, serializing, and summarizing
 * ACP elicitation form requests (`elicitation/create` with `mode: "form"`).
 *
 * SDK-free and React-free so unit tests and UI components share exact logic.
 */

import type {
	ElicitationContentValue,
	ElicitationField,
	ElicitationResponse,
} from "../types/chat";

/** Sentinel value used in UI drafts when the user picks the write-in "Other" option. */
export const OTHER_SENTINEL = "__agent_client_other__";

export interface SelectFieldDraft {
	value: string;
	useOther: boolean;
	otherText: string;
}

export interface MultiSelectFieldDraft {
	values: string[];
	useOther: boolean;
	otherText: string;
}

export type ElicitationFieldDraft =
	| SelectFieldDraft
	| MultiSelectFieldDraft
	| string
	| boolean;

export type ElicitationDraft = Record<string, ElicitationFieldDraft>;

/**
 * Primary display label for a form field.
 *
 * Always prefers `field.title` (where `agy acp` puts the actual question prompt
 * while omitting `description`), then `field.description`, then the property key.
 * Never falls back to the top-level elicitation `message`.
 */
export function getFieldLabel(field: ElicitationField): string {
	const title = field.title?.trim();
	if (title) return title;
	const description = field.description?.trim();
	if (description) return description;
	return field.name;
}

/**
 * Show the top-level elicitation `message` header only when it is non-empty
 * and not identical to the sole field's label.
 */
export function shouldShowElicitationHeader(
	message: string,
	fields: readonly ElicitationField[],
): boolean {
	const trimmed = message.trim();
	if (!trimmed) return false;
	if (fields.length === 1 && getFieldLabel(fields[0]) === trimmed) {
		return false;
	}
	return true;
}

/**
 * Secondary helper text displayed below the label when distinct from the label.
 */
export function getFieldDescription(field: ElicitationField): string | null {
	const description = field.description?.trim();
	if (!description) return null;
	if (description === getFieldLabel(field)) return null;
	return description;
}

function findExplicitOtherOptionValue(
	options: readonly { value: string; label: string }[],
): string | null {
	const match = options.find((opt) => {
		const lowerVal = opt.value.toLowerCase();
		const lowerLabel = opt.label.toLowerCase();
		return (
			lowerVal === "other" ||
			lowerVal === "__other__" ||
			lowerLabel === "other"
		);
	});
	return match ? match.value : null;
}

export function isOtherOption(option: {
	value: string;
	label: string;
}): boolean {
	const lowerVal = option.value.toLowerCase();
	const lowerLabel = option.label.toLowerCase();
	return (
		lowerVal === "other" ||
		lowerVal === "__other__" ||
		lowerLabel === "other"
	);
}

export function buildInitialDraft(
	fields: readonly ElicitationField[],
): ElicitationDraft {
	const draft: ElicitationDraft = {};
	for (const field of fields) {
		switch (field.kind) {
			case "single_select":
				draft[field.name] = {
					value: field.defaultValue ?? "",
					useOther: false,
					otherText: "",
				};
				break;
			case "multi_select":
				draft[field.name] = {
					values: field.defaultValue ? [...field.defaultValue] : [],
					useOther: false,
					otherText: "",
				};
				break;
			case "string":
				draft[field.name] = field.defaultValue ?? "";
				break;
			case "number":
				draft[field.name] =
					field.defaultValue !== undefined
						? String(field.defaultValue)
						: "";
				break;
			case "boolean":
				draft[field.name] = field.defaultValue ?? false;
				break;
		}
	}
	return draft;
}

function isValidFormat(
	value: string,
	format: "email" | "uri" | "date" | "date-time",
): boolean {
	switch (format) {
		case "email":
			return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
		case "uri":
			try {
				new URL(value);
				return true;
			} catch {
				return false;
			}
		case "date":
			return /^\d{4}-\d{2}-\d{2}$/.test(value);
		case "date-time":
			return !Number.isNaN(Date.parse(value));
	}
}

export interface ElicitationValidationResult {
	valid: boolean;
	errors: Record<string, string>;
}

export function validateElicitationDraft(
	fields: readonly ElicitationField[],
	draft: ElicitationDraft,
): ElicitationValidationResult {
	const errors: Record<string, string> = {};

	for (const field of fields) {
		const raw = draft[field.name];
		switch (field.kind) {
			case "single_select": {
				const sel = raw as SelectFieldDraft | undefined;
				const hasOther =
					Boolean(field.otherFieldName) &&
					Boolean(sel?.useOther) &&
					Boolean(sel?.otherText.trim());
				const hasSelection =
					Boolean(sel?.value) && !sel?.useOther;

				if (sel?.useOther && field.otherFieldName) {
					if (!sel.otherText.trim()) {
						errors[field.name] = "Please enter an answer.";
					}
				} else if (field.required && !hasSelection && !hasOther) {
					errors[field.name] = "Please select an option.";
				}
				break;
			}
			case "multi_select": {
				const multi = raw as MultiSelectFieldDraft | undefined;
				const values = multi?.values ?? [];
				const otherText =
					field.otherFieldName && multi?.useOther
						? multi.otherText.trim()
						: "";
				const totalCount = values.length + (otherText ? 1 : 0);

				if (multi?.useOther && field.otherFieldName && !otherText) {
					errors[field.name] = "Please enter your other answer.";
					break;
				}
				if (field.required && totalCount === 0) {
					errors[field.name] = "Please select at least one option.";
					break;
				}
				if (
					field.minItems !== undefined &&
					totalCount > 0 &&
					totalCount < field.minItems
				) {
					errors[field.name] =
						`Select at least ${field.minItems} options.`;
				} else if (
					field.maxItems !== undefined &&
					totalCount > field.maxItems
				) {
					errors[field.name] =
						`Select at most ${field.maxItems} options.`;
				}
				break;
			}
			case "string": {
				const text = typeof raw === "string" ? raw : "";
				const trimmed = text.trim();
				if (field.required && !trimmed) {
					errors[field.name] = "This field is required.";
					break;
				}
				if (!trimmed) break;
				if (
					field.minLength !== undefined &&
					text.length < field.minLength
				) {
					errors[field.name] =
						`Must be at least ${field.minLength} characters.`;
				} else if (
					field.maxLength !== undefined &&
					text.length > field.maxLength
				) {
					errors[field.name] =
						`Must be at most ${field.maxLength} characters.`;
				} else if (field.pattern) {
					try {
						if (!new RegExp(field.pattern).test(text)) {
							errors[field.name] =
								"Value does not match required format.";
						}
					} catch {
						// Ignore invalid regex from agent schema
					}
				} else if (
					field.format &&
					!isValidFormat(trimmed, field.format)
				) {
					errors[field.name] = `Must be a valid ${field.format}.`;
				}
				break;
			}
			case "number": {
				const text = typeof raw === "string" ? raw.trim() : "";
				if (field.required && !text) {
					errors[field.name] = "This field is required.";
					break;
				}
				if (!text) break;
				const parsed = Number(text);
				if (!Number.isFinite(parsed)) {
					errors[field.name] = "Must be a valid number.";
				} else if (field.integer && !Number.isInteger(parsed)) {
					errors[field.name] = "Must be a whole number.";
				} else if (
					field.minimum !== undefined &&
					parsed < field.minimum
				) {
					errors[field.name] = `Must be at least ${field.minimum}.`;
				} else if (
					field.maximum !== undefined &&
					parsed > field.maximum
				) {
					errors[field.name] = `Must be at most ${field.maximum}.`;
				}
				break;
			}
			case "boolean":
				// Checkboxes always hold a boolean; required is satisfied by true/false.
				break;
		}
	}

	return {
		valid: Object.keys(errors).length === 0,
		errors,
	};
}

/**
 * Serialize a validated draft into the ACP `content` object matching
 * `requestedSchema`, including companion `*_other` / `*_custom` keys.
 */
export function buildElicitationContent(
	fields: readonly ElicitationField[],
	draft: ElicitationDraft,
): Record<string, ElicitationContentValue> {
	const content: Record<string, ElicitationContentValue> = {};

	for (const field of fields) {
		const raw = draft[field.name];
		switch (field.kind) {
			case "single_select": {
				const sel = raw as SelectFieldDraft | undefined;
				if (!sel) break;
				if (sel.useOther && field.otherFieldName) {
					const otherText = sel.otherText.trim();
					if (otherText) {
						content[field.otherFieldName] = otherText;
					}
					const explicitOther = findExplicitOtherOptionValue(
						field.options,
					);
					if (explicitOther !== null) {
						content[field.name] = explicitOther;
					}
				} else if (sel.value) {
					content[field.name] = sel.value;
				}
				break;
			}
			case "multi_select": {
				const multi = raw as MultiSelectFieldDraft | undefined;
				if (!multi) break;
				const values = [...multi.values];
				if (multi.useOther && field.otherFieldName) {
					const otherText = multi.otherText.trim();
					if (otherText) {
						content[field.otherFieldName] = otherText;
					}
					const explicitOther = findExplicitOtherOptionValue(
						field.options,
					);
					if (
						explicitOther !== null &&
						!values.includes(explicitOther)
					) {
						values.push(explicitOther);
					}
				}
				if (values.length > 0 || field.required) {
					content[field.name] = values;
				}
				break;
			}
			case "string": {
				const text = typeof raw === "string" ? raw : "";
				if (text.length > 0 || field.required) {
					content[field.name] = text;
				}
				break;
			}
			case "number": {
				const text = typeof raw === "string" ? raw.trim() : "";
				if (text !== "") {
					const parsed = Number(text);
					if (Number.isFinite(parsed)) {
						content[field.name] = parsed;
					}
				}
				break;
			}
			case "boolean": {
				content[field.name] = Boolean(raw);
				break;
			}
		}
	}

	return content;
}

/**
 * Format a resolved elicitation response as human-readable Q&A pairs for
 * collapsed UI summaries and Markdown export.
 */
export function formatElicitationSummary(
	fields: readonly ElicitationField[],
	response: ElicitationResponse,
): Array<{ label: string; answer: string }> {
	if (response.action !== "accept") {
		return [];
	}

	const rows: Array<{ label: string; answer: string }> = [];
	for (const field of fields) {
		const label = getFieldLabel(field);
		const value = response.content[field.name];
		const otherValue =
			field.kind === "single_select" || field.kind === "multi_select"
				? field.otherFieldName
					? response.content[field.otherFieldName]
					: undefined
				: undefined;
		const otherText =
			typeof otherValue === "string" && otherValue.trim().length > 0
				? otherValue.trim()
				: null;

		if (field.kind === "single_select") {
			if (otherText) {
				rows.push({ label, answer: otherText });
			} else if (typeof value === "string" && value.length > 0) {
				const match = field.options.find((opt) => opt.value === value);
				rows.push({ label, answer: match ? match.label : value });
			}
			continue;
		}

		if (field.kind === "multi_select") {
			const parts: string[] = [];
			if (Array.isArray(value)) {
				for (const item of value) {
					if (otherText && isOtherOption({ value: item, label: item })) {
						continue;
					}
					const match = field.options.find(
						(opt) => opt.value === item,
					);
					parts.push(match ? match.label : item);
				}
			}
			if (otherText) {
				parts.push(otherText);
			}
			if (parts.length > 0) {
				rows.push({ label, answer: parts.join(", ") });
			}
			continue;
		}

		if (field.kind === "boolean") {
			if (typeof value === "boolean") {
				rows.push({ label, answer: value ? "Yes" : "No" });
			}
			continue;
		}

		if (value !== undefined && String(value).length > 0) {
			rows.push({ label, answer: String(value) });
		}
	}

	return rows;
}
