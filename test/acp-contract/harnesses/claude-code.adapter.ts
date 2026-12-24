import type { AcpHarnessContractAdapter } from "../types";

export const claudeCodeAdapter: AcpHarnessContractAdapter = {
	harnessId: "claude-code",
	displayName: "Claude Code (claude-agent-acp)",
	capabilities: {
		supportsConfigOptions: false,
		supportsLegacyModes: true,
		supportsPlanV1: true,
		supportsPlanUpdateV2: false,
		supportsToolPlanDocuments: true,
		supportsElicitationForm: true,
		supportsCursorAskQuestion: false,
		supportsCursorCreatePlan: false,
		supportsCursorTask: false,
		supportsSubagentTranscript: true,
		echoesUserMessageChunkLive: false,
		supportsSessionLoad: true,
	},
	buildNewSessionResponse: (sessionId) => ({
		sessionId,
		modes: {
			currentModeId: "default",
			availableModes: [
				{ id: "default", name: "Default" },
				{ id: "plan", name: "Plan" },
				{ id: "acceptEdits", name: "Accept Edits" },
			],
		},
	}),
	controls: {
		initialModes: {
			currentModeId: "default",
			availableModes: [
				{ id: "default", name: "Default" },
				{ id: "plan", name: "Plan" },
			],
		},
		updatedModeId: "plan",
		availableCommands: [
			{ name: "compact", description: "Compact session history" },
		],
		expectedAvailableCommands: [
			{ name: "compact", description: "Compact session history", hint: null },
		],
	},
	streaming: {
		thoughts: ["Evaluating module boundaries..."],
		textChunks: ["Claude Code ", "response ready."],
		replayHistory: [
			{ role: "user", text: "Check module boundaries" },
			{ role: "assistant", text: "Claude Code response ready." },
		],
	},
	plans: {
		v1Entries: [
			{ content: "Inspect existing router", priority: "high", status: "completed" },
			{ content: "Draft refactor plan", priority: "high", status: "in_progress" },
			{ content: "Verify tests pass", priority: "medium", status: "pending" },
		],
		toolPlanDocuments: [
			{
				label: "Claude Code ~/.claude/plans/refactor.md + ExitPlanMode",
				updates: [
					{
						sessionUpdate: "tool_call",
						toolCallId: "cc-plan-write-1",
						title: "Write ~/.claude/plans/refactor.md",
						kind: "edit",
						status: "completed",
						locations: [{ path: "/home/demo/.claude/plans/refactor.md" }],
						content: [
							{
								type: "diff",
								path: "/home/demo/.claude/plans/refactor.md",
								oldText: "",
								newText: "# Refactor Plan\n\n1. Split parser module\n2. Run vitest\n",
							},
						],
					},
					{
						sessionUpdate: "tool_call",
						toolCallId: "cc-exit-plan-1",
						title: "ExitPlanMode",
						kind: "other",
						status: "completed",
						rawInput: {
							plan: "# Refactor Plan\n\n1. Split parser module\n2. Run vitest\n",
						},
					},
				],
				expectedTitleSubstring: "refactor.md",
				expectedMarkdownSubstring: "Split parser module",
			},
		],
	},
	elicitations: {
		formQuestion: {
			message: "Choose persistence strategy",
			requestedSchema: {
				type: "object",
				properties: {
					storage: {
						type: "string",
						title: "Which storage backend?",
						oneOf: [
							{ const: "sqlite", title: "SQLite" },
							{ const: "json", title: "JSON file" },
						],
					},
					storage_custom: {
						type: "string",
						title: "Custom backend",
						description: "Enter a custom storage backend",
					},
				},
				required: ["storage"],
			},
			expectedPromptTitle: "Which storage backend?",
			selectOptionLabel: "SQLite",
			acceptContent: { storage: "sqlite" },
			otherFlow: {
				otherOptionLabel: "Other",
				otherPlaceholder: "Enter a custom storage backend",
				otherValue: "DuckDB",
				companionKey: "storage_custom",
			},
		},
	},
	permissions: {
		request: {
			toolCall: {
				toolCallId: "cc-perm-1",
				title: "Bash: npm test",
				kind: "execute",
				status: "pending",
				rawInput: { command: "npm test" },
			},
			options: [
				{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
				{ optionId: "reject_once", name: "Reject", kind: "reject_once" },
			],
		},
		expectedTitleSubstring: "Bash: npm test",
	},
	tools: {
		readUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "cc-read-1",
				title: "Read Project Spec.md",
				kind: "read",
				status: "completed",
				locations: [{ path: "Project Spec.md" }],
				content: [{ type: "content", content: { type: "text", text: "# Project Spec" } }],
			},
		],
		editDiffUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "cc-edit-1",
				title: "Edit Project Spec.md",
				kind: "edit",
				status: "completed",
				locations: [{ path: "Project Spec.md" }],
				content: [
					{
						type: "diff",
						path: "Project Spec.md",
						oldText: "TBD",
						newText: "Approved",
					},
				],
			},
		],
		executeCommand: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "cc-exec-1",
					title: "Bash",
					kind: "execute",
					status: "completed",
					rawInput: { command: "npx vitest run" },
					content: [{ type: "content", content: { type: "text", text: "PASS" } }],
				},
			],
			expectedCommandText: "npx vitest run",
		},
		failedTool: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "cc-fail-1",
					title: "Bash",
					kind: "execute",
					status: "failed",
					rawOutput: { error: "Exit code 2" },
				},
			],
			expectedFailedCountLenient: 1,
			expectedFailedCountStrict: 1,
		},
	},
	subagents: {
		single: {
			parentUpdates: [
				{
					update: {
						sessionUpdate: "tool_call",
						toolCallId: "cc-sub-1",
						title: "Agent: Review tests",
						kind: "other",
						status: "in_progress",
					},
				},
			],
			childUpdates: [
				{
					update: {
						sessionUpdate: "tool_call",
						toolCallId: "cc-sub-1-child-1",
						title: "Read test/suite.test.ts",
						kind: "read",
						status: "completed",
						locations: [{ path: "test/suite.test.ts" }],
					},
					meta: {
						claudeCode: {
							parentToolUseId: "cc-sub-1",
							subagent: true,
						},
					},
				},
			],
			expectedParentTitle: "Agent: Review tests",
			expectedChildTitleOrText: "test/suite.test.ts",
		},
	},
};
