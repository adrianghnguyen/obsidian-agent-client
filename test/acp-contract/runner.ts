import * as acp from "@agentclientprotocol/sdk";
import * as React from "react";
import { render, type RenderResult } from "@testing-library/react";
import { TFile } from "obsidian";
import { AcpHandler } from "../../src/acp/acp-handler";
import { PermissionManager } from "../../src/acp/permission-handler";
import { ElicitationManager } from "../../src/acp/elicitation-handler";
import { TerminalManager } from "../../src/acp/terminal-handler";
import { AcpTypeConverter } from "../../src/acp/type-converter";
import {
	cursorAcceptedOutcome,
	cursorAskQuestionOutcome,
	cursorAskQuestionToFields,
	cursorCompletedOutcome,
	cursorCreatePlanToToolCall,
	cursorTaskToToolCall,
	parseCursorAskQuestionParams,
	parseCursorCreatePlanParams,
	parseCursorTaskParams,
} from "../../src/acp/cursor-extensions";
import { applySingleUpdate } from "../../src/services/message-state";
import { segmentAssistantTurns } from "../../src/services/trace-turn";
import { SessionStorage } from "../../src/services/session-storage";
import { ChatExporter } from "../../src/services/chat-exporter";
import { TurnTraceRenderer } from "../../src/ui/TurnTraceRenderer";
import { MessageBubble } from "../../src/ui/MessageBubble";
import type AgentClientPlugin from "../../src/plugin";
import type {
	ChatMessage,
	ElicitationResponse,
	PermissionOption,
} from "../../src/types/chat";
import type { SessionUpdate } from "../../src/types/session";
import type {
	AgentClientPluginSettings,
	ToolCallFailureAnalysis,
	TraceVerbosity,
} from "../../src/types/settings";
import type { Logger } from "../../src/utils/logger";

const silentLogger: Logger = {
	log: () => {},
	warn: () => {},
	error: () => {},
} as unknown as Logger;

export interface InProcessHarnessOptions {
	autoAllowPermissions?: boolean;
	workingDirectory?: string;
	onNewSession?: (
		params: acp.NewSessionRequest,
	) => Partial<acp.NewSessionResponse>;
	onLoadSession?: (
		params: acp.LoadSessionRequest,
		agentConn: acp.AgentConnection,
	) => Promise<void> | void;
	onPrompt?: (
		params: acp.PromptRequest,
		agentConn: acp.AgentConnection,
	) => Promise<acp.PromptResponse> | acp.PromptResponse;
	onSetConfigOption?: (
		params: acp.SetSessionConfigOptionRequest,
	) => acp.SetSessionConfigOptionResponse;
	onSetMode?: (
		params: acp.SetSessionModeRequest,
	) => acp.SetSessionModeResponse;
}

export interface InProcessAcpHarness {
	clientConn: acp.ClientConnection;
	agentConn: acp.AgentConnection;
	handler: AcpHandler;
	permissionManager: PermissionManager;
	elicitationManager: ElicitationManager;
	terminalManager: TerminalManager;
	initialize(): Promise<acp.InitializeResponse>;
	newSession(cwd?: string): Promise<acp.NewSessionResponse>;
	loadSession(sessionId: string, cwd?: string): Promise<acp.LoadSessionResponse>;
	sendPrompt(text: string): Promise<acp.PromptResponse>;
	cancel(): Promise<void>;
	setCurrentSessionId(sessionId: string | null): void;
	getCurrentSessionId(): string | null;
	getMessages(): ChatMessage[];
	setMessages(messages: ChatMessage[]): void;
	getSessionUpdates(): SessionUpdate[];
	clearSessionUpdates(): void;
	respondPermission(requestId: string, optionId: string): void;
	respondElicitation(requestId: string, response: ElicitationResponse): void;
	emitCursorTask(rawParams: unknown): void;
	emitCursorCreatePlan(rawParams: unknown): void;
	requestCursorAskQuestion(
		rawParams: unknown,
	): Promise<Record<string, unknown>>;
	emitAgentSessionUpdate(params: acp.SessionNotification): Promise<void>;
	requestAgentPermission(
		params: acp.RequestPermissionRequest,
	): Promise<acp.RequestPermissionResponse>;
	requestAgentElicitation(
		params: acp.CreateElicitationRequest,
	): Promise<acp.CreateElicitationResponse>;
	close(): Promise<void>;
}

export function createInProcessAcpHarness(
	options: InProcessHarnessOptions = {},
): InProcessAcpHarness {
	let currentSessionId: string | null = null;
	let messages: ChatMessage[] = [];
	const toolCallIndex = new Map<string, number>();
	const sessionUpdates: SessionUpdate[] = [];
	const workingDirectory = options.workingDirectory ?? "/vault";

	const dispatchUpdate = (update: SessionUpdate) => {
		sessionUpdates.push(update);
		messages = applySingleUpdate(messages, update, toolCallIndex);
	};

	const terminalManager = new TerminalManager(silentLogger);
	const permissionManager = new PermissionManager(
		{
			onSessionUpdate: (update) => {
				handler.emitSessionUpdate(update);
			},
		},
		options.autoAllowPermissions ?? false,
	);
	const elicitationManager = new ElicitationManager(
		{
			onSessionUpdate: (update) => {
				handler.emitSessionUpdate(update);
			},
		},
		() => currentSessionId,
	);

	const handler = new AcpHandler(
		permissionManager,
		elicitationManager,
		terminalManager,
		() => workingDirectory,
		() => currentSessionId,
		silentLogger,
	);

	handler.onSessionUpdate(dispatchUpdate);

	const clientToAgent = new TransformStream<Uint8Array, Uint8Array>();
	const agentToClient = new TransformStream<Uint8Array, Uint8Array>();

	const clientStream = acp.ndJsonStream(
		clientToAgent.writable,
		agentToClient.readable,
	);
	const agentStream = acp.ndJsonStream(
		agentToClient.writable,
		clientToAgent.readable,
	);

	let agentConnRef: acp.AgentConnection | null = null;

	const clientApp = acp
		.client({ name: "obsidian-agent-client" })
		.onNotification("session/update", (ctx) =>
			handler.sessionUpdate(ctx.params),
		)
		.onRequest("session/request_permission", (ctx) =>
			handler.requestPermission(ctx.params),
		)
		.onRequest("elicitation/create", (ctx) =>
			handler.createElicitation(ctx.params),
		)
		.onRequest("fs/read_text_file", (ctx) =>
			handler.readTextFile(ctx.params),
		)
		.onRequest("fs/write_text_file", (ctx) =>
			handler.writeTextFile(ctx.params),
		)
		.onRequest("terminal/create", (ctx) =>
			handler.createTerminal(ctx.params),
		)
		.onRequest("terminal/output", (ctx) =>
			handler.terminalOutput(ctx.params),
		)
		.onRequest("terminal/wait_for_exit", (ctx) =>
			handler.waitForTerminalExit(ctx.params),
		)
		.onRequest("terminal/kill", (ctx) => handler.killTerminal(ctx.params))
		.onRequest("terminal/release", (ctx) =>
			handler.releaseTerminal(ctx.params),
		);

	const agentApp = acp
		.agent({ name: "contract-test-agent" })
		.onRequest("initialize", (ctx) => ({
			protocolVersion: ctx.params.protocolVersion,
			agentInfo: {
				name: "contract-test-agent",
				title: "Contract Test Agent",
				version: "1.0.0",
			},
			agentCapabilities: {
				loadSession: true,
				promptCapabilities: {
					image: true,
					embeddedContext: true,
				},
			},
		}))
		.onRequest("authenticate", () => ({}))
		.onRequest("session/new", (ctx) => {
			const sid = `sess-${crypto.randomUUID().slice(0, 8)}`;
			currentSessionId = sid;
			const custom = options.onNewSession?.(ctx.params) ?? {};
			return {
				sessionId: sid,
				...custom,
			};
		})
		.onRequest("session/load", async (ctx) => {
			currentSessionId = ctx.params.sessionId;
			if (options.onLoadSession && agentConnRef) {
				await options.onLoadSession(ctx.params, agentConnRef);
			}
			return {};
		})
		.onRequest("session/prompt", async (ctx) => {
			if (options.onPrompt && agentConnRef) {
				return await options.onPrompt(ctx.params, agentConnRef);
			}
			return { stopReason: "end_turn" };
		})
		.onNotification("session/cancel", () => {
			permissionManager.cancelAll();
			elicitationManager.cancelAll();
		})
		.onRequest("session/set_config_option", (ctx) => {
			if (options.onSetConfigOption) {
				return options.onSetConfigOption(ctx.params);
			}
			return { configOptions: [] };
		})
		.onRequest("session/set_mode", (ctx) => {
			if (options.onSetMode) {
				return options.onSetMode(ctx.params);
			}
			return {};
		});

	const clientConn = clientApp.connect(clientStream);
	const agentConn = agentApp.connect(agentStream);
	agentConnRef = agentConn;

	return {
		clientConn,
		agentConn,
		handler,
		permissionManager,
		elicitationManager,
		terminalManager,
		async initialize() {
			return await clientConn.agent.request("initialize", {
				protocolVersion: acp.PROTOCOL_VERSION,
				clientInfo: {
					name: "obsidian-agent-client",
					version: "0.37.2",
				},
				clientCapabilities: {
					fs: { readTextFile: false, writeTextFile: false },
					terminal: true,
				},
			});
		},
		async newSession(cwd = workingDirectory) {
			const res = await clientConn.agent.request("session/new", {
				cwd,
				mcpServers: [],
			});
			currentSessionId = res.sessionId;
			return res;
		},
		async loadSession(sessionId: string, cwd = workingDirectory) {
			currentSessionId = sessionId;
			return await clientConn.agent.request("session/load", {
				sessionId,
				cwd,
				mcpServers: [],
			});
		},
		async sendPrompt(text: string) {
			if (!currentSessionId) {
				throw new Error("No active sessionId");
			}
			handler.resetUpdateCount();
			return await clientConn.agent.request("session/prompt", {
				sessionId: currentSessionId,
				prompt: [{ type: "text", text }],
			});
		},
		async cancel() {
			if (!currentSessionId) return;
			await clientConn.agent.notify("session/cancel", {
				sessionId: currentSessionId,
			});
			permissionManager.cancelAll();
			elicitationManager.cancelAll();
		},
		setCurrentSessionId(sessionId: string | null) {
			currentSessionId = sessionId;
		},
		getCurrentSessionId() {
			return currentSessionId;
		},
		getMessages() {
			return messages;
		},
		setMessages(next: ChatMessage[]) {
			messages = next;
			toolCallIndex.clear();
		},
		getSessionUpdates() {
			return sessionUpdates;
		},
		clearSessionUpdates() {
			sessionUpdates.length = 0;
		},
		respondPermission(requestId: string, optionId: string) {
			permissionManager.respond(requestId, optionId);
		},
		respondElicitation(requestId: string, response: ElicitationResponse) {
			elicitationManager.respond(requestId, response);
		},
		emitCursorTask(rawParams: unknown) {
			if (!currentSessionId) return;
			const parsed = parseCursorTaskParams(rawParams);
			const call = cursorTaskToToolCall(parsed, currentSessionId);
			handler.emitSessionUpdate({
				...call,
				sessionId: currentSessionId,
			});
		},
		emitCursorCreatePlan(rawParams: unknown) {
			if (!currentSessionId) return;
			const parsed = parseCursorCreatePlanParams(rawParams);
			const call = cursorCreatePlanToToolCall(parsed, currentSessionId);
			handler.emitSessionUpdate({
				...call,
				sessionId: currentSessionId,
			});
		},
		async requestCursorAskQuestion(rawParams: unknown) {
			const sid = currentSessionId ?? "";
			const parsed = parseCursorAskQuestionParams(rawParams);
			const converted = cursorAskQuestionToFields(parsed);
			if (!converted) {
				throw new Error("Unsupported cursor/ask_question payload");
			}
			const response = await elicitationManager.requestCustom({
				sessionId: sid,
				toolCallId: parsed.toolCallId,
				message: converted.message,
				fields: converted.fields,
			});
			return cursorAskQuestionOutcome(
				parsed,
				converted.fields,
				response,
			);
		},
		async emitAgentSessionUpdate(params: acp.SessionNotification) {
			await agentConn.client.notify("session/update", params);
		},
		async requestAgentPermission(params: acp.RequestPermissionRequest) {
			return await agentConn.client.request(
				"session/request_permission",
				params,
			);
		},
		async requestAgentElicitation(params: acp.CreateElicitationRequest) {
			return await agentConn.client.request(
				"elicitation/create",
				params,
			);
		},
		async close() {
			permissionManager.cancelAll();
			elicitationManager.cancelAll();
			terminalManager.killAllTerminals();
			clientConn.closed.catch(() => {});
			agentConn.closed.catch(() => {});
			await Promise.allSettled([
				clientToAgent.writable.close().catch(() => {}),
				agentToClient.writable.close().catch(() => {}),
			]);
		},
	};
}

export interface InMemoryVaultPluginBundle {
	plugin: AgentClientPlugin;
	files: Map<string, string>;
	openLinkTextMock: ReturnType<typeof Object.assign>;
}

export function createMockPlugin(options?: {
	vaultBasePath?: string;
	traceVerbosity?: TraceVerbosity;
	toolCallFailureAnalysis?: ToolCallFailureAnalysis;
	initialSettings?: Partial<AgentClientPluginSettings>;
}): {
	plugin: AgentClientPlugin;
	files: Map<string, string>;
	savedSettings: AgentClientPluginSettings;
} {
	const files = new Map<string, string>();
	const folders = new Set<string>();
	const basePath = options?.vaultBasePath ?? "/vault";

	const savedSettings: AgentClientPluginSettings = {
		gemini: {
			id: "gemini",
			displayName: "Gemini",
			command: "gemini",
			args: [],
			env: {},
		},
		claude: {
			id: "claude",
			displayName: "Claude",
			command: "claude",
			args: [],
			env: {},
		},
		codex: {
			id: "codex",
			displayName: "Codex",
			command: "codex",
			args: [],
			env: {},
		},
		customAgents: [],
		defaultAgentId: "claude",
		autoAllowPermissions: false,
		autoMentionActiveNote: false,
		debugMode: false,
		nodePath: "",
		exportSettings: {
			defaultFolder: "Agent Client",
			filenameTemplate: "agent_client_{date}_{time}",
			autoExportOnNewChat: false,
			autoExportOnCloseChat: false,
			openFileAfterExport: false,
			includeImages: true,
			imageLocation: "obsidian",
			imageCustomFolder: "Agent Client/attachments",
			frontmatterTag: "agent-client",
		},
		windowsWslMode: false,
		windowsWslDistribution: undefined,
		displaySettings: {
			autoCollapseDiffs: false,
			diffCollapseThreshold: 10,
			maxNoteLength: 50000,
			maxSelectionLength: 10000,
			showEmojis: false,
			fontSize: null,
			chatPlacement: "sidebar",
			floatingButtonImage: "",
			floatingButtonPosition: { x: 0, y: 0 },
			floatingWindowPosition: { x: 0, y: 0 },
			floatingWindowSize: { width: 420, height: 600 },
			traceVerbosity: options?.traceVerbosity ?? "compact",
			toolCallFailureAnalysis:
				options?.toolCallFailureAnalysis ?? "lenient",
			showLinkedNotesOnAssistantMessages: false,
		},
		savedSessions: [],
		lastUsedModels: {},
		lastUsedModes: {},
		lastUsedConfigOptions: {},
		...options?.initialSettings,
	};

	const plugin = {
		settings: savedSettings,
		settingsService: {
			getSnapshot: () => savedSettings,
			subscribe: () => () => {},
			updateSettings: async (
				updates: Partial<AgentClientPluginSettings>,
			) => {
				Object.assign(savedSettings, updates);
			},
		},
		app: {
			vault: {
				configDir: [".", "obsidian"].join(""),
				adapter: {
					basePath,
					exists: async (p: string) =>
						files.has(p) || folders.has(p),
					read: async (p: string) => {
						const content = files.get(p);
						if (content === undefined) {
							throw new Error(`File not found: ${p}`);
						}
						return content;
					},
					write: async (p: string, data: string) => {
						files.set(p, data);
					},
					mkdir: async (p: string) => {
						folders.add(p);
					},
					remove: async (p: string) => {
						files.delete(p);
					},
				},
				getAbstractFileByPath: (p: string) => {
					if (files.has(p)) {
						const name = p.split("/").pop() ?? p;
						const base = name.replace(/\.md$/i, "");
						return new TFile(p, base);
					}
					if (folders.has(p)) {
						return { path: p };
					}
					return null;
				},
				createFolder: async (p: string) => {
					folders.add(p);
				},
				create: async (p: string, content: string) => {
					files.set(p, content);
					const name = p.split("/").pop() ?? p;
					return new TFile(p, name.replace(/\.md$/i, ""));
				},
				modify: async (file: TFile, content: string) => {
					files.set(file.path, content);
				},
			},
			workspace: {
				openLinkText: async () => {},
				getLeaf: () => ({
					openFile: async () => {},
				}),
			},
		},
	} as unknown as AgentClientPlugin;

	return { plugin, files, savedSettings };
}

export function renderTurnAtVerbosity(params: {
	messages: ChatMessage[];
	plugin: AgentClientPlugin;
	verbosity: TraceVerbosity;
	toolCallFailureAnalysis?: ToolCallFailureAnalysis;
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	) => Promise<void>;
	onRespondElicitation?: (
		requestId: string,
		response: ElicitationResponse,
	) => Promise<void>;
	onQuickReply?: (text: string) => void;
	isSending?: boolean;
}): RenderResult {
	const {
		messages,
		plugin,
		verbosity,
		toolCallFailureAnalysis = "lenient",
		onApprovePermission,
		onRespondElicitation,
		onQuickReply,
		isSending,
	} = params;

	const extraQuickReplyProps: Record<string, unknown> = {};
	if (onQuickReply) {
		extraQuickReplyProps.onQuickReply = onQuickReply;
	}
	if (isSending !== undefined) {
		extraQuickReplyProps.isSending = isSending;
	}

	if (verbosity === "full") {
		return render(
			React.createElement(
				"div",
				{ className: "acp-contract-full-root" },
				...messages.map((message) =>
					React.createElement(MessageBubble, {
						key: message.id,
						message,
						plugin,
						traceVerbosity: "full",
						toolCallFailureAnalysis,
						showLinkedNotesOnAssistantMessages: false,
						onApprovePermission,
						onRespondElicitation,
						...extraQuickReplyProps,
					}),
				),
			),
		);
	}

	const segments = segmentAssistantTurns(messages);
	const elements: React.ReactElement[] = [];

	for (const segment of segments) {
		if (segment.userMessageIndex !== null) {
			const userMsg = messages[segment.userMessageIndex];
			elements.push(
				React.createElement(MessageBubble, {
					key: `user-${userMsg.id}`,
					message: userMsg,
					plugin,
					traceVerbosity: verbosity,
					toolCallFailureAnalysis,
					showLinkedNotesOnAssistantMessages: false,
				}),
			);
		}
		if (segment.assistantMessageIndices.length > 0) {
			elements.push(
				React.createElement(TurnTraceRenderer, {
					key: segment.turnId,
					segment,
					messages,
					plugin,
					traceVerbosity: verbosity,
					toolCallFailureAnalysis,
					showLinkedNotesOnAssistantMessages: false,
					onApprovePermission,
					onRespondElicitation,
					...extraQuickReplyProps,
				}),
			);
		}
	}

	return render(
		React.createElement(
			"div",
			{ className: `acp-contract-turn-root acp-verbosity-${verbosity}` },
			...elements,
		),
	);
}

export async function roundTripSessionStorage(
	plugin: AgentClientPlugin,
	sessionId: string,
	agentId: string,
	messages: ChatMessage[],
	meta?: { title?: string; cwd?: string },
): Promise<ChatMessage[]> {
	const storage = new SessionStorage(
		plugin,
		plugin.settingsService,
	);
	await storage.saveSession({
		sessionId,
		agentId,
		title: meta?.title ?? "Contract Test Session",
		cwd: meta?.cwd ?? "/vault",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
	await storage.saveSessionMessages(sessionId, agentId, messages, {
		title: meta?.title ?? "Contract Test Session",
		cwd: meta?.cwd ?? "/vault",
	});
	const loaded = await storage.loadSessionMessages(sessionId);
	return loaded ?? [];
}

export async function exportChatMarkdown(
	plugin: AgentClientPlugin,
	files: Map<string, string>,
	messages: ChatMessage[],
	agentLabel: string,
	agentId: string,
	sessionId: string,
): Promise<{ path: string; markdown: string }> {
	const exporter = new ChatExporter(plugin);
	const exportPath = await exporter.exportToMarkdown(
		messages,
		agentLabel,
		agentId,
		sessionId,
		new Date(),
		false,
	);
	const markdown = files.get(exportPath) ?? "";
	return { path: exportPath, markdown };
}

export function normalizePermissionOptions(
	options: acp.PermissionOption[],
): PermissionOption[] {
	return options.map((opt) => ({
		optionId: opt.optionId,
		name: opt.name,
		kind: opt.kind,
	}));
}

export function waitForMicrotasks(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

export { AcpTypeConverter, cursorCompletedOutcome, cursorAcceptedOutcome };
