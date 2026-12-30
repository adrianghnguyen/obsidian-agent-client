import { describe, it, expect } from "vitest";
import {
	countSubagentsInCall,
	hasActiveSubagentInLatestTurn,
	isSubagentToolCall,
	isToolCallInFlight,
	resolveToolCallTitle,
} from "../src/services/tool-call-display";

describe("resolveToolCallTitle", () => {
	it("prefers an explicit title", () => {
		expect(
			resolveToolCallTitle({ title: "Read README", kind: "read" }),
		).toBe("Read README");
	});

	it("uses description / prompt when title is empty", () => {
		expect(
			resolveToolCallTitle({
				title: "",
				subagent: true,
				rawInput: { description: "Explore auth" },
			}),
		).toBe("Explore auth");
		expect(
			resolveToolCallTitle({
				rawInput: { prompt: "Find where login happens\nMore" },
			}),
		).toBe("Find where login happens");
	});

	it("falls back to Subagent task", () => {
		expect(resolveToolCallTitle({ subagent: true })).toBe("Subagent task");
		expect(resolveToolCallTitle({ rawInput: { _toolName: "Task" } })).toBe(
			"Subagent task",
		);
	});
});

describe("isSubagentToolCall", () => {
	it("detects meta flag, nested calls, and Task/Agent titles", () => {
		expect(isSubagentToolCall({ subagent: true })).toBe(true);
		expect(
			isSubagentToolCall({
				title: "Task",
				nestedCalls: [
					{
						type: "tool_call",
						toolCallId: "c1",
						status: "completed",
					},
				],
			}),
		).toBe(true);
		expect(isSubagentToolCall({ title: "Read file" })).toBe(false);
		expect(
			isSubagentToolCall({ rawInput: { subagentType: "explore" } }),
		).toBe(true);
	});

	it("does not throw on a JSON-string rawInput (agent anti-gravity)", () => {
		// Production crash: rawInput arrived as a JSON-encoded string and
		// `"subagentType" in rawInput` threw a TypeError during render.
		const gitStatus =
			'{"CommandLine":"git status","Cwd":"C:\\Obsidian","WaitMsBeforeAsync":5000,"toolAction":"Checking git status","toolSummary":"Check git status"}';
		expect(() =>
			isSubagentToolCall({ rawInput: gitStatus as never }),
		).not.toThrow();
		// Not a subagent -> false, and no crash.
		expect(isSubagentToolCall({ rawInput: gitStatus as never })).toBe(false);
		// Malformed string rawInput is equally safe.
		expect(isSubagentToolCall({ rawInput: "not json" as never })).toBe(
			false,
		);
	});

	it("treats a JSON-string rawInput as normalized-at-boundary", () => {
		// rawInput is normalized at the ACP boundary (acp-handler /
		// permission-handler), so the value reaching these helpers is a real
		// object. A JSON string containing subagentType normalizes to an
		// object and is detected; the raw string itself is (defensively)
		// treated as a non-object -> false.
		const subagentJson = '{"subagentType":"explore","prompt":"find login"}';
		const normalized = JSON.parse(subagentJson) as {
			[k: string]: unknown;
		};
		expect(isSubagentToolCall({ rawInput: normalized })).toBe(true);
		expect(isSubagentToolCall({ rawInput: subagentJson as never })).toBe(
			false,
		);
	});

	it("derives the tool name from a normalized JSON-string rawInput", () => {
		// After boundary normalization, _toolName is readable and the title
		// falls back to it.
		const raw = JSON.parse(
			'{"_toolName":"RunCommand","CommandLine":"git status"}',
		) as Record<string, unknown>;
		expect(
			resolveToolCallTitle({ rawInput: raw }),
		).toBe("RunCommand");
	});

	it("detects Antigravity invoke_subagent with single and batched Subagents", () => {
		const single = {
			title: "Running invoke_subagent",
			rawInput: {
				Subagents: [
					{
						Role: "Vault Publish Researcher",
						TypeName: "research",
						Prompt: "Search publish notes",
					},
				],
			},
		};
		expect(isSubagentToolCall(single)).toBe(true);
		expect(countSubagentsInCall(single)).toBe(1);
		expect(resolveToolCallTitle(single)).toBe("Vault Publish Researcher");

		const batch6 = {
			title: "Running invoke_subagent",
			rawInput: {
				Subagents: [
					{ Role: "2023 H1 Summarizer", TypeName: "research" },
					{ Role: "2023 H2 Summarizer", TypeName: "research" },
					{ Role: "2024 H1 Summarizer", TypeName: "research" },
					{ Role: "2024 H2 Summarizer", TypeName: "research" },
					{ Role: "2025 Summarizer", TypeName: "research" },
					{ Role: "2026 Summarizer", TypeName: "research" },
				],
			},
		};
		expect(isSubagentToolCall(batch6)).toBe(true);
		expect(countSubagentsInCall(batch6)).toBe(6);
		expect(resolveToolCallTitle(batch6)).toBe(
			"6 subagents: 2023 H1 Summarizer (+5 more)",
		);
	});

	it("detects recursive in-flight state across nestedCalls", () => {
		expect(
			isToolCallInFlight({
				status: "completed",
				nestedCalls: [
					{
						type: "tool_call",
						toolCallId: "child-1",
						status: "in_progress",
					},
				],
			}),
		).toBe(true);
		expect(
			isToolCallInFlight({
				status: "completed",
				nestedCalls: [
					{
						type: "tool_call",
						toolCallId: "child-1",
						status: "completed",
					},
				],
			}),
		).toBe(false);
	});

	it("detects active subagents only in the latest assistant turn", () => {
		const staleTurn = [
			{
				id: "u1",
				role: "user" as const,
				content: [{ type: "text" as const, text: "Turn 1" }],
				timestamp: new Date(),
			},
			{
				id: "a1",
				role: "assistant" as const,
				content: [
					{
						type: "tool_call" as const,
						toolCallId: "sub-old",
						title: "Running invoke_subagent",
						status: "in_progress" as const,
						rawInput: {
							Subagents: [{ Role: "Old Worker", TypeName: "research" }],
						},
					},
				],
				timestamp: new Date(),
			},
			{
				id: "u2",
				role: "user" as const,
				content: [{ type: "text" as const, text: "Turn 2" }],
				timestamp: new Date(),
			},
			{
				id: "a2",
				role: "assistant" as const,
				content: [{ type: "text" as const, text: "Done" }],
				timestamp: new Date(),
			},
		];
		expect(hasActiveSubagentInLatestTurn(staleTurn)).toBe(false);

		const activeTurn = [
			...staleTurn,
			{
				id: "a3",
				role: "assistant" as const,
				content: [
					{
						type: "tool_call" as const,
						toolCallId: "sub-live",
						title: "Running invoke_subagent",
						status: "completed" as const,
						rawInput: {
							Subagents: [{ Role: "Live Worker", TypeName: "research" }],
						},
						nestedCalls: [
							{
								type: "tool_call" as const,
								toolCallId: "child-live",
								status: "pending" as const,
							},
						],
					},
				],
				timestamp: new Date(),
			},
		];
		expect(hasActiveSubagentInLatestTurn(activeTurn)).toBe(true);

		const nonSubagentInFlight = [
			{
				id: "u1",
				role: "user" as const,
				content: [{ type: "text" as const, text: "Read" }],
				timestamp: new Date(),
			},
			{
				id: "a1",
				role: "assistant" as const,
				content: [
					{
						type: "tool_call" as const,
						toolCallId: "read-1",
						kind: "read" as const,
						title: "Read note",
						status: "in_progress" as const,
					},
				],
				timestamp: new Date(),
			},
		];
		expect(hasActiveSubagentInLatestTurn(nonSubagentInFlight)).toBe(false);
	});
});
