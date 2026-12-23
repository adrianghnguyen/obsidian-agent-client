import { describe, expect, it } from "vitest";
import type * as acp from "@agentclientprotocol/sdk";
import { AcpTypeConverter } from "../src/acp/type-converter";
import {
	buildElicitationContent,
	buildInitialDraft,
	formatElicitationSummary,
	getFieldLabel,
	shouldShowElicitationHeader,
	validateElicitationDraft,
} from "../src/services/elicitation-form";

describe("elicitation schema conversion and form helpers", () => {
	it("parses agy acp qN / qN_other single-select with prompt in title", () => {
		const schema: acp.ElicitationSchema = {
			type: "object",
			properties: {
				q1: {
					type: "string",
					title: "Which testing strategy do you prefer?",
					oneOf: [
						{ const: "unit", title: "Unit tests" },
						{ const: "integration", title: "Integration tests" },
					],
				},
				q1_other: {
					type: "string",
					title: "Other (please specify)",
				},
			},
			required: ["q1"],
		};

		const fields = AcpTypeConverter.toElicitationFields(schema);
		expect(fields).toHaveLength(1);
		const field = fields[0];
		expect(field.kind).toBe("single_select");
		if (field.kind !== "single_select") return;
		expect(getFieldLabel(field)).toBe(
			"Which testing strategy do you prefer?",
		);
		expect(field.otherFieldName).toBe("q1_other");
		expect(field.otherPlaceholder).toBe("Other (please specify)");
		expect(
			shouldShowElicitationHeader("The agent has a question.", fields),
		).toBe(true);
		expect(
			shouldShowElicitationHeader(
				"Which testing strategy do you prefer?",
				fields,
			),
		).toBe(false);

		const draft = buildInitialDraft(fields);
		expect(validateElicitationDraft(fields, draft).valid).toBe(false);

		// Using integrated "Other" satisfies required select even with no choice value
		draft.q1 = { value: "", useOther: true, otherText: "Contract tests" };
		expect(validateElicitationDraft(fields, draft).valid).toBe(true);
		expect(buildElicitationContent(fields, draft)).toEqual({
			q1_other: "Contract tests",
		});

		expect(
			formatElicitationSummary(fields, {
				action: "accept",
				content: { q1_other: "Contract tests" },
			}),
		).toEqual([
			{
				label: "Which testing strategy do you prefer?",
				answer: "Contract tests",
			},
		]);
	});

	it("parses claude-agent-acp question_0 / question_0_custom with explicit other option", () => {
		const schema: acp.ElicitationSchema = {
			type: "object",
			properties: {
				question_0: {
					type: "string",
					title: "Pick a deployment target",
					oneOf: [
						{ const: "sandbox", title: "Sandbox" },
						{ const: "prod", title: "Production" },
						{ const: "other", title: "Other" },
					],
				},
				question_0_custom: {
					type: "string",
					description: "Enter custom environment",
				},
			},
			required: ["question_0"],
		};

		const fields = AcpTypeConverter.toElicitationFields(schema);
		expect(fields).toHaveLength(1);
		const draft = buildInitialDraft(fields);
		draft.question_0 = {
			value: "",
			useOther: true,
			otherText: "staging-eu",
		};
		expect(validateElicitationDraft(fields, draft).valid).toBe(true);
		expect(buildElicitationContent(fields, draft)).toEqual({
			question_0: "other",
			question_0_custom: "staging-eu",
		});
	});

	it("parses multi-select (anyOf and enum) and companion _other", () => {
		const schema: acp.ElicitationSchema = {
			type: "object",
			properties: {
				q1: {
					type: "array",
					title: "Which harnesses should be tested?",
					items: {
						anyOf: [
							{ const: "agy", title: "Antigravity" },
							{ const: "cursor", title: "Cursor" },
						],
					},
					minItems: 1,
				},
				q1_other: {
					type: "string",
					title: "Other harness",
				},
				tags: {
					type: "array",
					title: "Tags",
					items: {
						type: "string",
						enum: ["fast", "live"],
					},
				},
			},
			required: ["q1"],
		};

		const fields = AcpTypeConverter.toElicitationFields(schema);
		expect(fields).toHaveLength(2);
		const draft = buildInitialDraft(fields);
		expect(validateElicitationDraft(fields, draft).valid).toBe(false);

		draft.q1 = { value: "", useOther: false, otherText: "" };
		draft.q1 = {
			values: ["agy"],
			useOther: true,
			otherText: "kimi",
		};
		draft.tags = { values: ["live"], useOther: false, otherText: "" };
		expect(validateElicitationDraft(fields, draft).valid).toBe(true);

		const content = buildElicitationContent(fields, draft);
		expect(content).toEqual({
			q1: ["agy"],
			q1_other: "kimi",
			tags: ["live"],
		});

		expect(
			formatElicitationSummary(fields, { action: "accept", content }),
		).toEqual([
			{
				label: "Which harnesses should be tested?",
				answer: "Antigravity, kimi",
			},
			{ label: "Tags", answer: "live" },
		]);
	});

	it("handles primitive string, integer, number, boolean, and untitled enum fields", () => {
		const schema: acp.ElicitationSchema = {
			type: "object",
			properties: {
				env: { type: "string", title: "Environment", enum: ["dev", "prod"] },
				email: { type: "string", title: "Contact", format: "email" },
				retries: { type: "integer", title: "Retries", minimum: 0, maximum: 5 },
				confirm: { type: "boolean", title: "Proceed?", default: true },
			},
			required: ["env", "email"],
		};

		const fields = AcpTypeConverter.toElicitationFields(schema);
		const draft = buildInitialDraft(fields);
		expect(draft.confirm).toBe(true);

		draft.env = { value: "dev", useOther: false, otherText: "" };
		draft.email = "not-an-email";
		draft.retries = "2.5";
		let result = validateElicitationDraft(fields, draft);
		expect(result.valid).toBe(false);
		expect(result.errors.email).toBeDefined();
		expect(result.errors.retries).toBeDefined();

		draft.email = "user@example.com";
		draft.retries = "3";
		result = validateElicitationDraft(fields, draft);
		expect(result.valid).toBe(true);
		expect(buildElicitationContent(fields, draft)).toEqual({
			env: "dev",
			email: "user@example.com",
			retries: 3,
			confirm: true,
		});
	});
});
