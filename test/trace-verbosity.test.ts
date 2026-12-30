import { describe, it, expect } from "vitest";
import { DEFAULT_SETTINGS } from "../src/services/default-settings";
import { normalizeRawInput } from "../src/utils/raw-input";
import type { MessageContent, ToolCallMessageContent } from "../src/types/chat";
import {
	DEFAULT_TRACE_VERBOSITY,
	TRACE_VERBOSITY_DESCRIPTIONS,
	TRACE_VERBOSITY_LABELS,
	TRACE_VERBOSITY_LEVELS,
	TRACE_VERBOSITY_SETTING_KEY,
	TRACE_VERBOSITY_SUMMARY,
	extractToolCommand,
	groupTraceContent,
	hasSubagentToolCall,
	hiddenBufferActiveLabel,
	hiddenTraceSummary,
	isHiddenTraceItem,
	parseTraceVerbosity,
	shouldFoldToolDetails,
	shouldGroupNoisyTool,
	shouldRenderThought,
	shouldShowVerbosityControl,
	thoughtExpandedByDefault,
	type TraceVerbosity,
} from "../src/services/trace-verbosity";

const LEVELS: TraceVerbosity[] = ["hidden", "compact", "full"];

const cursorExecute = {
	kind: "execute",
	status: "completed" as const,
	rawInput: { command: "git status", args: [] },
};

const antigravityExecute = {
	kind: "other" as const,
	status: "completed" as const,
	rawInput: JSON.stringify({
		CommandLine: "git status",
		Cwd: "C:\\Obsidian",
		WaitMsBeforeAsync: 5000,
		toolAction: "Checking git status",
		toolSummary: "Check git status",
	}),
};

const thinkTool = {
	kind: "think" as const,
	status: "completed" as const,
};

const pendingPermission = {
	kind: "execute" as const,
	status: "pending" as const,
	hasPermission: true,
	rawInput: { command: "rm -rf /" },
};

describe("trace verbosity copy", () => {
	it("exposes a short summary and per-level descriptions", () => {
		expect(TRACE_VERBOSITY_SUMMARY.length).toBeLessThan(120);
		expect(TRACE_VERBOSITY_SUMMARY).toMatch(/thinking and tool activity/i);

		for (const level of TRACE_VERBOSITY_LEVELS) {
			expect(TRACE_VERBOSITY_LABELS[level]).toBeTruthy();
			expect(TRACE_VERBOSITY_DESCRIPTIONS[level].length).toBeGreaterThan(
				10,
			);
		}

		expect(TRACE_VERBOSITY_DESCRIPTIONS.hidden).toMatch(/buffer/i);
		expect(TRACE_VERBOSITY_DESCRIPTIONS.compact).toMatch(/folded/i);
		expect(TRACE_VERBOSITY_DESCRIPTIONS.full).toMatch(/full/i);
	});
});

describe("parseTraceVerbosity", () => {
	it("defaults to compact", () => {
		expect(DEFAULT_TRACE_VERBOSITY).toBe("compact");
		expect(parseTraceVerbosity(undefined)).toBe("compact");
		expect(parseTraceVerbosity(null)).toBe("compact");
		expect(parseTraceVerbosity("nope")).toBe("compact");
	});

	it("accepts hidden, compact, and full", () => {
		for (const level of TRACE_VERBOSITY_LEVELS) {
			expect(parseTraceVerbosity(level)).toBe(level);
		}
	});
});

describe("thought display", () => {
	it("hides agent_thought only at hidden", () => {
		expect(shouldRenderThought("hidden")).toBe(false);
		expect(shouldRenderThought("compact")).toBe(true);
		expect(shouldRenderThought("full")).toBe(true);
	});

	it("expands thoughts by default only at full", () => {
		expect(thoughtExpandedByDefault("hidden")).toBe(false);
		expect(thoughtExpandedByDefault("compact")).toBe(false);
		expect(thoughtExpandedByDefault("full")).toBe(true);
	});
});

describe("extractToolCommand", () => {
	it("reads Cursor command (+ args) and Antigravity CommandLine", () => {
		expect(extractToolCommand({ command: "git status" })).toBe(
			"git status",
		);
		expect(
			extractToolCommand({
				command: "git",
				args: ["status", "--short"],
			}),
		).toBe("git status --short");
		expect(extractToolCommand({ CommandLine: "git status" })).toBe(
			"git status",
		);
		expect(
			extractToolCommand(normalizeRawInput(antigravityExecute.rawInput)),
		).toBe("git status");
		expect(extractToolCommand(antigravityExecute.rawInput)).toBe(
			"git status",
		);
	});
});

describe("shouldShowVerbosityControl", () => {
	it("is always shown, even without thought_level config options", () => {
		expect(shouldShowVerbosityControl([])).toBe(true);
		expect(
			shouldShowVerbosityControl([
				{
					id: "mode",
					name: "Mode",
					category: "mode",
					type: "select",
					currentValue: "ask",
					options: [{ value: "ask", name: "Ask" }],
				},
			]),
		).toBe(true);
		expect(
			shouldShowVerbosityControl([
				{
					id: "thought",
					name: "Thinking",
					category: "thought_level",
					type: "select",
					currentValue: "high",
					options: [{ value: "high", name: "High" }],
				},
			]),
		).toBe(true);
	});
});

describe("persist path is global, not per harness", () => {
	it("lives on displaySettings, not lastUsedConfigOptions", () => {
		expect(TRACE_VERBOSITY_SETTING_KEY).toBe(
			"displaySettings.traceVerbosity",
		);
		expect(TRACE_VERBOSITY_SETTING_KEY.includes("lastUsed")).toBe(false);
		expect(DEFAULT_SETTINGS.displaySettings.traceVerbosity).toBe("compact");
		expect(DEFAULT_SETTINGS.lastUsedConfigOptions).toEqual({});
	});
});

describe("Cursor vs Antigravity fixture table", () => {
	const fixtures = [
		{
			harness: "cursor",
			hasAgentThought: true,
			execute: cursorExecute,
			thinkTool,
			permission: pendingPermission,
		},
		{
			harness: "antigravity",
			hasAgentThought: false,
			execute: antigravityExecute,
			thinkTool,
			permission: pendingPermission,
		},
	] as const;

	const expectedFold = {
		hidden: { foldExecute: true, foldThinkTool: true },
		compact: { foldExecute: true, foldThinkTool: true },
		full: { foldExecute: false, foldThinkTool: false },
	} as const;

	for (const fixture of fixtures) {
		describe(fixture.harness, () => {
			for (const level of LEVELS) {
				it(`${level}: same fold/permission outcomes`, () => {
					expect(shouldRenderThought(level)).toBe(level !== "hidden");
					expect(
						shouldFoldToolDetails({
							...fixture.execute,
							verbosity: level,
						}),
					).toBe(expectedFold[level].foldExecute);
					expect(
						shouldFoldToolDetails({
							...fixture.thinkTool,
							verbosity: level,
						}),
					).toBe(expectedFold[level].foldThinkTool);
					expect(
						shouldFoldToolDetails({
							...fixture.permission,
							verbosity: level,
						}),
					).toBe(false);
				});
			}

			it("folds in-progress tools at compact", () => {
				expect(
					shouldFoldToolDetails({
						...fixture.execute,
						status: "in_progress",
						verbosity: "compact",
					}),
				).toBe(true);
			});
		});
	}

	it("folds edit bodies at compact and hidden, not at full", () => {
		expect(
			shouldFoldToolDetails({
				kind: "edit",
				status: "completed",
				verbosity: "compact",
			}),
		).toBe(true);
		expect(
			shouldFoldToolDetails({
				kind: "edit",
				status: "completed",
				verbosity: "hidden",
			}),
		).toBe(true);
		expect(
			shouldFoldToolDetails({
				kind: "edit",
				status: "completed",
				verbosity: "full",
			}),
		).toBe(false);
	});
});

function readCall(
	id: string,
	overrides: Partial<ToolCallMessageContent> = {},
): ToolCallMessageContent {
	return {
		type: "tool_call",
		toolCallId: id,
		kind: "read",
		status: "completed",
		title: `Read ${id}`,
		...overrides,
	};
}

describe("shouldGroupNoisyTool", () => {
	it("groups completed noisy tools at compact and hidden", () => {
		expect(shouldGroupNoisyTool(readCall("a"), "compact")).toBe(true);
		expect(shouldGroupNoisyTool(readCall("a"), "hidden")).toBe(true);
		expect(shouldGroupNoisyTool(readCall("a"), "full")).toBe(false);
	});

	it("groups in-progress and edit calls at compact", () => {
		expect(
			shouldGroupNoisyTool(
				readCall("a", { status: "in_progress" }),
				"compact",
			),
		).toBe(true);
		expect(
			shouldGroupNoisyTool(readCall("a", { kind: "edit" }), "compact"),
		).toBe(true);
	});

	it("does not group create-plan tools", () => {
		expect(
			shouldGroupNoisyTool(
				readCall("plan", {
					kind: "think",
					title: "Create Plan",
				}),
				"compact",
			),
		).toBe(false);
	});

	it("does not group permission or subagent calls", () => {
		expect(
			shouldGroupNoisyTool(
				readCall("a", {
					permissionRequest: {
						requestId: "r1",
						options: [],
						isActive: true,
					},
				}),
				"compact",
			),
		).toBe(false);
		expect(
			shouldGroupNoisyTool(readCall("a", { subagent: true }), "compact"),
		).toBe(false);
	});
});

describe("groupTraceContent", () => {
	it("groups consecutive same-kind noisy tools at compact", () => {
		const groups = groupTraceContent(
			[readCall("a"), readCall("b"), readCall("c")],
			"compact",
		);
		expect(groups).toEqual([
			{
				type: "noisyTools",
				kind: "read",
				items: [readCall("a"), readCall("b"), readCall("c")],
			},
		]);
	});

	it("groups a single noisy tool as Read · 1", () => {
		const groups = groupTraceContent([readCall("a")], "compact");
		expect(groups).toEqual([
			{ type: "noisyTools", kind: "read", items: [readCall("a")] },
		]);
	});

	it("does not group at full", () => {
		const groups = groupTraceContent(
			[readCall("a"), readCall("b")],
			"full",
		);
		expect(groups).toEqual([
			{ type: "single", item: readCall("a") },
			{ type: "single", item: readCall("b") },
		]);
	});

	it("groups in-progress and edit tools at compact", () => {
		const inProgress = readCall("live", { status: "in_progress" });
		const edit = readCall("edit", { kind: "edit" });
		expect(groupTraceContent([inProgress, inProgress], "compact")).toEqual([
			{ type: "noisyTools", kind: "read", items: [inProgress, inProgress] },
		]);
		expect(groupTraceContent([edit, edit], "compact")).toEqual([
			{ type: "noisyTools", kind: "edit", items: [edit, edit] },
		]);
	});

	it("does not group permission tools", () => {
		const withPermission = readCall("perm", {
			permissionRequest: {
				requestId: "r1",
				options: [],
				isActive: true,
			},
		});
		expect(
			groupTraceContent([withPermission, withPermission], "compact"),
		).toEqual([
			{ type: "single", item: withPermission },
			{ type: "single", item: withPermission },
		]);
	});

	it("keeps mixed kinds split", () => {
		const search: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "s1",
			kind: "search",
			status: "completed",
		};
		const groups = groupTraceContent(
			[readCall("a"), search, readCall("b")],
			"compact",
		);
		expect(groups.map((g) => g.type)).toEqual([
			"noisyTools",
			"noisyTools",
			"noisyTools",
		]);
	});

	it("at hidden, collapses trace into one summary group", () => {
		const thought: MessageContent = {
			type: "agent_thought",
			text: "looking around",
		};
		const search: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "s1",
			kind: "search",
			status: "completed",
			title: "Web Search",
		};
		const contents: MessageContent[] = [
			readCall("a"),
			thought,
			readCall("b"),
			search,
		];
		const hiddenGroups = groupTraceContent(contents, "hidden");
		expect(hiddenGroups).toEqual([
			{
				type: "hiddenTrace",
				items: [readCall("a"), thought, readCall("b"), search],
			},
		]);

		const compactGroups = groupTraceContent(contents, "compact");
		expect(compactGroups.map((g) => g.type)).toEqual([
			"noisyTools",
			"single",
			"noisyTools",
			"noisyTools",
		]);
	});

	it("at hidden, puts edits in buffer and keeps permissions visible", () => {
		const edit = readCall("edit", { kind: "edit" });
		const withPermission = readCall("perm", {
			permissionRequest: {
				requestId: "r1",
				options: [],
				isActive: true,
			},
		});
		const groups = groupTraceContent(
			[readCall("a"), edit, withPermission],
			"hidden",
		);
		expect(groups.map((g) => g.type)).toEqual(["hiddenTrace", "single"]);
		if (groups[0].type === "hiddenTrace") {
			expect(groups[0].items).toEqual([readCall("a"), edit]);
		}
		expect(isHiddenTraceItem(edit)).toBe(true);
		expect(isHiddenTraceItem(withPermission)).toBe(false);
	});

	it("keeps ACP plan as a single and excludes create-plan from hidden buffer grouping", () => {
		const plan: MessageContent = {
			type: "plan",
			entries: [
				{ content: "Fix auth", status: "pending", priority: "high" },
			],
		};
		const createPlan = readCall("cp1", {
			kind: "think",
			title: "Create Plan",
		});
		expect(isHiddenTraceItem(plan)).toBe(false);
		expect(isHiddenTraceItem(createPlan)).toBe(false);

		const compactGroups = groupTraceContent(
			[readCall("a"), readCall("b"), plan, createPlan],
			"compact",
		);
		expect(compactGroups).toEqual([
			{
				type: "noisyTools",
				kind: "read",
				items: [readCall("a"), readCall("b")],
			},
			{ type: "single", item: plan },
			{ type: "single", item: createPlan },
		]);

		const hiddenGroups = groupTraceContent(
			[readCall("a"), plan, createPlan],
			"hidden",
		);
		expect(hiddenGroups.map((g) => g.type)).toEqual([
			"hiddenTrace",
			"single",
			"single",
		]);
	});
});

describe("hiddenTraceSummary", () => {
	it("builds a single-line summary for mixed tools", () => {
		const search: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "s1",
			kind: "search",
			status: "completed",
		};
		const execute: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "e1",
			kind: "execute",
			status: "completed",
			rawInput: { command: "git status" },
		};
		expect(
			hiddenTraceSummary([readCall("a"), readCall("b"), search, execute]),
		).toBe("Read 2 files\u2026 Searched\u2026 Ran a command");
	});

	it("uses progressive labels while tools are in flight", () => {
		const search: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "s1",
			kind: "search",
			status: "in_progress",
		};
		expect(hiddenTraceSummary([readCall("a"), search])).toBe(
			"Read 1 file\u2026 Searching",
		);
	});

	it("keeps AGY invoke_subagent out of noisy groups and summarizes subagents explicitly", () => {
		const singleAgySubagent: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "sub-1",
			kind: "other",
			title: "Running invoke_subagent",
			status: "completed",
			rawInput: {
				Subagents: [
					{
						Role: "Vault Publish Researcher",
						TypeName: "research",
					},
				],
			},
		};
		const batchAgySubagent: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "sub-6",
			kind: "other",
			title: "Running invoke_subagent",
			status: "in_progress",
			rawInput: {
				Subagents: Array.from({ length: 6 }, (_, i) => ({
					Role: `Worker ${i + 1}`,
					TypeName: "research",
				})),
			},
		};

		expect(shouldGroupNoisyTool(singleAgySubagent, "compact")).toBe(false);
		expect(shouldGroupNoisyTool(batchAgySubagent, "compact")).toBe(false);

		expect(hiddenTraceSummary([singleAgySubagent])).toBe("Ran 1 subagent");
		expect(hiddenTraceSummary([batchAgySubagent])).toBe(
			"6 subagents working",
		);
		expect(
			hiddenTraceSummary([{ ...batchAgySubagent, status: "completed" }]),
		).toBe("Ran 6 subagents");

		expect(
			hiddenBufferActiveLabel([
				{ ...singleAgySubagent, status: "in_progress" },
			]),
		).toBe("Subagent working: Vault Publish Researcher\u2026");
		expect(hiddenBufferActiveLabel([batchAgySubagent])).toBe(
			"6 subagents working\u2026",
		);
		expect(
			hiddenBufferActiveLabel([
				{
					...singleAgySubagent,
					status: "completed",
					nestedCalls: [
						{
							type: "tool_call",
							toolCallId: "nested-1",
							status: "pending",
						},
					],
				},
			]),
		).toBe("Subagent working: Vault Publish Researcher\u2026");
		expect(hiddenBufferActiveLabel([readCall("r1")])).toBe(
			"Working\u2026",
		);
		expect(hasSubagentToolCall([singleAgySubagent])).toBe(true);
		expect(hasSubagentToolCall([readCall("r1")])).toBe(false);
		expect(
			hiddenBufferActiveLabel([singleAgySubagent], {
				awaitingSubagent: true,
			}),
		).toBe("Awaiting subagent results\u2026");
		expect(
			hiddenBufferActiveLabel(
				[{ ...batchAgySubagent, status: "completed" }],
				{ awaitingSubagent: true },
			),
		).toBe("Awaiting 6 subagents\u2026");
	});
});

describe("plan document promotion and folding", () => {
	const agyPlanCall: ToolCallMessageContent = {
		type: "tool_call",
		toolCallId: "agy-plan-1",
		kind: "edit",
		status: "completed",
		title: "File /C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
		locations: [
			{ path: "/C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md" },
		],
		rawInput: {
			ArtifactMetadata: { UserFacing: true, RequestFeedback: true },
			Content: "# Plan",
			Path: "C:\\Users\\me\\.gemini\\antigravity-cli\\brain\\s1\\plan.md",
		},
	};

	const exitPlanCall: ToolCallMessageContent = {
		type: "tool_call",
		toolCallId: "claude-plan-1",
		kind: "think",
		status: "completed",
		title: "ExitPlanMode",
		rawInput: { plan: "# Claude Plan" },
	};

	const regularNoteEdit: ToolCallMessageContent = {
		type: "tool_call",
		toolCallId: "note-edit-1",
		kind: "edit",
		status: "completed",
		title: "Edit Notes/plan for failure.md",
		locations: [{ path: "Notes/plan for failure.md" }],
	};

	it("keeps plan/artifact tool calls out of hidden buffer and compact grouping", () => {
		expect(isHiddenTraceItem(agyPlanCall)).toBe(false);
		expect(isHiddenTraceItem(exitPlanCall)).toBe(false);
		expect(isHiddenTraceItem(regularNoteEdit)).toBe(true);

		for (const level of LEVELS) {
			expect(shouldGroupNoisyTool(agyPlanCall, level)).toBe(false);
			expect(shouldGroupNoisyTool(exitPlanCall, level)).toBe(false);
		}
		expect(shouldGroupNoisyTool(regularNoteEdit, "compact")).toBe(true);
	});

	it("never folds plan documents at hidden, compact, or full", () => {
		for (const level of LEVELS) {
			expect(
				shouldFoldToolDetails({
					kind: "edit",
					status: "completed",
					verbosity: level,
					isPlanDocument: true,
				}),
			).toBe(false);
			expect(
				shouldFoldToolDetails({
					kind: "think",
					status: "completed",
					verbosity: level,
					rawInput: { _toolName: "createPlan" },
				}),
			).toBe(false);
			expect(
				shouldFoldToolDetails({
					kind: "think",
					status: "completed",
					verbosity: level,
					rawInput: { _toolName: "ExitPlanMode" },
				}),
			).toBe(false);
		}
	});
});
