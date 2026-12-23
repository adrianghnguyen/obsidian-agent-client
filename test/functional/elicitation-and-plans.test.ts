/**
 * Functional: end-to-end ACP protocol smoke tests for native plans
 * (`plan`, `plan_update`, `plan_removed`) and interactive questions
 * (`elicitation/create` mode:"form" + `cursor/ask_question`).
 *
 * Uses the real @agentclientprotocol/sdk `client()` / `agent()` / `ndJsonStream`
 * transport in-process — no external CLI required.
 */
import { describe, expect, it } from "vitest";
import * as acp from "@agentclientprotocol/sdk";
import { AcpHandler } from "../../src/acp/acp-handler";
import { PermissionManager } from "../../src/acp/permission-handler";
import { ElicitationManager } from "../../src/acp/elicitation-handler";
import { TerminalManager } from "../../src/acp/terminal-handler";
import type AgentClientPlugin from "../../src/plugin";
import { canFlushComposerSend } from "../../src/services/composer-send-queue";
import {
	applySingleUpdate,
	findActiveElicitation,
} from "../../src/services/message-state";
import type { ChatMessage } from "../../src/types/chat";
import type { SessionUpdate } from "../../src/types/session";
import { getLogger } from "../../src/utils/logger";

function createInProcessPair() {
	const c2a = new TransformStream<Uint8Array, Uint8Array>();
	const a2c = new TransformStream<Uint8Array, Uint8Array>();
	return {
		clientStream: acp.ndJsonStream(c2a.writable, a2c.readable),
		agentStream: acp.ndJsonStream(a2c.writable, c2a.readable),
	};
}

function wireStack(sessionId: string, autoAllowPermissions = true) {
	let messages: ChatMessage[] = [];
	const index = new Map<string, number>();
	const bridge: { emit: (update: SessionUpdate) => void } = {
		emit: () => {},
	};
	const permissions = new PermissionManager(
		{ onSessionUpdate: (u) => bridge.emit(u) },
		autoAllowPermissions,
	);
	const elicitations = new ElicitationManager(
		{ onSessionUpdate: (u) => bridge.emit(u) },
		() => sessionId,
	);
	const handler = new AcpHandler(
		permissions,
		elicitations,
		new TerminalManager({} as AgentClientPlugin),
		() => "/vault",
		() => sessionId,
		getLogger(),
	);
	bridge.emit = (u) => handler.emitSessionUpdate(u);
	handler.onSessionUpdate((u) => {
		messages = applySingleUpdate(messages, u, index);
	});
	return {
		handler,
		elicitations,
		permissions,
		read: () => messages,
	};
}

function composerReady(messages: ChatMessage[]): boolean {
	return canFlushComposerSend({
		isSessionReady: true,
		isSending: false,
		isRestoringSession: false,
		sessionState: "ready",
		hasActivePermission: false,
		hasActiveElicitation: findActiveElicitation(messages) !== null,
	});
}

describe("ACP elicitation/create and plan_update over SDK stream", () => {
	it("round-trips form elicitation, never auto-approves, queues FIFO, and gates composer", async () => {
		const sessionId = "sess-smoke";
		const { handler, elicitations, read } = wireStack(sessionId, true);
		const { clientStream, agentStream } = createInProcessPair();

		let capturedCaps: acp.ClientCapabilities | undefined;

		const agentApp = acp
			.agent()
			.onRequest("initialize", (ctx) => {
				capturedCaps = ctx.params.clientCapabilities;
				return {
					protocolVersion: acp.PROTOCOL_VERSION,
					agentCapabilities: {},
				};
			});

		const clientApp = acp
			.client({ name: "test-client" })
			.onNotification("session/update", (ctx) =>
				handler.sessionUpdate(ctx.params),
			)
			.onRequest("elicitation/create", (ctx) =>
				handler.createElicitation(ctx.params),
			);

		const agentConn = agentApp.connect(agentStream);
		const clientConn = clientApp.connect(clientStream);

		await clientConn.agent.request("initialize", {
			protocolVersion: acp.PROTOCOL_VERSION,
			clientCapabilities: {
				terminal: true,
				plan: {},
				elicitation: { form: {} },
			},
		});

		expect(capturedCaps?.plan).toEqual({});
		expect(capturedCaps?.elicitation?.form).toEqual({});

		// Emit plan_update (items -> markdown) and then remove
		await agentConn.client.notify("session/update", {
			sessionId,
			update: {
				sessionUpdate: "plan_update",
				plan: {
					type: "items",
					id: "plan-1",
					entries: [
						{ content: "Analyze", status: "completed", priority: "high" },
						{ content: "Implement", status: "in_progress", priority: "high" },
					],
				},
			},
		});

		// Fire two elicitations concurrently — must queue FIFO, never auto-approve
		const elicitation1Promise = agentConn.client.request("elicitation/create", {
			mode: "form",
			sessionId,
			message: "The agent has a question.",
			requestedSchema: {
				type: "object",
				properties: {
					q1: {
						type: "string",
						title: "Preferred mode?",
						oneOf: [
							{ const: "plan", title: "Plan" },
							{ const: "build", title: "Build" },
						],
					},
					q1_other: { type: "string", title: "Other" },
				},
				required: ["q1"],
			},
		});

		const elicitation2Promise = agentConn.client.request("elicitation/create", {
			mode: "form",
			sessionId,
			message: "The agent has a question.",
			requestedSchema: {
				type: "object",
				properties: {
					question_0: {
						type: "string",
						title: "Target env?",
						enum: ["sandbox", "prod"],
					},
				},
				required: ["question_0"],
			},
		});

		// Allow microtasks to settle so both requests reach the client handler
		await new Promise((r) => setTimeout(r, 20));

		const active1 = findActiveElicitation(read());
		expect(active1).not.toBeNull();
		expect(active1?.fields[0].title).toBe("Preferred mode?");
		expect(composerReady(read())).toBe(false);

		// Respond to #1 using "Other" write-in
		elicitations.respond(active1!.requestId, {
			action: "accept",
			content: { q1_other: "Review only" },
		});
		const res1 = await elicitation1Promise;
		expect(res1).toEqual({
			action: "accept",
			content: { q1_other: "Review only" },
		});

		// #2 becomes active automatically; composer remains blocked
		const active2 = findActiveElicitation(read());
		expect(active2).not.toBeNull();
		expect(active2?.fields[0].title).toBe("Target env?");
		expect(composerReady(read())).toBe(false);

		// Cancel all resolves #2 with action: "cancel" and unblocks composer
		elicitations.cancelAll();
		const res2 = await elicitation2Promise;
		expect(res2).toEqual({ action: "cancel" });
		expect(findActiveElicitation(read())).toBeNull();
		expect(composerReady(read())).toBe(true);

		// Plan block updated and removed over the wire
		expect(
			read().some((m) =>
				m.content.some((c) => c.type === "plan" && c.planId === "plan-1"),
			),
		).toBe(true);

		await agentConn.client.notify("session/update", {
			sessionId,
			update: { sessionUpdate: "plan_removed", id: "plan-1" },
		});
		await new Promise((r) => setTimeout(r, 20));
		expect(
			read().some((m) =>
				m.content.some((c) => c.type === "plan" && c.planId === "plan-1"),
			),
		).toBe(false);
	});

	it("declines unsupported url-mode elicitation cleanly", async () => {
		const { handler } = wireStack("sess-url");
		const res = await handler.createElicitation({
			mode: "url",
			sessionId: "sess-url",
			elicitationId: "el-1",
			url: "https://example.com/auth",
			message: "Sign in",
		});
		expect(res).toEqual({ action: "decline" });
	});
});
