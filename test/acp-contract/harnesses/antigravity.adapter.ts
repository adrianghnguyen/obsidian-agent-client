import type * as acp from "@agentclientprotocol/sdk";
import type { AcpHarnessContractAdapter } from "../types";

export const antigravityAdapter: AcpHarnessContractAdapter = {
	harnessId: "antigravity",
	displayName: "Antigravity (agy acp)",
	capabilities: {
		supportsConfigOptions: true,
		supportsLegacyModes: true,
		supportsPlanV1: false,
		supportsPlanUpdateV2: false,
		supportsToolPlanDocuments: true,
		supportsElicitationForm: true,
		supportsCursorAskQuestion: false,
		supportsCursorCreatePlan: false,
		supportsCursorTask: false,
		supportsSubagentTranscript: true,
		echoesUserMessageChunkLive: true,
		supportsSessionLoad: true,
	},
	buildNewSessionResponse: (sessionId) => ({
		sessionId,
		configOptions: [
			{
				id: "model",
				name: "Model",
				category: "model",
				type: "select",
				currentValue: "gemini-4-neon",
				options: [
					{ value: "gemini-4-neon", name: "Gemini Neon" },
					{ value: "gemini-4-carbon", name: "Gemini Carbon" },
					{ value: "gemini-4-hydrogen", name: "Gemini Hydrogen" },
				],
			},
		],
		modes: {
			currentModeId: "default",
			availableModes: [
				{ id: "default", name: "Default", description: "Ask before edits and commands." },
				{ id: "accept-edits", name: "Accept edits", description: "Approve file edits." },
				{ id: "auto", name: "Auto", description: "Approve edits and safe commands." },
				{ id: "plan", name: "Plan", description: "Plan carefully before executing." },
			],
		},
	}),
	controls: {
		initialConfigOptions: [
			{
				id: "model",
				name: "Model",
				category: "model",
				type: "select",
				currentValue: "gemini-4-neon",
				options: [
					{ value: "gemini-4-neon", name: "Gemini Neon" },
					{ value: "gemini-4-carbon", name: "Gemini Carbon" },
				],
			},
		],
		updatedConfigOptions: [
			{
				id: "model",
				name: "Model",
				category: "model",
				type: "select",
				currentValue: "gemini-4-carbon",
				options: [
					{ value: "gemini-4-neon", name: "Gemini Neon" },
					{ value: "gemini-4-carbon", name: "Gemini Carbon" },
				],
			},
		],
		initialModes: {
			currentModeId: "default",
			availableModes: [
				{ id: "default", name: "Default" },
				{ id: "plan", name: "Plan" },
			],
		},
		updatedModeId: "plan",
		availableCommands: [
			{ name: "review", description: "Review changes in the workspace" },
			{ name: "compact", description: "Compact conversation context" },
		],
		expectedAvailableCommands: [
			{ name: "review", description: "Review changes in the workspace", hint: null },
			{ name: "compact", description: "Compact conversation context", hint: null },
		],
		sessionInfo: {
			title: "Antigravity Architecture Review",
			updatedAt: "2026-12-24T12:00:00Z",
		},
		usage: {
			used: 4200,
			size: 128000,
			cost: { amount: 0.012, currency: "USD" },
		},
	},
	streaming: {
		thoughts: ["Checking workspace structure...", "Preparing concise summary."],
		textChunks: ["Here is the ", "synthesized summary."],
		echoUserChunkLive: "Summarize the architecture note",
		replayHistory: [
			{ role: "user", text: "Summarize the architecture note" },
			{ role: "assistant", text: "Here is the synthesized summary." },
		],
	},
	plans: {
		toolPlanDocuments: [
			{
				label: "Artifact plan.md with ArtifactMetadata",
				updates: [
					{
						sessionUpdate: "tool_call",
						toolCallId: "ag-plan-1",
						title: "Editing /C:/Users/demo/.gemini/antigravity-cli/brain/session-1/plan.md",
						kind: "edit",
						status: "in_progress",
						locations: [
							{ path: "/C:/Users/demo/.gemini/antigravity-cli/brain/session-1/plan.md" },
						],
						rawInput: {
							TargetFile: "/C:/Users/demo/.gemini/antigravity-cli/brain/session-1/plan.md",
							ArtifactMetadata: {
								UserFacing: true,
								RequestFeedback: true,
								Summary: "Add healthcheck endpoint with unit tests.",
							},
						},
					},
					{
						sessionUpdate: "tool_call_update",
						toolCallId: "ag-plan-1",
						status: "completed",
						content: [
							{
								type: "diff",
								path: "/C:/Users/demo/.gemini/antigravity-cli/brain/session-1/plan.md",
								oldText: "",
								newText:
									"# Healthcheck Implementation Plan\n\n## Steps\n- Add `/healthz` handler\n- Register route in server\n- Add unit tests\n",
							},
						],
					},
				],
				expectedTitleSubstring: "plan.md",
				expectedMarkdownSubstring: "Healthcheck Implementation Plan",
				expectFeedbackBadge: true,
				expectSummarySubstring: "Add healthcheck endpoint",
			},
			{
				label: "Artifact learning_proposal.md",
				updates: [
					{
						sessionUpdate: "tool_call",
						toolCallId: "ag-plan-2",
						title: "Creating learning_proposal.md",
						kind: "edit",
						status: "completed",
						locations: [
							{ path: "/C:/Users/demo/.gemini/antigravity-cli/brain/session-1/learning_proposal.md" },
						],
						rawInput: {
							TargetFile: "/C:/Users/demo/.gemini/antigravity-cli/brain/session-1/learning_proposal.md",
							ArtifactMetadata: {
								UserFacing: true,
								RequestFeedback: false,
								Summary: "Proposed spaced-repetition curriculum outline.",
							},
						},
						content: [
							{
								type: "diff",
								path: "/C:/Users/demo/.gemini/antigravity-cli/brain/session-1/learning_proposal.md",
								oldText: "",
								newText: "# Learning Proposal\n\n- Module 1: Fundamentals\n- Module 2: Practice\n",
							},
						],
					},
				],
				expectedTitleSubstring: "learning_proposal.md",
				expectedMarkdownSubstring: "Learning Proposal",
				expectFeedbackBadge: false,
				expectSummarySubstring: "spaced-repetition curriculum",
			},
		],
	},
	elicitations: {
		formQuestion: {
			message: "Select target format",
			requestedSchema: {
				type: "object",
				properties: {
					q1: {
						type: "string",
						title: "Which output format?",
						oneOf: [
							{ const: "markdown", title: "Markdown" },
							{ const: "json", title: "JSON" },
						],
					},
					q1_other: {
						type: "string",
						title: "Other format",
						description: "Specify a custom output format",
					},
				},
				required: ["q1"],
			},
			expectedPromptTitle: "Which output format?",
			selectOptionLabel: "Markdown",
			acceptContent: { q1: "markdown" },
			otherFlow: {
				otherOptionLabel: "Other",
				otherPlaceholder: "Specify a custom output format",
				otherValue: "YAML",
				companionKey: "q1_other",
			},
		},
	},
	permissions: {
		request: {
			toolCall: {
				toolCallId: "ag-perm-1",
				title: "Run unit tests",
				kind: "execute",
				status: "pending",
				rawInput: JSON.stringify({ CommandLine: "npm test", Cwd: "/workspace" }),
			},
			options: [
				{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
				{ optionId: "reject_once", name: "Reject", kind: "reject_once" },
			],
		},
		expectedTitleSubstring: "Run unit tests",
	},
	tools: {
		readUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "ag-read-1",
				title: "Read Notes/Architecture.md",
				kind: "read",
				status: "completed",
				locations: [{ path: "Notes/Architecture.md" }],
				content: [{ type: "content", content: { type: "text", text: "# Architecture\n\nModular design." } }],
			},
		],
		editDiffUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "ag-edit-1",
				title: "Edit Notes/Architecture.md",
				kind: "edit",
				status: "completed",
				locations: [{ path: "Notes/Architecture.md" }],
				content: [
					{
						type: "diff",
						path: "Notes/Architecture.md",
						oldText: "status: draft",
						newText: "status: reviewed",
					},
				],
			},
		],
		executeCommand: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "ag-exec-1",
					title: "Run command",
					kind: "execute",
					status: "completed",
					rawInput: JSON.stringify({ CommandLine: "npm test -- --run", Cwd: "/workspace" }) as unknown as Record<string, unknown>,
					content: [{ type: "content", content: { type: "text", text: "All tests passed." } }],
				},
			],
			expectedCommandText: "npm test -- --run",
		},
		failedTool: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "ag-fail-1",
					title: "Run lint",
					kind: "execute",
					status: "failed",
					rawOutput: { error: "Command exited with code 1" },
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
						toolCallId: "ag-sub-1",
						title: "invoke_subagent: Inspect architecture",
						kind: "other",
						status: "in_progress",
						rawInput: {
							Name: "arch-inspector",
							Task: "Inspect Notes/Architecture.md",
						},
					},
				},
			],
			childUpdates: [
				{
					update: {
						sessionUpdate: "tool_call",
						toolCallId: "ag-sub-1-child-1",
						title: "Read Notes/Architecture.md",
						kind: "read",
						status: "completed",
						locations: [{ path: "Notes/Architecture.md" }],
					},
					meta: {
						antigravity: {
							parentToolUseId: "ag-sub-1",
							subagent: true,
						},
					},
				},
			],
			expectedParentTitle: "invoke_subagent",
			expectedChildTitleOrText: "Notes/Architecture.md",
		},
		batch: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "ag-batch-1",
					title: "invoke_subagent (2 subagents)",
					kind: "other",
					status: "completed",
					rawInput: {
						Subagents: [
							{ Role: "reader-1", TypeName: "reader", Prompt: "Inspect config" },
							{ Role: "reader-2", TypeName: "reader", Prompt: "Inspect tests" },
						],
					},
				} satisfies acp.SessionUpdate,
			],
			expectedCount: 2,
			expectedLabel: "invoke_subagent",
		},
	},
};
