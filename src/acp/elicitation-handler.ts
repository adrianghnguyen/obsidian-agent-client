import type * as acp from "@agentclientprotocol/sdk";
import type {
	ElicitationField,
	ElicitationResponse,
} from "../types/chat";
import type { SessionUpdate } from "../types/session";
import { AcpTypeConverter } from "./type-converter";
import { getLogger, Logger } from "../utils/logger";

interface ElicitationManagerCallbacks {
	onSessionUpdate: (update: SessionUpdate) => void;
}

interface PendingElicitation {
	resolve: (response: ElicitationResponse) => void;
	sessionId: string;
}

/**
 * Manages interactive question / form elicitation requests from ACP agents.
 *
 * Mirrors PermissionManager's FIFO queue over the single `onSessionUpdate`
 * channel, with one critical difference: elicitations are NEVER auto-approved
 * under `autoAllowPermissions` because auto-approving without an answer payload
 * hangs agents such as `agy acp` `ask_question`.
 */
export class ElicitationManager {
	private logger: Logger;
	private pendingRequests = new Map<string, PendingElicitation>();
	private requestQueue: Array<{ requestId: string; sessionId: string }> = [];

	constructor(
		private callbacks: ElicitationManagerCallbacks,
		private getCurrentSessionId: () => string | null,
	) {
		this.logger = getLogger();
	}

	/**
	 * Handle a standard ACP `elicitation/create` request.
	 */
	async request(
		params: acp.CreateElicitationRequest,
	): Promise<acp.CreateElicitationResponse> {
		this.logger.log("[ElicitationManager] Request received:", params);

		if (params.mode !== "form") {
			this.logger.log(
				"[ElicitationManager] Declining unsupported elicitation mode:",
				params.mode,
			);
			return { action: "decline" };
		}

		const sessionId =
			"sessionId" in params && typeof params.sessionId === "string"
				? params.sessionId
				: (this.getCurrentSessionId() ?? "");
		const toolCallId =
			"toolCallId" in params && typeof params.toolCallId === "string"
				? params.toolCallId
				: undefined;
		const fields = AcpTypeConverter.toElicitationFields(
			params.requestedSchema,
		);

		if (fields.length === 0) {
			this.logger.log(
				"[ElicitationManager] Declining form elicitation with no supported fields",
			);
			return { action: "decline" };
		}

		const response = await this.enqueue({
			sessionId,
			toolCallId,
			message: params.message,
			fields,
		});

		if (response.action === "accept") {
			return {
				action: "accept",
				content: response.content,
			};
		}
		return { action: response.action };
	}

	/**
	 * Handle a normalized vendor question request (e.g. `cursor/ask_question`)
	 * through the exact same FIFO queue, UI, cancel, and composer-blocking path.
	 */
	requestCustom(params: {
		sessionId: string;
		toolCallId?: string;
		message: string;
		fields: ElicitationField[];
	}): Promise<ElicitationResponse> {
		return this.enqueue(params);
	}

	private enqueue(params: {
		sessionId: string;
		toolCallId?: string;
		message: string;
		fields: ElicitationField[];
	}): Promise<ElicitationResponse> {
		const requestId = crypto.randomUUID();
		const isFirst = this.requestQueue.length === 0;

		this.requestQueue.push({ requestId, sessionId: params.sessionId });

		this.callbacks.onSessionUpdate({
			type: "elicitation_request",
			sessionId: params.sessionId,
			requestId,
			toolCallId: params.toolCallId,
			message: params.message,
			fields: params.fields,
			isActive: isFirst,
		});

		return new Promise<ElicitationResponse>((resolve) => {
			this.pendingRequests.set(requestId, {
				resolve,
				sessionId: params.sessionId,
			});
		});
	}

	/**
	 * Resolve a pending elicitation with the user's answer, decline, or cancel.
	 */
	respond(requestId: string, response: ElicitationResponse): void {
		const pending = this.pendingRequests.get(requestId);
		if (!pending) {
			return;
		}

		this.callbacks.onSessionUpdate({
			type: "elicitation_update",
			sessionId: pending.sessionId,
			requestId,
			isActive: false,
			response,
		});

		pending.resolve(response);
		this.pendingRequests.delete(requestId);
		this.requestQueue = this.requestQueue.filter(
			(entry) => entry.requestId !== requestId,
		);
		this.activateNext();
	}

	/**
	 * Cancel all pending elicitations (called on cancel() and disconnect()).
	 */
	cancelAll(): void {
		this.logger.log(
			`[ElicitationManager] Cancelling ${this.pendingRequests.size} pending elicitation requests`,
		);
		this.pendingRequests.forEach(({ resolve, sessionId }, requestId) => {
			this.callbacks.onSessionUpdate({
				type: "elicitation_update",
				sessionId,
				requestId,
				isActive: false,
				response: { action: "cancel" },
			});
			resolve({ action: "cancel" });
		});
		this.pendingRequests.clear();
		this.requestQueue = [];
	}

	private activateNext(): void {
		if (this.requestQueue.length === 0) {
			return;
		}
		const next = this.requestQueue[0];
		if (!this.pendingRequests.has(next.requestId)) {
			return;
		}
		this.callbacks.onSessionUpdate({
			type: "elicitation_update",
			sessionId: next.sessionId,
			requestId: next.requestId,
			isActive: true,
		});
	}
}
