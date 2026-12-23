import type * as acp from "@agentclientprotocol/sdk";
import type {
	ElicitationField,
	ElicitationOption,
	ToolCallContent,
	PromptContent,
} from "../types/chat";
import type {
	InitializeResult,
	PlanUpdateEvent,
	SessionConfigOption,
	SessionConfigSelectGroup,
	SessionConfigSelectOption,
	SessionResult,
	SlashCommand,
} from "../types/session";

/**
 * Common shape of ACP session responses.
 *
 * NewSessionResponse and ForkSessionResponse include sessionId.
 * LoadSessionResponse and ResumeSessionResponse do not (the sessionId
 * is the same as the request parameter). This interface captures the
 * shared fields for type-safe conversion; sessionId is optional here
 * and supplied explicitly when missing from the response.
 */
interface AcpSessionResponse {
	sessionId?: string;
	modes?: acp.SessionModeState | null;
	configOptions?: acp.SessionConfigOption[] | null;
}

/**
 * Type converter between ACP Protocol types and Domain types.
 *
 * This adapter ensures the domain layer remains independent of the ACP library.
 * When the ACP protocol changes, only this converter needs to be updated.
 */
export class AcpTypeConverter {
	/**
	 * Convert ACP ToolCallContent to domain ToolCallContent.
	 *
	 * Supports: "diff", "terminal", "content" (text and image blocks).
	 * Other content-block types (audio, resource) are skipped.
	 *
	 * @param acpContent - Tool call content from ACP protocol
	 * @returns Domain model tool call content, or undefined if input is null/empty
	 */
	/**
	 * Convert ACP AvailableCommand[] to domain SlashCommand[].
	 */
	static toSlashCommands(
		acpCommands: acp.AvailableCommand[] | undefined | null,
	): SlashCommand[] {
		return (acpCommands || []).map((cmd) => ({
			name: cmd.name,
			description: cmd.description,
			hint: cmd.input?.hint ?? null,
			source: "acp" as const,
		}));
	}

	static toToolCallContent(
		acpContent: acp.ToolCallContent[] | undefined | null,
	): ToolCallContent[] | undefined {
		if (!acpContent) return undefined;

		const converted: ToolCallContent[] = [];

		for (const item of acpContent) {
			if (item.type === "diff") {
				converted.push({
					type: "diff",
					path: item.path,
					newText: item.newText,
					oldText: item.oldText,
				});
			} else if (item.type === "terminal") {
				converted.push({
					type: "terminal",
					terminalId: item.terminalId,
				});
			} else if (item.type === "content") {
				const block = item.content;
				if (block.type === "text" && block.text) {
					converted.push({
						type: "content",
						text: block.text,
					});
				} else if (
					block.type === "image" &&
					block.data &&
					block.mimeType
				) {
					converted.push({
						type: "image",
						data: block.data,
						mimeType: block.mimeType,
						uri: block.uri ?? undefined,
					});
				}
			}
		}

		return converted.length > 0 ? converted : undefined;
	}

	/**
	 * Convert domain PromptContent to ACP ContentBlock.
	 *
	 * This converts our domain-layer prompt content to the ACP protocol format
	 * for sending to the agent.
	 *
	 * @param content - Domain prompt content (text, image, resource, or resource_link)
	 * @returns ACP ContentBlock for use with the prompt API
	 */
	/**
	 * Convert ACP SessionConfigOption[] to domain SessionConfigOption[].
	 *
	 * @param acpOptions - Config options from ACP protocol
	 * @returns Domain model config options
	 */
	static toSessionConfigOptions(
		acpOptions: acp.SessionConfigOption[],
	): SessionConfigOption[] {
		return acpOptions.map((opt): SessionConfigOption => {
			const base = {
				id: opt.id,
				name: opt.name,
				description: opt.description ?? undefined,
				category: opt.category ?? undefined,
			};
			// boolean options (ACP 0.28+) are carried as data; the UI renders
			// and sets only select options for now.
			if (opt.type === "boolean") {
				return {
					...base,
					type: "boolean",
					currentValue: opt.currentValue,
				};
			}
			return {
				...base,
				type: "select",
				currentValue: opt.currentValue,
				options: this.toSessionConfigSelectOptions(opt.options),
			};
		});
	}

	private static toSessionConfigSelectOptions(
		acpOptions: acp.SessionConfigSelectOptions,
	): SessionConfigSelectOption[] | SessionConfigSelectGroup[] {
		if (acpOptions.length === 0) return [];

		// Determine if grouped or flat by checking first element
		const first = acpOptions[0];
		if ("group" in first) {
			return (acpOptions as acp.SessionConfigSelectGroup[]).map((g) => ({
				group: g.group,
				name: g.name,
				options: g.options.map((o) => ({
					value: o.value,
					name: o.name,
					description: o.description ?? undefined,
				})),
			}));
		}

		return (acpOptions as acp.SessionConfigSelectOption[]).map((o) => ({
			value: o.value,
			name: o.name,
			description: o.description ?? undefined,
		}));
	}

	/**
	 * Convert ACP session response to domain SessionResult.
	 *
	 * Handles the modes/models/configOptions conversion that is common
	 * to newSession, loadSession, resumeSession, and forkSession responses.
	 *
	 * ACP uses `null` for absent optional fields, while domain uses `undefined`.
	 * This method normalizes that difference.
	 *
	 * @param sessionId - The session ID (from response or from request params)
	 * @param response - ACP session response (new/load/resume/fork)
	 * @returns Domain SessionResult
	 */
	static toSessionResult(
		sessionId: string,
		response: AcpSessionResponse,
	): SessionResult {
		let modes: SessionResult["modes"];
		if (response.modes) {
			modes = {
				availableModes: response.modes.availableModes.map((m) => ({
					id: m.id,
					name: m.name,
					description: m.description ?? undefined,
				})),
				currentModeId: response.modes.currentModeId,
			};
		}

		const configOptions = response.configOptions
			? this.toSessionConfigOptions(response.configOptions)
			: undefined;

		return {
			sessionId,
			modes,
			configOptions,
		};
	}

	static toAcpContentBlock(content: PromptContent): acp.ContentBlock {
		switch (content.type) {
			case "text":
				return { type: "text", text: content.text };
			case "image":
				return {
					type: "image",
					data: content.data,
					mimeType: content.mimeType,
				};
			case "resource":
				return {
					type: "resource",
					resource: {
						uri: content.resource.uri,
						mimeType: content.resource.mimeType,
						text: content.resource.text,
					},
					annotations: content.annotations,
				};
			case "resource_link":
				return {
					type: "resource_link",
					uri: content.uri,
					name: content.name,
					mimeType: content.mimeType,
					size: content.size,
				};
		}
	}

	/**
	 * Convert ACP `plan_update` payload to domain `PlanUpdateEvent["plan"]`.
	 */
	static toPlanUpdate(plan: acp.PlanUpdateContent): PlanUpdateEvent["plan"] {
		switch (plan.type) {
			case "items":
				return { kind: "items", entries: plan.entries };
			case "markdown":
				return { kind: "markdown", content: plan.content };
			case "file":
				return { kind: "file", uri: plan.uri };
		}
	}

	/**
	 * Convert an ACP `ElicitationSchema` into domain `ElicitationField[]`.
	 *
	 * Detects companion write-in string fields (`${key}_other` from `agy acp`,
	 * `${key}_custom` from `claude-agent-acp`) and folds them onto the parent
	 * select field so the UI renders an integrated "Other" option instead of
	 * a detached text box.
	 */
	static toElicitationFields(
		schema: acp.ElicitationSchema,
	): ElicitationField[] {
		const properties = schema.properties ?? {};
		const requiredSet = new Set(schema.required ?? []);
		const entries = Object.entries(properties);

		// Map parent select key -> companion write-in string property key
		const companionByParent = new Map<
			string,
			{ name: string; placeholder?: string }
		>();
		const consumedCompanions = new Set<string>();

		for (const [key, prop] of entries) {
			if (prop.type !== "string" || prop.enum || prop.oneOf) {
				continue;
			}
			const match = /^(.+)_(other|custom)$/.exec(key);
			if (!match) continue;
			const parentKey = match[1];
			const parent = properties[parentKey];
			if (!parent) continue;
			const parentIsSelect =
				(parent.type === "string" &&
					(Array.isArray(parent.oneOf) ||
						Array.isArray(parent.enum))) ||
				parent.type === "array";
			if (!parentIsSelect) continue;
			if (!companionByParent.has(parentKey)) {
				companionByParent.set(parentKey, {
					name: key,
					placeholder:
						prop.description?.trim() ||
						prop.title?.trim() ||
						undefined,
				});
				consumedCompanions.add(key);
			}
		}

		const fields: ElicitationField[] = [];
		for (const [name, prop] of entries) {
			if (consumedCompanions.has(name)) continue;

			const required = requiredSet.has(name);
			const title = prop.title ?? undefined;
			const description = prop.description ?? undefined;
			const companion = companionByParent.get(name);

			if (prop.type === "string") {
				if (Array.isArray(prop.oneOf) && prop.oneOf.length > 0) {
					const options: ElicitationOption[] = prop.oneOf.map(
						(opt) => ({
							value: opt.const,
							label: opt.title,
						}),
					);
					fields.push({
						kind: "single_select",
						name,
						title,
						description,
						required,
						options,
						defaultValue: prop.default ?? undefined,
						otherFieldName: companion?.name,
						otherPlaceholder: companion?.placeholder,
					});
				} else if (Array.isArray(prop.enum) && prop.enum.length > 0) {
					const options: ElicitationOption[] = prop.enum.map(
						(val) => ({
							value: val,
							label: val,
						}),
					);
					fields.push({
						kind: "single_select",
						name,
						title,
						description,
						required,
						options,
						defaultValue: prop.default ?? undefined,
						otherFieldName: companion?.name,
						otherPlaceholder: companion?.placeholder,
					});
				} else {
					fields.push({
						kind: "string",
						name,
						title,
						description,
						required,
						defaultValue: prop.default ?? undefined,
						minLength: prop.minLength ?? undefined,
						maxLength: prop.maxLength ?? undefined,
						pattern: prop.pattern ?? undefined,
						format: prop.format ?? undefined,
					});
				}
				continue;
			}

			if (prop.type === "array") {
				const items = prop.items;
				const options: ElicitationOption[] =
					"anyOf" in items
						? items.anyOf.map((opt) => ({
								value: opt.const,
								label: opt.title,
							}))
						: items.enum.map((val) => ({
								value: val,
								label: val,
							}));
				fields.push({
					kind: "multi_select",
					name,
					title,
					description,
					required,
					options,
					defaultValue: prop.default ?? undefined,
					minItems: prop.minItems ?? undefined,
					maxItems: prop.maxItems ?? undefined,
					otherFieldName: companion?.name,
					otherPlaceholder: companion?.placeholder,
				});
				continue;
			}

			if (prop.type === "number" || prop.type === "integer") {
				fields.push({
					kind: "number",
					name,
					title,
					description,
					required,
					integer: prop.type === "integer",
					defaultValue: prop.default ?? undefined,
					minimum: prop.minimum ?? undefined,
					maximum: prop.maximum ?? undefined,
				});
				continue;
			}

			if (prop.type === "boolean") {
				fields.push({
					kind: "boolean",
					name,
					title,
					description,
					required,
					defaultValue: prop.default ?? undefined,
				});
			}
		}

		return fields;
	}

	/**
	 * Convert ACP InitializeResponse to domain InitializeResult.
	 */
	static toInitializeResult(
		initResult: acp.InitializeResponse,
	): InitializeResult {
		const promptCaps = initResult.agentCapabilities?.promptCapabilities;
		const mcpCaps = initResult.agentCapabilities?.mcpCapabilities;
		const sessionCaps = initResult.agentCapabilities?.sessionCapabilities;
		const agentMeta = initResult.agentCapabilities?._meta as
			| { antigravity?: { systemPrompt?: { append?: unknown } } }
			| undefined;
		const antigravitySystemPromptAppend =
			agentMeta?.antigravity?.systemPrompt?.append === true;

		return {
			protocolVersion: initResult.protocolVersion,
			authMethods: initResult.authMethods || [],
			promptCapabilities: {
				image: promptCaps?.image ?? false,
				audio: promptCaps?.audio ?? false,
				embeddedContext: promptCaps?.embeddedContext ?? false,
			},
			agentCapabilities: {
				loadSession: initResult.agentCapabilities?.loadSession ?? false,
				sessionCapabilities: sessionCaps
					? {
							resume: sessionCaps.resume ?? undefined,
							fork: sessionCaps.fork ?? undefined,
							list: sessionCaps.list ?? undefined,
						}
					: undefined,
				mcpCapabilities: mcpCaps
					? {
							http: mcpCaps.http ?? false,
							sse: mcpCaps.sse ?? false,
						}
					: undefined,
				promptCapabilities: {
					image: promptCaps?.image ?? false,
					audio: promptCaps?.audio ?? false,
					embeddedContext: promptCaps?.embeddedContext ?? false,
				},
				...(antigravitySystemPromptAppend
					? { antigravitySystemPromptAppend: true }
					: {}),
			},
			agentInfo: initResult.agentInfo
				? {
						name: initResult.agentInfo.name,
						title: initResult.agentInfo.title ?? undefined,
						version: initResult.agentInfo.version ?? undefined,
					}
				: undefined,
		};
	}
}
