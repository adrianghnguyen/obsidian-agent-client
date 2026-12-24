// @vitest-environment jsdom
import { defineAcpContractSuite } from "./suite";
import type { AcpHarnessContractAdapter } from "./types";

const acpStandardAdapter: AcpHarnessContractAdapter = {
	harnessId: "acp-standard",
	displayName: "ACP Standard Spec",
	capabilities: {
		supportsConfigOptions: true,
		supportsLegacyModes: true,
		supportsPlanV1: true,
		supportsPlanUpdateV2: true,
		supportsToolPlanDocuments: false,
		supportsElicitationForm: true,
		supportsCursorAskQuestion: false,
		supportsCursorCreatePlan: false,
		supportsCursorTask: false,
		supportsSubagentTranscript: true,
		echoesUserMessageChunkLive: false,
		supportsSessionLoad: true,
	},
	buildNewSessionResponse: () => ({
		configOptions: [
			{
				id: "model",
				name: "Model",
				type: "select",
				category: "model",
				currentValue: "spec-model-1",
				options: [
					{ value: "spec-model-1", name: "Spec Model 1" },
					{ value: "spec-model-2", name: "Spec Model 2" },
				],
			},
		],
		modes: {
			availableModes: [
				{ id: "code", name: "Code" },
				{ id: "architect", name: "Architect" },
			],
			currentModeId: "code",
		},
	}),
	controls: {
		initialConfigOptions: [
			{
				id: "model",
				name: "Model",
				type: "select",
				category: "model",
				currentValue: "spec-model-1",
				options: [
					{ value: "spec-model-1", name: "Spec Model 1" },
					{ value: "spec-model-2", name: "Spec Model 2" },
				],
			},
		],
		updatedConfigOptions: [
			{
				id: "model",
				name: "Model",
				type: "select",
				category: "model",
				currentValue: "spec-model-2",
				options: [
					{ value: "spec-model-1", name: "Spec Model 1" },
					{ value: "spec-model-2", name: "Spec Model 2" },
				],
			},
		],
		initialModes: {
			availableModes: [
				{ id: "code", name: "Code" },
				{ id: "architect", name: "Architect" },
			],
			currentModeId: "code",
		},
		updatedModeId: "architect",
		availableCommands: [
			{
				name: "plan",
				description: "Draft an implementation plan",
				input: { hint: "topic" },
			},
		],
		sessionInfo: {
			title: "ACP Standard Contract Session",
			updatedAt: "2026-12-24T12:00:00Z",
		},
		usage: {
			used: 1200,
			size: 128000,
			cost: { amount: 0.01, currency: "USD" },
		},
	},
	streaming: {
		thoughts: ["Evaluating protocol requirements..."],
		textChunks: ["Here is the ", "standard ACP response."],
		replayHistory: [
			{ role: "user", text: "Hello from replay" },
			{ role: "assistant", text: "Replayed assistant response" },
		],
	},
	plans: {
		v1Entries: [
			{
				content: "Define protocol contract",
				status: "completed",
				priority: "high",
			},
			{
				content: "Verify UI rendering",
				status: "in_progress",
				priority: "medium",
			},
		],
		v2Updates: [
			{
				label: "v2 items plan",
				plan: {
					id: "plan-items-1",
					type: "items",
					entries: [
						{
							content: "Implement L1 wire check",
							status: "completed",
							priority: "high",
						},
					],
				},
				expectedKind: "items",
				expectedText: "Implement L1 wire check",
				removeAfter: true,
			},
			{
				label: "v2 markdown plan",
				plan: {
					id: "plan-md-1",
					type: "markdown",
					content:
						"# Implementation Plan\n\n- Verify inline markdown rendering",
				},
				expectedKind: "markdown",
				expectedText: "Verify inline markdown rendering",
				removeAfter: false,
			},
			{
				label: "v2 in-vault file plan",
				plan: {
					id: "plan-file-1",
					type: "file",
					uri: "file:///vault/plans/spec-plan.md",
				},
				expectedKind: "file",
				expectedText: "spec-plan.md",
				removeAfter: true,
			},
		],
	},
	elicitations: {
		formQuestion: {
			message: "Standard elicitation prompt",
			requestedSchema: {
				type: "object",
				properties: {
					choice: {
						type: "string",
						title: "Select target environment",
						oneOf: [
							{ const: "dev", title: "Development" },
							{ const: "prod", title: "Production" },
						],
					},
					choice_other: {
						type: "string",
						title: "Other",
						description: "Custom environment name",
					},
				},
				required: ["choice"],
			},
			expectedPromptTitle: "Select target environment",
			selectOptionLabel: "Development",
			acceptContent: { choice: "dev" },
			otherFlow: {
				otherOptionLabel: "Other",
				otherPlaceholder: "Custom environment name",
				otherValue: "staging-eu",
				companionKey: "choice_other",
			},
		},
	},
	permissions: {
		request: {
			toolCall: {
				toolCallId: "perm-exec-1",
				title: "Run contract verification command",
				kind: "execute",
				status: "pending",
			},
			options: [
				{
					optionId: "allow-once",
					name: "Allow once",
					kind: "allow_once",
				},
				{
					optionId: "reject-once",
					name: "Reject",
					kind: "reject_once",
				},
			],
		},
		expectedTitleSubstring: "Run contract verification command",
	},
	tools: {
		readUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "tool-read-1",
				title: "Read src/index.ts",
				kind: "read",
				status: "completed",
			},
		],
		editDiffUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "tool-edit-1",
				title: "Edit src/index.ts",
				kind: "edit",
				status: "completed",
				content: [
					{
						type: "diff",
						path: "/vault/src/index.ts",
						oldText: "const v = 1;",
						newText: "const v = 2;",
					},
				],
			},
		],
		executeCommand: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "tool-exec-1",
					title: "Run tests",
					kind: "execute",
					status: "completed",
					rawInput: {
						command: "npm",
						args: ["test"],
					},
				},
			],
			expectedCommandText: "npm test",
		},
		failedTool: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "tool-fail-1",
					title: "Run failing check",
					kind: "execute",
					status: "failed",
					rawOutput: { exitCode: 1, error: "Command failed" },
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
						toolCallId: "subagent-parent-1",
						title: "Delegate code review",
						kind: "other",
						status: "in_progress",
					},
					meta: { subagent: true },
				},
			],
			childUpdates: [
				{
					update: {
						sessionUpdate: "tool_call",
						toolCallId: "subagent-child-1",
						title: "Inspect module",
						kind: "read",
						status: "completed",
					},
					meta: { parentToolUseId: "subagent-parent-1" },
				},
			],
			expectedParentTitle: "Delegate code review",
			expectedChildTitleOrText: "Inspect module",
		},
	},
};

defineAcpContractSuite(acpStandardAdapter);
