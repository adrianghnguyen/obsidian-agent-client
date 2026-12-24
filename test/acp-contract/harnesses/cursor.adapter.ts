import type { AcpHarnessContractAdapter } from "../types";

export const cursorAdapter: AcpHarnessContractAdapter = {
	harnessId: "cursor",
	displayName: "Cursor (agent acp)",
	capabilities: {
		supportsConfigOptions: true,
		supportsLegacyModes: true,
		supportsPlanV1: false,
		supportsPlanUpdateV2: false,
		supportsToolPlanDocuments: true,
		supportsElicitationForm: false,
		supportsCursorAskQuestion: true,
		supportsCursorCreatePlan: true,
		supportsCursorTask: true,
		supportsSubagentTranscript: true,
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
				currentValue: "composer-2.5[fast=true]",
				options: [
					{ value: "composer-2.5[fast=true]", name: "composer-2.5" },
					{ value: "gemini-4-neon[context=300k,reasoning_effort=high]", name: "gemini-4-neon" },
				],
			},
		],
		modes: {
			currentModeId: "agent",
			availableModes: [
				{ id: "agent", name: "Agent", description: "Full agent capabilities" },
				{ id: "plan", name: "Plan", description: "Read-only planning mode" },
				{ id: "ask", name: "Ask", description: "Q&A mode" },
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
				currentValue: "composer-2.5[fast=true]",
				options: [
					{ value: "composer-2.5[fast=true]", name: "composer-2.5" },
					{ value: "gemini-4-neon[context=300k,reasoning_effort=high]", name: "gemini-4-neon" },
				],
			},
		],
		updatedConfigOptions: [
			{
				id: "model",
				name: "Model",
				category: "model",
				type: "select",
				currentValue: "gemini-4-neon[context=300k,reasoning_effort=high]",
				options: [
					{ value: "composer-2.5[fast=true]", name: "composer-2.5" },
					{ value: "gemini-4-neon[context=300k,reasoning_effort=high]", name: "gemini-4-neon" },
				],
			},
		],
		initialModes: {
			currentModeId: "agent",
			availableModes: [
				{ id: "agent", name: "Agent" },
				{ id: "plan", name: "Plan" },
				{ id: "ask", name: "Ask" },
			],
		},
		updatedModeId: "plan",
		availableCommands: [
			{ name: "plan", description: "Draft an implementation plan" },
		],
		expectedAvailableCommands: [
			{ name: "plan", description: "Draft an implementation plan", hint: null },
		],
	},
	streaming: {
		thoughts: ["Scanning project files..."],
		textChunks: ["Cursor analysis ", "complete."],
		replayHistory: [
			{ role: "user", text: "Analyze the project" },
			{ role: "assistant", text: "Cursor analysis complete." },
		],
	},
	plans: {
		cursorCreatePlan: {
			label: "Cursor Create Plan",
			params: {
				toolCallId: "cur-create-plan-1",
				name: "API Refactor Plan",
				planId: "cursor-plan-1",
				title: "API Refactor Plan",
				plan: "# API Refactor Plan\n\n- Extract router module\n- Add contract tests\n",
				filePath: "/workspace/.cursor/plans/api-refactor.plan.md",
			},
			expectedMarkdownSubstring: "Extract router module",
		},
		toolPlanDocuments: [
			{
				label: "Cursor *.plan.md diff",
				updates: [
					{
						sessionUpdate: "tool_call",
						toolCallId: "cur-plan-1",
						title: "Write .cursor/plans/api-refactor.plan.md",
						kind: "edit",
						status: "completed",
						locations: [{ path: "/workspace/.cursor/plans/api-refactor.plan.md" }],
						content: [
							{
								type: "diff",
								path: "/workspace/.cursor/plans/api-refactor.plan.md",
								oldText: "",
								newText: "# API Refactor Plan\n\n- Extract router module\n- Add contract tests\n",
							},
						],
					},
				],
				expectedTitleSubstring: "api-refactor.plan.md",
				expectedMarkdownSubstring: "Extract router module",
			},
		],
	},
	elicitations: {
		cursorAskQuestion: {
			params: {
				toolCallId: "cur-ask-1",
				prompt: "Choose your preferred test runner",
				questions: [
					{
						id: "runner",
						prompt: "Which test runner should we configure?",
						options: [
							{ id: "vitest", label: "Vitest" },
							{ id: "jest", label: "Jest" },
						],
						allowMultiple: false,
					},
				],
			},
			expectedPromptTitle: "Which test runner should we configure?",
			selectOptionLabel: "Vitest",
			expectedAcceptResult: {
				outcome: {
					outcome: "answered",
					answers: { runner: "vitest" },
				},
			},
		},
	},
	permissions: {
		request: {
			toolCall: {
				toolCallId: "cur-perm-1",
				title: "Execute npm test",
				kind: "execute",
				status: "pending",
				rawInput: { command: "npm", args: ["test"] },
			},
			options: [
				{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
				{ optionId: "reject_once", name: "Reject", kind: "reject_once" },
			],
		},
		expectedTitleSubstring: "Execute npm test",
	},
	tools: {
		readUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "cur-read-1",
				title: "Read Welcome.md",
				kind: "read",
				status: "completed",
				locations: [{ path: "Welcome.md" }],
				content: [{ type: "content", content: { type: "text", text: "# Welcome" } }],
			},
		],
		editDiffUpdates: [
			{
				sessionUpdate: "tool_call",
				toolCallId: "cur-edit-1",
				title: "Edit Welcome.md",
				kind: "edit",
				status: "completed",
				locations: [{ path: "Welcome.md" }],
				content: [
					{
						type: "diff",
						path: "Welcome.md",
						oldText: "Draft",
						newText: "Ready",
					},
				],
			},
		],
		executeCommand: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "cur-exec-1",
					title: "Run tests",
					kind: "execute",
					status: "completed",
					rawInput: { command: "npm", args: ["run", "test"] },
					content: [{ type: "content", content: { type: "text", text: "Tests passed" } }],
				},
			],
			expectedCommandText: "npm run test",
		},
		failedTool: {
			updates: [
				{
					sessionUpdate: "tool_call",
					toolCallId: "cur-fail-1",
					title: "Run build",
					kind: "execute",
					status: "failed",
					rawOutput: { exitCode: 1, stderr: "Build failed" },
				},
			],
			expectedFailedCountLenient: 1,
			expectedFailedCountStrict: 1,
		},
	},
	subagents: {
		cursorTask: {
			updates: [
				{
					toolCallId: "cur-task-1",
					title: "Explore codebase",
					status: "pending",
					text: "Searching for handlers...",
				},
				{
					toolCallId: "cur-task-1",
					title: "Explore codebase",
					status: "completed",
					text: "Found 3 handlers.",
				},
			],
			expectedTitle: "Explore codebase",
		},
	},
};
