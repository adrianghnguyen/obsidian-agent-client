import { describe, expect, it } from "vitest";
import {
	cursorAskQuestionOutcome,
	cursorAskQuestionToFields,
	parseCursorAskQuestionParams,
} from "../src/acp/cursor-extensions";

describe("cursor/ask_question extension adapter", () => {
	it("parses single prompt + options shape into single_select with Other", () => {
		const params = parseCursorAskQuestionParams({
			toolCallId: "tc-1",
			title: "Approach",
			prompt: "Which approach should we take?",
			options: [
				{ value: "fast", label: "Fast" },
				{ value: "thorough", label: "Thorough" },
			],
		});

		const converted = cursorAskQuestionToFields(params);
		expect(converted).not.toBeNull();
		expect(converted?.fields).toHaveLength(1);
		const field = converted!.fields[0];
		expect(field.kind).toBe("single_select");
		expect(field.title).toBe("Which approach should we take?");
		if (field.kind === "single_select") {
			expect(field.otherFieldName).toBe("answer_other");
		}

		expect(
			cursorAskQuestionOutcome(params, converted!.fields, {
				action: "accept",
				content: { answer: "thorough" },
			}),
		).toEqual({
			outcome: {
				outcome: "answered",
				answer: "thorough",
				answers: { answer: "thorough" },
			},
		});
	});

	it("parses multi-question payload with multiSelect and maps Other/decline outcomes", () => {
		const params = parseCursorAskQuestionParams({
			toolCallId: "tc-2",
			questions: [
				{
					id: "db",
					prompt: "Which database?",
					options: ["postgres", "sqlite"],
				},
				{
					id: "features",
					prompt: "Which features?",
					options: [{ id: "auth", title: "Auth" }],
					is_multiselect: true,
				},
			],
		});

		const converted = cursorAskQuestionToFields(params);
		expect(converted?.fields).toHaveLength(2);
		expect(
			cursorAskQuestionOutcome(params, converted!.fields, {
				action: "accept",
				content: {
					db_other: "duckdb",
					features: ["auth"],
					features_other: "billing",
				},
			}),
		).toEqual({
			outcome: {
				outcome: "answered",
				answers: {
					db: "duckdb",
					features: ["auth", "billing"],
				},
			},
		});

		expect(
			cursorAskQuestionOutcome(params, converted!.fields, {
				action: "decline",
			}),
		).toEqual({
			outcome: {
				outcome: "skipped",
				reason: "User declined the question",
			},
		});
	});

	it("returns null when payload has no renderable prompt or questions", () => {
		const params = parseCursorAskQuestionParams({
			toolCallId: "tc-empty",
			title: "Mystery",
		});
		expect(cursorAskQuestionToFields(params)).toBeNull();
	});
});
