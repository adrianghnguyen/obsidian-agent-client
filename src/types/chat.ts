/**
 * Domain Models for Chat Messages
 *
 * These types are independent of the Agent Client Protocol (ACP) library.
 * They represent the core domain concepts of this plugin and remain stable
 * even if the underlying protocol changes. The Adapter layer handles conversion
 * between these domain types and ACP protocol types.
 */

// ============================================================================
// Core Types
// ============================================================================

/**
 * Message role in a conversation.
 * - assistant: AI agent's messages
 * - user: User's messages
 */
export type Role = "assistant" | "user";

/**
 * Status of a tool call execution.
 */
export type ToolCallStatus = "pending" | "in_progress" | "completed" | "failed";

/**
 * Categories of tool operations.
 */
export type ToolKind =
	| "read" // Reading files or data
	| "edit" // Modifying existing content
	| "delete" // Removing files or data
	| "move" // Moving or renaming
	| "search" // Searching through content
	| "execute" // Running commands or scripts
	| "think" // Agent reasoning/planning
	| "fetch" // Fetching external resources
	| "switch_mode" // Changing operation mode
	| "other"; // Other operations

// ============================================================================
// Tool Call Content Types
// ============================================================================

/**
 * Content that can be included in a tool call result.
 * Maps ACP ToolCallContent: content blocks, diffs, and terminals.
 */
export type ToolCallContent =
	| DiffContent
	| TerminalContent
	| TextBlockContent
	| ImageBlockContent;

/**
 * Represents a file modification with before/after content.
 */
export interface DiffContent {
	type: "diff";
	path: string;
	newText: string;
	oldText?: string | null; // null or undefined for new files
}

/**
 * Reference to a terminal session created by a tool call.
 */
export interface TerminalContent {
	type: "terminal";
	terminalId: string;
}

/**
 * Standard ACP content block (text) produced by a tool call.
 * This is the usual payload for Agent/Task (subagent) results.
 */
export interface TextBlockContent {
	type: "content";
	text: string;
}

/**
 * Image produced by a tool call (ACP content block type "image").
 */
export interface ImageBlockContent {
	type: "image";
	data: string;
	mimeType: string;
	uri?: string;
}

// ============================================================================
// Supporting Types
// ============================================================================

/**
 * Location information for tool operations (e.g., which file/line was affected).
 */
export interface ToolCallLocation {
	path: string;
	line?: number | null; // null if the entire file is affected
}

/**
 * User's choice for permission requests.
 */
export interface PermissionOption {
	optionId: string;
	name: string;
	kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}

/**
 * Active permission request information.
 * Derived from messages by scanning for tool_call content with isActive permission.
 */
export interface ActivePermission {
	/** Permission request ID */
	requestId: string;
	/** Tool call ID that triggered the request */
	toolCallId: string;
	/** Available permission options */
	options: PermissionOption[];
}

/**
 * Entry in an agent's plan/task list.
 */
export interface PlanEntry {
	content: string;
	status: "pending" | "in_progress" | "completed";
	priority: "high" | "medium" | "low";
}

/**
 * Option for single-select or multi-select elicitation form fields.
 */
export interface ElicitationOption {
	value: string;
	label: string;
}

/**
 * Form field descriptor for ACP `elicitation/create` (`mode: "form"`)
 * and normalized vendor question requests (e.g. `cursor/ask_question`).
 */
export type ElicitationField =
	| {
			kind: "single_select";
			name: string;
			title?: string;
			description?: string;
			required: boolean;
			options: ElicitationOption[];
			defaultValue?: string;
			otherFieldName?: string;
			otherPlaceholder?: string;
	  }
	| {
			kind: "multi_select";
			name: string;
			title?: string;
			description?: string;
			required: boolean;
			options: ElicitationOption[];
			defaultValue?: string[];
			minItems?: number;
			maxItems?: number;
			otherFieldName?: string;
			otherPlaceholder?: string;
	  }
	| {
			kind: "string";
			name: string;
			title?: string;
			description?: string;
			required: boolean;
			defaultValue?: string;
			minLength?: number;
			maxLength?: number;
			pattern?: string;
			format?: "email" | "uri" | "date" | "date-time";
	  }
	| {
			kind: "number";
			name: string;
			title?: string;
			description?: string;
			required: boolean;
			integer: boolean;
			defaultValue?: number;
			minimum?: number;
			maximum?: number;
	  }
	| {
			kind: "boolean";
			name: string;
			title?: string;
			description?: string;
			required: boolean;
			defaultValue?: boolean;
	  };

export type ElicitationContentValue = string | number | boolean | string[];

export type ElicitationResponse =
	| {
			action: "accept";
			content: Record<string, ElicitationContentValue>;
	  }
	| {
			action: "decline";
	  }
	| {
			action: "cancel";
	  };

export interface ElicitationMessageContent {
	type: "elicitation";
	requestId: string;
	toolCallId?: string;
	message: string;
	fields: ElicitationField[];
	isActive?: boolean;
	response?: ElicitationResponse;
}

/**
 * Active elicitation request information.
 * Derived from messages by scanning for unresolved elicitation with isActive.
 */
export interface ActiveElicitation {
	requestId: string;
	message: string;
	fields: ElicitationField[];
}

/**
 * A tool call content block in a chat message.
 *
 * Nested Agent/Task (subagent) work is stored on the launching tool call
 * via `nestedCalls` rather than as separate top-level messages.
 */
export interface ToolCallMessageContent {
	type: "tool_call";
	toolCallId: string;
	title?: string | null;
	status: ToolCallStatus;
	kind?: ToolKind;
	content?: ToolCallContent[];
	locations?: ToolCallLocation[];
	rawInput?: { [k: string]: unknown };
	rawOutput?: { [k: string]: unknown };
	/** Tool-use id of the Agent/Task call that spawned this call, if any. */
	parentToolUseId?: string;
	/** True when this call launches a nested/subagent transcript. */
	subagent?: boolean;
	/** Child tool calls attributed to this subagent launch. */
	nestedCalls?: ToolCallMessageContent[];
	permissionRequest?: {
		requestId: string;
		options: PermissionOption[];
		selectedOptionId?: string;
		isCancelled?: boolean;
		isActive?: boolean;
	};
}

/**
 * Tool call information for permission requests.
 * Contains details about the operation being requested for user approval.
 */
export interface ToolCallInfo {
	toolCallId: string;
	title?: string | null;
	status?: ToolCallStatus | null;
	kind?: ToolKind | null;
	content?: ToolCallContent[] | null;
	locations?: ToolCallLocation[] | null;
	rawInput?: { [k: string]: unknown }; // Tool's input parameters
	rawOutput?: { [k: string]: unknown }; // Tool's output data
}

// ============================================================================
// Chat Message
// ============================================================================

/**
 * A single message in the chat history.
 *
 * Messages can contain multiple content blocks of different types
 * (text, images, tool calls, etc.) to represent rich conversations.
 */
export interface ChatMessage {
	id: string;
	role: Role;
	content: MessageContent[];
	timestamp: Date;
	/** End-to-end session/prompt duration for this assistant turn (ms). Hover-only in UI. */
	turnDurationMs?: number;
}

/**
 * Different types of content that can appear in a message.
 *
 * This union type represents all possible content blocks:
 * - text: Plain text from user or agent
 * - agent_thought: Agent's internal reasoning (often collapsed in UI)
 * - image: Visual content (base64 encoded)
 * - resource_link: Reference to a file the agent can access (URI only)
 * - tool_call: Agent's tool execution with results
 * - plan: Agent's task breakdown
 * - permission_request: Request for user approval
 * - terminal: Reference to a terminal session
 */
export interface SelectedChatSnippet {
	id: string;
	text: string;
	sourceLabel: string;
}

export type MessageContent =
	| {
			type: "text";
			text: string;
	  }
	| {
			type: "text_with_context";
			text: string;
			autoMentionContext?: {
				noteName: string;
				notePath: string;
				selection?: {
					fromLine: number;
					toLine: number;
				};
			};
			quotedSnippets?: SelectedChatSnippet[];
	  }
	| {
			type: "agent_thought";
			text: string;
	  }
	| {
			type: "image";
			data: string; // Base64 encoded image data
			mimeType: string; // e.g., "image/png"
			uri?: string; // Optional source URI
	  }
	| {
			type: "resource_link";
			uri: string; // Resource URI (e.g., "file:///path/to/file.pdf")
			name: string; // Human-readable file name
			mimeType?: string; // e.g., "application/pdf"
			size?: number; // File size in bytes
	  }
	| ToolCallMessageContent
	| {
			type: "plan";
			planId?: string;
			kind?: "items" | "markdown" | "file";
			entries?: PlanEntry[];
			markdown?: string;
			uri?: string;
	  }
	| ElicitationMessageContent
	| {
			type: "permission_request";
			toolCall: ToolCallInfo;
			options: PermissionOption[];
			selectedOptionId?: string;
			isCancelled?: boolean;
			isActive?: boolean;
	  }
	| {
			type: "terminal";
			terminalId: string;
	  }
	| {
			type: "connection_error";
			title: string;
			message: string;
			suggestion?: string;
			link?: { text: string; url: string };
	  };
/**
 * Attached file for ChatInput.
 *
 * Two kinds:
 * - "image": Base64 embedded image (from paste or D&D with image capability)
 * - "file": File reference by path (D&D non-image, or D&D image without capability)
 */
export interface AttachedFile {
	id: string;
	kind: "image" | "file";
	mimeType: string;

	/** Base64-encoded data (only for kind === "image") */
	data?: string;

	/** File name for display (only for kind === "file") */
	name?: string;

	/** Absolute file path (only for kind === "file") */
	path?: string;

	/** File size in bytes (only for kind === "file", for display + resource_link) */
	size?: number;
}

/**
 * ChatInput component state that can be shared between views.
 * Used for broadcast-prompt command.
 */
export interface ChatInputState {
	/** Text content in the input field */
	text: string;
	/** Attached files (images and non-image files) */
	files: AttachedFile[];
	/** Queued chat selection snippets */
	selectedSnippets?: SelectedChatSnippet[];
}
/**
 * Prompt Content Types
 *
 * Types representing content that can be included in a prompt sent to the agent.
 * These correspond to ACP ContentBlock types but are defined independently
 * to maintain domain layer isolation.
 */

/**
 * Text content in a prompt
 */
export interface TextPromptContent {
	type: "text";
	text: string;
}

/**
 * Image content in a prompt
 *
 * Images are sent as Base64-encoded data with their MIME type.
 * Supported MIME types: image/png, image/jpeg, image/gif, image/webp
 */
export interface ImagePromptContent {
	type: "image";
	/** Base64-encoded image data (without data: prefix) */
	data: string;
	/** MIME type of the image */
	mimeType: string;
}

/**
 * Annotations for resource content (ACP spec compliant)
 *
 * Provides hints to the agent about how to use or prioritize the resource.
 */
export interface ResourceAnnotations {
	/** Intended audience(s) for this resource */
	audience?: ("user" | "assistant")[];
	/** Importance (0.0 = least important, 1.0 = most important) */
	priority?: number;
	/** Last modified timestamp (ISO 8601) */
	lastModified?: string;
}

/**
 * Embedded resource content in a prompt
 *
 * Used when agent supports embeddedContext capability.
 * Contains file content with URI and metadata.
 * This allows the agent to receive structured context about referenced files.
 */
export interface ResourcePromptContent {
	type: "resource";
	resource: {
		/** Resource URI (e.g., "file:///path/to/note.md") */
		uri: string;
		/** MIME type of the resource */
		mimeType: string;
		/** Text content of the resource */
		text: string;
	};
	/** Optional annotations for the resource */
	annotations?: ResourceAnnotations;
}

/**
 * Resource link content in a prompt
 *
 * References a file by URI without embedding its contents.
 * The agent is expected to access the file itself.
 * No prompt capability is required (unlike image/audio/resource).
 */
export interface ResourceLinkPromptContent {
	type: "resource_link";
	/** Resource URI (e.g., "file:///path/to/document.pdf") */
	uri: string;
	/** Human-readable file name */
	name: string;
	/** MIME type of the resource */
	mimeType?: string;
	/** File size in bytes */
	size?: number;
}

/**
 * Union type for all prompt content types
 */
export type PromptContent =
	| TextPromptContent
	| ImagePromptContent
	| ResourcePromptContent
	| ResourceLinkPromptContent;
