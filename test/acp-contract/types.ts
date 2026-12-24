import type * as acp from "@agentclientprotocol/sdk";
import type { ChatMessage, ToolCallMessageContent } from "../../src/types/chat";
import type {
	SessionConfigOption,
	SessionModeState,
	SessionUsage,
	SlashCommand,
} from "../../src/types/session";

export interface AcpHarnessCapabilities {
	supportsConfigOptions: boolean;
	supportsLegacyModes: boolean;
	supportsPlanV1: boolean;
	supportsPlanUpdateV2: boolean;
	supportsToolPlanDocuments: boolean;
	supportsElicitationForm: boolean;
	supportsCursorAskQuestion: boolean;
	supportsCursorCreatePlan: boolean;
	supportsCursorTask: boolean;
	supportsSubagentTranscript: boolean;
	echoesUserMessageChunkLive: boolean;
	supportsSessionLoad: boolean;
}

export interface AcpContractControlsScenario {
	initialConfigOptions?: SessionConfigOption[];
	updatedConfigOptions?: acp.SessionConfigOption[];
	initialModes?: SessionModeState;
	updatedModeId?: string;
	availableCommands?: acp.AvailableCommand[];
	sessionInfo?: {
		title?: string | null;
		updatedAt?: string | null;
	};
	usage?: SessionUsage;
	expectedAvailableCommands?: SlashCommand[];
}

export interface AcpContractStreamingScenario {
	thoughts: string[];
	textChunks: string[];
	echoUserChunkLive?: string;
	replayHistory?: Array<{
		role: "user" | "assistant";
		text: string;
	}>;
}

export interface AcpContractToolPlanDocumentScenario {
	label: string;
	updates: acp.SessionUpdate[];
	expectedTitleSubstring: string;
	expectedMarkdownSubstring: string;
	expectFeedbackBadge?: boolean;
	expectSummarySubstring?: string;
}

export interface AcpContractV2PlanScenario {
	label: string;
	plan: acp.PlanUpdateContent | acp.Plan;
	expectedKind: "items" | "markdown" | "file";
	expectedText: string;
	removeAfter?: boolean;
}

export interface AcpContractPlansScenario {
	v1Entries?: acp.PlanEntry[];
	v2Updates?: AcpContractV2PlanScenario[];
	toolPlanDocuments?: AcpContractToolPlanDocumentScenario[];
	cursorCreatePlan?: {
		label: string;
		params: {
			toolCallId?: string;
			name?: string;
			overview?: string;
			plan?: string;
			planId?: string;
			title?: string;
			filePath?: string;
			todos?: Array<{ id: string; content: string; status: string }>;
		};
		expectedMarkdownSubstring: string;
	};
}

export interface AcpContractElicitationFormScenario {
	message: string;
	requestedSchema: Extract<
		acp.CreateElicitationRequest,
		{ mode: "form" }
	>["requestedSchema"];
	expectedPromptTitle: string;
	selectOptionLabel?: string;
	acceptContent: Record<string, string | number | boolean | string[]>;
	otherFlow?: {
		otherOptionLabel?: string;
		otherPlaceholder: string;
		otherValue: string;
		companionKey: string;
	};
}

export interface AcpContractMultiStepElicitationScenario {
	message: string;
	requestedSchema: Extract<
		acp.CreateElicitationRequest,
		{ mode: "form" }
	>["requestedSchema"];
	steps: Array<{
		expectedTitle: string;
		selectOptionLabel: string;
	}>;
	expectedFinalContent: Record<string, string | number | boolean | string[]>;
}

export interface AcpContractElicitationsScenario {
	formQuestion?: AcpContractElicitationFormScenario;
	multiStepQuestion?: AcpContractMultiStepElicitationScenario;
	cursorAskQuestion?: {
		params: {
			toolCallId?: string;
			prompt?: string;
			questions: Array<{
				id?: string;
				prompt: string;
				options: Array<{ id: string; label: string }>;
				allowMultiple?: boolean;
			}>;
		};
		expectedPromptTitle: string;
		selectOptionLabel: string;
		expectedAcceptResult: Record<string, unknown>;
	};
}

export interface AcpContractPermissionsScenario {
	request: Omit<acp.RequestPermissionRequest, "sessionId">;
	expectedTitleSubstring: string;
}

export interface AcpContractToolsScenario {
	readUpdates: acp.SessionUpdate[];
	editDiffUpdates: acp.SessionUpdate[];
	executeCommand: {
		updates: acp.SessionUpdate[];
		expectedCommandText: string;
	};
	imageUpdates?: acp.SessionUpdate[];
	failedTool: {
		updates: acp.SessionUpdate[];
		expectedFailedCountLenient: number;
		expectedFailedCountStrict: number;
	};
}

export interface AcpContractSubagentsScenario {
	single?: {
		parentUpdates: Array<{
			update: acp.SessionUpdate;
			meta?: Record<string, unknown>;
		}>;
		childUpdates: Array<{
			update: acp.SessionUpdate;
			meta?: Record<string, unknown>;
		}>;
		expectedParentTitle: string;
		expectedChildTitleOrText: string;
	};
	batch?: {
		updates: acp.SessionUpdate[];
		expectedCount: number;
		expectedLabel: string;
	};
	cursorTask?: {
		updates: Array<{
			toolCallId: string;
			title?: string;
			status: "pending" | "in_progress" | "completed" | "failed";
			text?: string;
		}>;
		expectedTitle: string;
	};
}

export interface AcpHarnessContractAdapter {
	harnessId: string;
	displayName: string;
	capabilities: AcpHarnessCapabilities;

	buildNewSessionResponse?: (
		sessionId: string,
	) => Partial<acp.NewSessionResponse>;

	controls: AcpContractControlsScenario;
	streaming: AcpContractStreamingScenario;
	plans: AcpContractPlansScenario;
	elicitations: AcpContractElicitationsScenario;
	permissions: AcpContractPermissionsScenario;
	tools: AcpContractToolsScenario;
	subagents: AcpContractSubagentsScenario;

	/** Optional custom assertions on persisted/exported output for harness-specific formats. */
	verifyExportedMarkdown?: (
		markdown: string,
		messages: ChatMessage[],
	) => void;
	/** Optional helper to inspect a tool call produced by this adapter. */
	classifyToolCall?: (tool: ToolCallMessageContent) => string;
}
