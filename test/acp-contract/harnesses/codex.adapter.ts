import type * as acp from "@agentclientprotocol/sdk";
import type { AcpHarnessContractAdapter } from "../types";

export const codexAdapter: AcpHarnessContractAdapter = {
	harnessId: "codex",
	displayName: "Codex (codex-acp)",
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
		supportsSubagentTranscript: false,
		echoesUserMessageChunkLive: false,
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
				currentValue: "gpt-5.3-codex",
				options: [
					{ value: "gpt-5.3-codex", name: "GPT-5.3 Codex" },
					{ value: "gpt-5.4", name: "GPT-5.4" },
				],
			},
		],
		modes: {
			currentModeId: "auto",
			availableModes: [
				{ id: "auto", name: "Auto" },
				{ id: "plan", name: "Plan" },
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
				currentValue: "gpt-5.3-codex",
				options: [
					{ value: "gpt-5.3-codex", name: "GPT-5.3 Codex" },
					{ value: "gpt-5.4", name: "GPT-5.4" },
				],
			},
		],
		updatedConfigOptions: [
			{
				id: "model",
				name: "Model",
				category: "model",
				type: "select",
				currentValue: "gpt-5.4",
				options: [
					{ value: "gpt-5.3-codex", name: "GPT-5.3 Codex" },
					{ value: "gpt-5.4", name: "GPT-5.4" },
				],
			},
		],
		initialModes: {
			currentModeId: "auto",
			availableModes: [
				{ id: "auto", name: "Auto" },
				{ id: "plan", name: "Plan" },
			],
		},
		updatedModeId: "plan",
	},
	streaming: {
		thoughts: ["Analyzing diff targets..."],
		textChunks: ["Codex ", "patch applied."],
		replayHistory: [
			{ role: "user", text: "Apply patch" },
			{ role: "assistant", text: "Codex patch applied." },
		],
	},
	plans: {
		v1Entries: [
			{ content: "Inspect failing test", priority: "high", status: "completed" },
			{ content: "Update parser guard", priority: "high", status: "in_progress" },
		],
		v2Updates: [
			{
				label: "Codex v2 items plan",
				plan: {
					id: "codex-plan-items",
					type: "items",
					entries: [
						{ content: "Audit schema", priority: "high", status: "completed" },
						{ content: "Add regression test", priority: "medium", status: "pending" },
					],
				} as unknown as acp.Plan,
				expectedKind: "items",
				expectedText: "Audit schema",
			},
			{
				label: "Codex v2 markdown plan",
				plan: {
					id: "codex-plan-md",
					type: "markdown",
					content: "# Codex Plan\n\n- Tighten input validation\n- Run full suite\n",
				} as unknown as acp.Plan,
				expectedKind: "markdown",
				expectedText: "Tighten input validation",
				removeAfter: true,
			},
		],
	},
	elicitations: {
		formQuestion: {
			message: "Confirm rollout strategy",
			requestedSchema: {
				type: "object",
				properties: {
					strategy: {
						type: "string",
						title: "Rollout strategy",
						oneOf: [
							{ const: "canary", title: "Canary" },
							{ const: "full", title: "Full" },
						],
					},
				},
				required: ["strategy"],
			},
			expectedPromptTitle: "Rollout strategy",
			selectOptionLabel: "Canary",
			acceptContent: { strategy: "canary" },
		},
	},
	permissions: {
		request: {
			toolCall: {
				toolCallId: "cdx-perm-1",
				title: "Run shell: npm run build",
				kind: "execute",
				status: "pending",
				rawInput: { command: "npm run build" },
			},
			options: [
				{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
				{ optionId: "reject_once", name: "Reject", kind: "reject_once" },
			],
		},
		expectedTitleSubstring: "npm run build",
	},
	tools: {
		readUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "cdx-read-1",
				title: "Read package.json",
				kind: "read",
				status: "completed",
				locations: [{ path: "package.json" }],
				content: [{ type: "content", content: { type: "text", text: "{\"name\":\"demo\"}" } }],
			},
		],
		editDiffUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "cdx-edit-1",
				title: "Edit src/index.ts",
				kind: "edit",
				status: "completed",
				locations: [{ path: "src/index.ts" }],
				content: [
					{
						type: "diff",
						path: "src/index.ts",
						oldText: "return false;",
						newText: "return true;",
					},
				],
			},
		],
		executeCommand: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "cdx-exec-1",
					title: "Run shell",
					kind: "execute",
					status: "completed",
					rawInput: { command: "npm run build" },
					content: [{ type: "content", content: { type: "text", text: "Build succeeded" } }],
				},
			],
			expectedCommandText: "npm run build",
		},
		failedTool: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "cdx-fail-1",
					title: "Run shell",
					kind: "execute",
					status: "failed",
					rawOutput: { exitCode: 1 },
				},
			],
			expectedFailedCountLenient: 1,
			expectedFailedCountStrict: 1,
		},
	},
	subagents: {},
};
