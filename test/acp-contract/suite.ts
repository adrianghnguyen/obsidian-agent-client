import * as acp from "@agentclientprotocol/sdk";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { AcpHarnessContractAdapter } from "./types";
import {
	createInProcessAcpHarness,
	createMockPlugin,
	exportChatMarkdown,
	renderTurnAtVerbosity,
	roundTripSessionStorage,
	waitForMicrotasks,
} from "./runner";
import { canFlushComposerSend } from "../../src/services/composer-send-queue";
import {
	applyLegacyValue,
	tryRestoreConfigOption,
} from "../../src/services/session-state";
import {
	collectVisibleTurnRows,
	segmentAssistantTurns,
} from "../../src/services/trace-turn";
import {
	extractToolCommand,
	shouldFoldToolDetails,
} from "../../src/services/trace-verbosity";
import { countSubagentsInCall } from "../../src/services/tool-call-display";
import { countFailedToolCalls } from "../../src/services/tool-call-status";
import type { AcpClient } from "../../src/acp/acp-client";
import type { ChatMessage, ToolCallMessageContent } from "../../src/types/chat";
import type { ChatSession } from "../../src/types/session";
import type { TraceVerbosity } from "../../src/types/settings";

const VERBOSITIES: readonly TraceVerbosity[] = ["hidden", "compact", "full"];

function makeUserMessage(text: string): ChatMessage {
	return {
		id: `user-${crypto.randomUUID()}`,
		role: "user",
		content: [{ type: "text", text }],
		timestamp: new Date(),
	};
}

function findToolCalls(messages: ChatMessage[]): ToolCallMessageContent[] {
	const tools: ToolCallMessageContent[] = [];
	for (const msg of messages) {
		for (const block of msg.content) {
			if (block.type === "tool_call") {
				tools.push(block);
			}
		}
	}
	return tools;
}

export function defineAcpContractSuite(adapter: AcpHarnessContractAdapter): void {
	describe(`ACP Contract Suite [${adapter.harnessId}] (${adapter.displayName})`, () => {
		afterEach(() => {
			cleanup();
		});

		// ====================================================================
		// Tree 1: Session lifecycle & sessionId isolation
		// ====================================================================
		describe("1. Session lifecycle & sessionId isolation", () => {
			it("negotiates capabilities on initialize and isolates updates by sessionId", async () => {
				const harness = createInProcessAcpHarness({
					onNewSession: (params) =>
						adapter.buildNewSessionResponse?.(
							params.cwd || "/vault",
						) ?? {},
				});
				try {
					const init = await harness.initialize();
					expect(init.agentInfo?.name).toBe("contract-test-agent");

					const session = await harness.newSession("/vault");
					expect(session.sessionId).toBeTruthy();
					expect(harness.getCurrentSessionId()).toBe(
						session.sessionId,
					);

					await harness.emitAgentSessionUpdate({
						sessionId: "foreign-session-999",
						update: {
							sessionUpdate: "agent_message_chunk",
							content: {
								type: "text",
								text: "LEAKED_FOREIGN_TEXT",
							},
						},
					});
					await waitForMicrotasks();

					expect(harness.getMessages()).toHaveLength(0);
					expect(harness.getSessionUpdates()).toHaveLength(0);
				} finally {
					await harness.close();
				}
			});

			it("cancels pending permissions and elicitations on session/cancel", async () => {
				const harness = createInProcessAcpHarness({
					autoAllowPermissions: false,
				});
				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");

					const permPromise = harness.requestAgentPermission({
						sessionId: session.sessionId,
						...adapter.permissions.request,
					});

					let elicitPromise: Promise<acp.CreateElicitationResponse> | null =
						null;
					if (
						adapter.capabilities.supportsElicitationForm &&
						adapter.elicitations.formQuestion
					) {
						elicitPromise = harness.requestAgentElicitation({
							sessionId: session.sessionId,
							mode: "form",
							message: adapter.elicitations.formQuestion.message,
							requestedSchema:
								adapter.elicitations.formQuestion
									.requestedSchema,
						});
					}

					await waitForMicrotasks();
					await harness.cancel();

					const permResult = await permPromise;
					expect(permResult.outcome.outcome).toBe("cancelled");

					if (elicitPromise) {
						const elicitResult = await elicitPromise;
						expect(elicitResult.action).toBe("cancel");
					}
				} finally {
					await harness.close();
				}
			});
		});

		// ====================================================================
		// Tree 2: Session controls & metadata
		// ====================================================================
		describe("2. Session controls & metadata", () => {
			it("processes config_option_update, modes, commands, session_info, and usage_update", async () => {
				const harness = createInProcessAcpHarness({
					onNewSession: () =>
						adapter.buildNewSessionResponse?.("/vault") ?? {},
				});
				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");

					if (adapter.controls.updatedConfigOptions) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update: {
								sessionUpdate: "config_option_update",
								configOptions:
									adapter.controls.updatedConfigOptions,
							},
						});
					}
					if (adapter.controls.updatedModeId) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update: {
								sessionUpdate: "current_mode_update",
								currentModeId: adapter.controls.updatedModeId,
							},
						});
					}
					if (adapter.controls.availableCommands) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update: {
								sessionUpdate: "available_commands_update",
								availableCommands:
									adapter.controls.availableCommands,
							},
						});
					}
					if (adapter.controls.sessionInfo) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update: {
								sessionUpdate: "session_info_update",
								title: adapter.controls.sessionInfo.title,
								updatedAt:
									adapter.controls.sessionInfo.updatedAt,
							},
						});
					}
					if (adapter.controls.usage) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update: {
								sessionUpdate: "usage_update",
								size: adapter.controls.usage.size,
								used: adapter.controls.usage.used,
								cost: adapter.controls.usage.cost,
							},
						});
					}

					await waitForMicrotasks();
					const updates = harness.getSessionUpdates();

					if (adapter.controls.updatedConfigOptions) {
						expect(
							updates.some(
								(u) => u.type === "config_option_update",
							),
						).toBe(true);
					}
					if (adapter.controls.updatedModeId) {
						expect(
							updates.some(
								(u) => u.type === "current_mode_update",
							),
						).toBe(true);
					}
					if (adapter.controls.availableCommands) {
						const cmdUpdate = updates.find(
							(u) => u.type === "available_commands_update",
						);
						expect(cmdUpdate).toBeTruthy();
					}
					if (adapter.controls.sessionInfo) {
						expect(
							updates.some(
								(u) => u.type === "session_info_update",
							),
						).toBe(true);
					}
					if (adapter.controls.usage) {
						expect(
							updates.some((u) => u.type === "usage_update"),
						).toBe(true);
					}

					// Domain helper check for config restore & legacy mode
					if (adapter.controls.initialConfigOptions?.length) {
						const firstSelect =
							adapter.controls.initialConfigOptions.find(
								(o) => o.type === "select",
							);
						if (firstSelect && firstSelect.type === "select") {
							const mockClient = {
								setSessionConfigOption: async () =>
									adapter.controls.initialConfigOptions ?? [],
							} as unknown as AcpClient;
							const restored = await tryRestoreConfigOption(
								mockClient,
								session.sessionId,
								adapter.controls.initialConfigOptions,
								firstSelect.category ?? "model",
								firstSelect.currentValue,
							);
							expect(restored).toEqual(
								adapter.controls.initialConfigOptions,
							);
						}
					}

					if (adapter.controls.initialModes) {
						const dummySession: ChatSession = {
							sessionId: session.sessionId,
							state: "ready",
							agentId: adapter.harnessId,
							agentDisplayName: adapter.displayName,
							authMethods: [],
							modes: adapter.controls.initialModes,
							createdAt: new Date(),
							lastActivityAt: new Date(),
							workingDirectory: "/vault",
						};
						const targetMode =
							adapter.controls.updatedModeId ??
							adapter.controls.initialModes.currentModeId;
						const nextSession = applyLegacyValue(
							dummySession,
							targetMode,
						);
						expect(nextSession.modes?.currentModeId).toBe(
							targetMode,
						);
					}
				} finally {
					await harness.close();
				}
			});
		});

		// ====================================================================
		// Tree 3: Prompting & streaming text/thought
		// ====================================================================
		describe("3. Prompting & streaming text/thought", () => {
			it("streams thoughts and answer text across hidden/compact/full verbosities", async () => {
				const harness = createInProcessAcpHarness({
					onPrompt: async (params, agentConn) => {
						if (
							adapter.capabilities.echoesUserMessageChunkLive &&
							adapter.streaming.echoUserChunkLive
						) {
							await agentConn.client.notify("session/update", {
								sessionId: params.sessionId,
								update: {
									sessionUpdate: "user_message_chunk",
									content: {
										type: "text",
										text: adapter.streaming
											.echoUserChunkLive,
									},
								},
							});
						}
						for (const thought of adapter.streaming.thoughts) {
							await agentConn.client.notify("session/update", {
								sessionId: params.sessionId,
								update: {
									sessionUpdate: "agent_thought_chunk",
									content: { type: "text", text: thought },
								},
							});
						}
						for (const chunk of adapter.streaming.textChunks) {
							await agentConn.client.notify("session/update", {
								sessionId: params.sessionId,
								update: {
									sessionUpdate: "agent_message_chunk",
									content: { type: "text", text: chunk },
								},
							});
						}
						return { stopReason: "end_turn" };
					},
				});

				try {
					await harness.initialize();
					await harness.newSession("/vault");
					const userText =
						adapter.streaming.echoUserChunkLive ??
						"Explain the architecture";
					harness.setMessages([makeUserMessage(userText)]);

					await harness.sendPrompt(userText);
					await waitForMicrotasks();

					const messages = harness.getMessages();
					const userMessages = messages.filter(
						(m) => m.role === "user",
					);
					expect(userMessages).toHaveLength(1);

					const expectedAnswer =
						adapter.streaming.textChunks.join("");
					for (const verbosity of VERBOSITIES) {
						const { plugin } = createMockPlugin({
							traceVerbosity: verbosity,
						});
						const { container } = renderTurnAtVerbosity({
							messages,
							plugin,
							verbosity,
						});
						expect(container.textContent).toContain(expectedAnswer);
						if (verbosity === "hidden") {
							expect(
								container.querySelector(
									".agent-client-hidden-trace",
								),
							).toBeTruthy();
						}
						cleanup();
					}
				} finally {
					await harness.close();
				}
			});

			it("replays user and assistant chunks on session/load when supported", async () => {
				if (
					!adapter.capabilities.supportsSessionLoad ||
					!adapter.streaming.replayHistory?.length
				) {
					return;
				}
				const replay = adapter.streaming.replayHistory;
				const harness = createInProcessAcpHarness({
					onLoadSession: async (params, agentConn) => {
						for (const item of replay) {
							await agentConn.client.notify("session/update", {
								sessionId: params.sessionId,
								update: {
									sessionUpdate:
										item.role === "user"
											? "user_message_chunk"
											: "agent_message_chunk",
									content: { type: "text", text: item.text },
								},
							});
						}
					},
				});

				try {
					await harness.initialize();
					await harness.loadSession("replay-session-1", "/vault");
					await waitForMicrotasks();

					const messages = harness.getMessages();
					expect(messages.length).toBeGreaterThanOrEqual(
						replay.length,
					);
					for (const item of replay) {
						expect(
							messages.some(
								(m) =>
									m.role === item.role &&
									m.content.some(
										(c) =>
											c.type === "text" &&
											c.text.includes(item.text),
									),
							),
						).toBe(true);
					}
				} finally {
					await harness.close();
				}
			});
		});

		// ====================================================================
		// Tree 4: Plans & user-facing plan/artifact documents
		// ====================================================================
		describe("4. Plans & user-facing plan/artifact documents", () => {
			it("keeps v1 plan entries visible across hidden, compact, and full", async () => {
				if (
					!adapter.capabilities.supportsPlanV1 ||
					!adapter.plans.v1Entries?.length
				) {
					return;
				}
				const harness = createInProcessAcpHarness();
				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");
					harness.setMessages([makeUserMessage("Create a plan")]);

					await harness.emitAgentSessionUpdate({
						sessionId: session.sessionId,
						update: {
							sessionUpdate: "plan",
							entries: adapter.plans.v1Entries,
						},
					});
					await waitForMicrotasks();

					const messages = harness.getMessages();
					for (const verbosity of VERBOSITIES) {
						const { plugin } = createMockPlugin({
							traceVerbosity: verbosity,
						});
						const { container } = renderTurnAtVerbosity({
							messages,
							plugin,
							verbosity,
						});
						expect(
							container.querySelector(
								".agent-client-message-plan",
							),
						).toBeTruthy();
						expect(container.textContent).toContain(
							adapter.plans.v1Entries[0].content,
						);
						cleanup();
					}
				} finally {
					await harness.close();
				}
			});

			it("handles ACP v2 plan_update (items/markdown/file) and plan_removed", async () => {
				if (
					!adapter.capabilities.supportsPlanUpdateV2 ||
					!adapter.plans.v2Updates?.length
				) {
					return;
				}
				const harness = createInProcessAcpHarness();
				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");
					harness.setMessages([makeUserMessage("Update plans")]);

					for (const scenario of adapter.plans.v2Updates) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update: {
								sessionUpdate: "plan_update",
								plan: scenario.plan as acp.PlanUpdateContent,
							},
						});
						await waitForMicrotasks();

						const messages = harness.getMessages();
						for (const verbosity of VERBOSITIES) {
							const { plugin } = createMockPlugin({
								traceVerbosity: verbosity,
							});
							const { container } = renderTurnAtVerbosity({
								messages,
								plugin,
								verbosity,
							});
							expect(
								container.querySelector(
									".agent-client-message-plan",
								),
							).toBeTruthy();
							if (scenario.expectedKind === "markdown") {
								expect(
									container.querySelector(
										".agent-client-markdown-text-renderer",
									),
								).toBeTruthy();
								expect(
									container.querySelector(
										".agent-client-diff-line",
									),
								).toBeNull();
							}
							await waitFor(() => {
								expect(container.textContent).toContain(
									scenario.expectedText,
								);
							});
							cleanup();
						}

						if (scenario.removeAfter) {
							const planId = (
								scenario.plan as acp.PlanUpdateContent
							).id;
							await harness.emitAgentSessionUpdate({
								sessionId: session.sessionId,
								update: {
									sessionUpdate: "plan_removed",
									id: planId,
								},
							});
							await waitForMicrotasks();

							const afterRemove = harness.getMessages();
							const stillHasPlan = afterRemove.some((m) =>
								m.content.some(
									(c) =>
										c.type === "plan" &&
										c.planId === planId,
								),
							);
							expect(stillHasPlan).toBe(false);
						}
					}
				} finally {
					await harness.close();
				}
			});

			it("renders tool-emitted plan documents outside working buffers as formatted markdown (not diff)", async () => {
				if (
					!adapter.capabilities.supportsToolPlanDocuments ||
					!adapter.plans.toolPlanDocuments?.length
				) {
					return;
				}
				for (const docScenario of adapter.plans.toolPlanDocuments) {
					const harness = createInProcessAcpHarness();
					try {
						await harness.initialize();
						const session = await harness.newSession("/vault");
						harness.setMessages([
							makeUserMessage(`Draft ${docScenario.label}`),
						]);

						for (const update of docScenario.updates) {
							await harness.emitAgentSessionUpdate({
								sessionId: session.sessionId,
								update,
							});
						}
						await waitForMicrotasks();

						const messages = harness.getMessages();
						const segments = segmentAssistantTurns(messages);
						expect(segments.length).toBeGreaterThan(0);

						// Must NOT be buried inside hiddenBuffer or compactGroups
						const hiddenRows = collectVisibleTurnRows(
							segments[0],
							messages,
							"hidden",
						);
						expect(
							hiddenRows.some((r) => r.type === "hiddenBuffer"),
						).toBe(false);

						const compactRows = collectVisibleTurnRows(
							segments[0],
							messages,
							"compact",
						);
						expect(
							compactRows.some((r) => r.type === "compactGroups"),
						).toBe(false);

						for (const verbosity of VERBOSITIES) {
							const { plugin } = createMockPlugin({
								traceVerbosity: verbosity,
							});
							const { container } = renderTurnAtVerbosity({
								messages,
								plugin,
								verbosity,
							});

							expect(
								container.querySelector(
									".agent-client-plan-document",
								),
							).toBeTruthy();
							expect(
								container.querySelector(
									".agent-client-plan-document-body",
								),
							).toBeTruthy();
							expect(
								container.querySelector(
									".agent-client-markdown-text-renderer",
								),
							).toBeTruthy();
							expect(
								container.querySelector(
									".agent-client-diff-line",
								),
							).toBeNull();

							await waitFor(() => {
								expect(container.textContent).toContain(
									docScenario.expectedMarkdownSubstring,
								);
							});
							expect(container.textContent).toContain(
								docScenario.expectedTitleSubstring,
							);
							if (docScenario.expectFeedbackBadge) {
								expect(
									container.querySelector(
										".agent-client-plan-document-badge",
									)?.textContent?.toLowerCase(),
								).toContain("feedback");
							}
							if (docScenario.expectSummarySubstring) {
								expect(
									container.querySelector(
										".agent-client-plan-document-summary",
									)?.textContent,
								).toContain(docScenario.expectSummarySubstring);
							}
							cleanup();
						}
					} finally {
						await harness.close();
					}
				}
			});

			it("renders cursor/create_plan visible and unfolded across verbosities", async () => {
				if (
					!adapter.capabilities.supportsCursorCreatePlan ||
					!adapter.plans.cursorCreatePlan
				) {
					return;
				}
				const cp = adapter.plans.cursorCreatePlan;
				const harness = createInProcessAcpHarness();
				try {
					await harness.initialize();
					await harness.newSession("/vault");
					harness.setMessages([makeUserMessage("Create cursor plan")]);
					harness.emitCursorCreatePlan(cp.params);
					await waitForMicrotasks();

					const messages = harness.getMessages();
					for (const verbosity of VERBOSITIES) {
						const { plugin } = createMockPlugin({
							traceVerbosity: verbosity,
						});
						const { container } = renderTurnAtVerbosity({
							messages,
							plugin,
							verbosity,
						});
						expect(
							container.querySelector(
								".agent-client-markdown-text-renderer",
							),
						).toBeTruthy();
						await waitFor(() => {
							expect(container.textContent).toContain(
								cp.expectedMarkdownSubstring,
							);
						});
						cleanup();
					}
				} finally {
					await harness.close();
				}
			});

			it("supports Copy, collision-safe Save to vault, and Feedback Approve actions without collapsing", async () => {
				if (
					!adapter.capabilities.supportsToolPlanDocuments ||
					!adapter.plans.toolPlanDocuments?.length
				) {
					return;
				}
				const writeText = vi.fn().mockResolvedValue(undefined);
				const originalClipboard = navigator.clipboard;
				Object.defineProperty(navigator, "clipboard", {
					configurable: true,
					value: { writeText },
				});

				try {
					for (const docScenario of adapter.plans.toolPlanDocuments) {
						const harness = createInProcessAcpHarness();
						try {
							await harness.initialize();
							const session = await harness.newSession("/vault");
							harness.setMessages([
								makeUserMessage(`Actions for ${docScenario.label}`),
							]);

							for (const update of docScenario.updates) {
								await harness.emitAgentSessionUpdate({
									sessionId: session.sessionId,
									update,
								});
							}
							await waitForMicrotasks();

							const messages = harness.getMessages();
							const { plugin, files } = createMockPlugin({
								traceVerbosity: "compact",
							});
							const onQuickReply = vi.fn();

							const { container } = renderTurnAtVerbosity({
								messages,
								plugin,
								verbosity: "compact",
								onQuickReply,
							});

							const copyBtn = container.querySelector<HTMLButtonElement>(
								".agent-client-plan-document-copy",
							);
							expect(copyBtn).toBeTruthy();
							fireEvent.click(copyBtn!);
							await waitFor(() => {
								expect(writeText).toHaveBeenCalled();
							});
							expect(
								String(writeText.mock.calls.at(-1)?.[0] ?? ""),
							).toContain(docScenario.expectedMarkdownSubstring);
							expect(
								container.querySelector(
									".agent-client-plan-document-body",
								),
							).toBeTruthy();

							const saveBtn = container.querySelector<HTMLButtonElement>(
								".agent-client-plan-document-save",
							);
							expect(saveBtn).toBeTruthy();
							const beforeCount = files.size;
							fireEvent.click(saveBtn!);
							await waitFor(() => {
								expect(files.size).toBe(beforeCount + 1);
							});
							fireEvent.click(saveBtn!);
							await waitFor(() => {
								expect(files.size).toBe(beforeCount + 2);
							});
							expect(
								container.querySelector(
									".agent-client-plan-document-body",
								),
							).toBeTruthy();

							const approveBtn =
								container.querySelector<HTMLButtonElement>(
									".agent-client-plan-document-approve",
								);
							if (docScenario.expectFeedbackBadge) {
								expect(approveBtn).toBeTruthy();
								expect(approveBtn!.disabled).toBe(false);
								fireEvent.click(approveBtn!);
								expect(onQuickReply).toHaveBeenCalledTimes(1);
								expect(onQuickReply).toHaveBeenCalledWith(
									"Approve",
								);
								expect(approveBtn!.disabled).toBe(true);
								expect(approveBtn!.textContent).toContain(
									"Approved",
								);
								expect(
									container.querySelector(
										".agent-client-plan-document-body",
									),
								).toBeTruthy();

								cleanup();
								const { container: sendingContainer } =
									renderTurnAtVerbosity({
										messages,
										plugin,
										verbosity: "compact",
										onQuickReply: vi.fn(),
										isSending: true,
									});
								const disabledApprove =
									sendingContainer.querySelector<HTMLButtonElement>(
										".agent-client-plan-document-approve",
									);
								expect(disabledApprove?.disabled).toBe(true);
							} else {
								expect(approveBtn).toBeNull();
							}
							cleanup();
						} finally {
							await harness.close();
						}
					}
				} finally {
					Object.defineProperty(navigator, "clipboard", {
						configurable: true,
						value: originalClipboard,
					});
				}
			});

			it("resolves local artifact images to data URIs and blocks ../ path traversal", async () => {
				if (!adapter.capabilities.supportsToolPlanDocuments) {
					return;
				}
				const tmpRoot = await fs.mkdtemp(
					path.join(os.tmpdir(), "acp-contract-img-"),
				);
				const artifactDir = path.join(tmpRoot, "brain");
				await fs.mkdir(artifactDir, { recursive: true });
				const tinyPng = Buffer.from(
					"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
					"base64",
				);
				await fs.writeFile(path.join(artifactDir, "valid.png"), tinyPng);
				await fs.writeFile(path.join(tmpRoot, "secret.png"), tinyPng);

				const walkthroughPath = path.join(
					artifactDir,
					"walkthrough.md",
				);
				const walkthroughMd =
					"# Walkthrough\n\n![valid](valid.png)\n\n![escape](../secret.png)\n";

				const harness = createInProcessAcpHarness();
				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");
					harness.setMessages([
						makeUserMessage("Render walkthrough images"),
					]);

					await harness.emitAgentSessionUpdate({
						sessionId: session.sessionId,
						update: {
							sessionUpdate: "tool_call",
							toolCallId: "contract-walkthrough-img-1",
							title: `File ${walkthroughPath}`,
							kind: "edit",
							status: "completed",
							locations: [{ path: walkthroughPath }],
							rawInput: {
								ArtifactMetadata: {
									UserFacing: true,
									RequestFeedback: false,
									Summary: "Walkthrough with screenshot",
								},
								Content: walkthroughMd,
								Path: walkthroughPath,
							},
						},
					});
					await waitForMicrotasks();

					const { plugin } = createMockPlugin({
						traceVerbosity: "compact",
					});
					const { container } = renderTurnAtVerbosity({
						messages: harness.getMessages(),
						plugin,
						verbosity: "compact",
					});

					await waitFor(() => {
						const validImg =
							container.querySelector<HTMLImageElement>(
								'img[alt="valid"]',
							);
						expect(validImg).toBeTruthy();
						expect(validImg!.src.startsWith("data:image/png;base64,")).toBe(
							true,
						);
					});

					const escapeImg =
						container.querySelector<HTMLImageElement>(
							'img[alt="escape"]',
						);
					expect(escapeImg).toBeTruthy();
					expect(escapeImg!.getAttribute("src")?.startsWith("data:")).toBe(
						false,
					);
					cleanup();
				} finally {
					await harness.close();
					await fs.rm(tmpRoot, { recursive: true, force: true });
				}
			});
		});

		// ====================================================================
		// Tree 5: Interactive questions / elicitations
		// ====================================================================
		describe("5. Interactive questions / elicitations", () => {
			it("declines url elicitations, never auto-approves form elicitations, queues FIFO, and blocks composer flush", async () => {
				if (
					!adapter.capabilities.supportsElicitationForm ||
					!adapter.elicitations.formQuestion
				) {
					return;
				}
				const fq = adapter.elicitations.formQuestion;
				const harness = createInProcessAcpHarness({
					autoAllowPermissions: true,
				});
				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");
					harness.setMessages([makeUserMessage("Ask me a question")]);

					// Unsupported url mode must decline immediately
					const urlRes = await harness.requestAgentElicitation({
						sessionId: session.sessionId,
						mode: "url",
						message: "Open external URL",
						url: "https://example.com",
						elicitationId: "url-1",
					});
					expect(urlRes.action).toBe("decline");

					// Form elicitation must NEVER auto-approve even with autoAllowPermissions: true
					const p1 = harness.requestAgentElicitation({
						sessionId: session.sessionId,
						mode: "form",
						message: fq.message,
						requestedSchema: fq.requestedSchema,
					});
					await waitForMicrotasks();
					const p2 = harness.requestAgentElicitation({
						sessionId: session.sessionId,
						mode: "form",
						message: "Second queued question",
						requestedSchema: fq.requestedSchema,
					});
					await waitForMicrotasks();

					const messages = harness.getMessages();
					const elicitBlocks = messages.flatMap((m) =>
						m.content.filter((c) => c.type === "elicitation"),
					);
					expect(elicitBlocks).toHaveLength(2);
					expect(elicitBlocks[0].isActive).toBe(true);
					expect(elicitBlocks[1].isActive).toBe(false);

					// Composer send queue must block while elicitation is active
					expect(
						canFlushComposerSend({
							isSessionReady: true,
							isSending: false,
							isRestoringSession: false,
							sessionState: "ready",
							hasActivePermission: false,
							hasActiveElicitation: true,
						}),
					).toBe(false);

					const { plugin } = createMockPlugin({
						traceVerbosity: "compact",
					});
					renderTurnAtVerbosity({
						messages,
						plugin,
						verbosity: "compact",
						onRespondElicitation: async (requestId, response) => {
							harness.respondElicitation(requestId, response);
						},
					});

					expect(
						screen.getByText(fq.expectedPromptTitle),
					).toBeTruthy();
					expect(screen.getByText("Queued question...")).toBeTruthy();

					if (fq.selectOptionLabel) {
						fireEvent.click(
							screen.getByLabelText(fq.selectOptionLabel),
						);
						fireEvent.click(
							screen.getByRole("button", { name: "Submit" }),
						);
					} else {
						harness.respondElicitation(elicitBlocks[0].requestId, {
							action: "accept",
							content: fq.acceptContent,
						});
					}

					const res1 = await p1;
					expect(res1.action).toBe("accept");
					await waitForMicrotasks();

					// Second elicitation becomes active
					const updatedBlocks = harness
						.getMessages()
						.flatMap((m) =>
							m.content.filter((c) => c.type === "elicitation"),
						);
					expect(updatedBlocks[1].isActive).toBe(true);

					harness.respondElicitation(updatedBlocks[1].requestId, {
						action: "cancel",
					});
					const res2 = await p2;
					expect(res2.action).toBe("cancel");
				} finally {
					await harness.close();
				}
			});

			it("supports companion other/custom write-in and multi-step navigation when configured", async () => {
				if (
					!adapter.capabilities.supportsElicitationForm ||
					!adapter.elicitations.formQuestion?.otherFlow
				) {
					return;
				}
				const fq = adapter.elicitations.formQuestion;
				const otherFlow = fq.otherFlow!;
				const harness = createInProcessAcpHarness();

				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");
					harness.setMessages([makeUserMessage("Ask with other")]);

					const p1 = harness.requestAgentElicitation({
						sessionId: session.sessionId,
						mode: "form",
						message: fq.message,
						requestedSchema: fq.requestedSchema,
					});
					await waitForMicrotasks();

					const { plugin } = createMockPlugin({
						traceVerbosity: "compact",
					});
					renderTurnAtVerbosity({
						messages: harness.getMessages(),
						plugin,
						verbosity: "compact",
						onRespondElicitation: async (requestId, response) => {
							harness.respondElicitation(requestId, response);
						},
					});

					fireEvent.click(
						screen.getByLabelText(
							otherFlow.otherOptionLabel ?? "Other",
						),
					);
					const input = screen.getByPlaceholderText(
						otherFlow.otherPlaceholder,
					);
					fireEvent.change(input, {
						target: { value: otherFlow.otherValue },
					});
					fireEvent.click(
						screen.getByRole("button", { name: "Submit" }),
					);

					const res = await p1;
					expect(res.action).toBe("accept");
					if (res.action === "accept") {
						expect(res.content?.[otherFlow.companionKey]).toBe(
							otherFlow.otherValue,
						);
					}
				} finally {
					await harness.close();
				}
			});

			it("routes cursor/ask_question through the shared elicitation queue when supported", async () => {
				if (
					!adapter.capabilities.supportsCursorAskQuestion ||
					!adapter.elicitations.cursorAskQuestion
				) {
					return;
				}
				const cq = adapter.elicitations.cursorAskQuestion;
				const harness = createInProcessAcpHarness();
				try {
					await harness.initialize();
					await harness.newSession("/vault");
					harness.setMessages([makeUserMessage("Cursor ask")]);

					const askPromise = harness.requestCursorAskQuestion(
						cq.params,
					);
					await waitForMicrotasks();

					const { plugin } = createMockPlugin({
						traceVerbosity: "compact",
					});
					renderTurnAtVerbosity({
						messages: harness.getMessages(),
						plugin,
						verbosity: "compact",
						onRespondElicitation: async (requestId, response) => {
							harness.respondElicitation(requestId, response);
						},
					});

					expect(screen.getByText(cq.expectedPromptTitle)).toBeTruthy();
					fireEvent.click(screen.getByLabelText(cq.selectOptionLabel));
					fireEvent.click(
						screen.getByRole("button", { name: "Submit" }),
					);

					const outcome = await askPromise;
					expect(outcome).toEqual(cq.expectedAcceptResult);
				} finally {
					await harness.close();
				}
			});
		});

		// ====================================================================
		// Tree 6: Permissions
		// ====================================================================
		describe("6. Permissions", () => {
			it("auto-allows when autoAllow=true and queues/unfolds when autoAllow=false", async () => {
				// 1. autoAllow: true
				const autoHarness = createInProcessAcpHarness({
					autoAllowPermissions: true,
				});
				try {
					await autoHarness.initialize();
					const session = await autoHarness.newSession("/vault");
					const res = await autoHarness.requestAgentPermission({
						sessionId: session.sessionId,
						...adapter.permissions.request,
					});
					expect(res.outcome.outcome).toBe("selected");
					expect(autoHarness.getMessages()).toHaveLength(0);
				} finally {
					await autoHarness.close();
				}

				// 2. autoAllow: false
				const manualHarness = createInProcessAcpHarness({
					autoAllowPermissions: false,
				});
				try {
					await manualHarness.initialize();
					const session = await manualHarness.newSession("/vault");
					manualHarness.setMessages([
						makeUserMessage("Run gated command"),
					]);

					const p1 = manualHarness.requestAgentPermission({
						sessionId: session.sessionId,
						...adapter.permissions.request,
					});
					await waitForMicrotasks();
					const p2 = manualHarness.requestAgentPermission({
						sessionId: session.sessionId,
						...adapter.permissions.request,
						toolCall: {
							...adapter.permissions.request.toolCall,
							toolCallId: `${adapter.permissions.request.toolCall?.toolCallId ?? "perm"}-2`,
						},
					});
					await waitForMicrotasks();

					expect(
						canFlushComposerSend({
							isSessionReady: true,
							isSending: false,
							isRestoringSession: false,
							sessionState: "ready",
							hasActivePermission: true,
						}),
					).toBe(false);

					const messages = manualHarness.getMessages();
					const tools = findToolCalls(messages);
					expect(tools.length).toBeGreaterThanOrEqual(1);
					expect(tools[0].permissionRequest?.isActive).toBe(true);
					expect(
						shouldFoldToolDetails({
							kind: tools[0].kind,
							status: tools[0].status,
							hasPermission: true,
							verbosity: "hidden",
						}),
					).toBe(false);

					for (const verbosity of VERBOSITIES) {
						const { plugin } = createMockPlugin({
							traceVerbosity: verbosity,
						});
						const { container } = renderTurnAtVerbosity({
							messages,
							plugin,
							verbosity,
						});
						expect(container.textContent).toContain(
							adapter.permissions.expectedTitleSubstring,
						);
						cleanup();
					}

					manualHarness.respondPermission(
						tools[0].permissionRequest!.requestId,
						tools[0].permissionRequest!.options[0].optionId,
					);
					const res1 = await p1;
					expect(res1.outcome.outcome).toBe("selected");

					await manualHarness.cancel();
					const res2 = await p2;
					expect(res2.outcome.outcome).toBe("cancelled");
				} finally {
					await manualHarness.close();
				}
			});
		});

		// ====================================================================
		// Tree 7: Tool calls, diffs, images, commands, failure/abort analysis
		// ====================================================================
		describe("7. Tool calls, diffs, commands, failure analysis & verbosity grouping", () => {
			it("merges tool updates, extracts commands, renders diffs, and computes lenient vs strict failures", async () => {
				const harness = createInProcessAcpHarness();
				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");
					harness.setMessages([makeUserMessage("Run tools")]);

					const allToolUpdates = [
						...adapter.tools.readUpdates,
						...adapter.tools.editDiffUpdates,
						...adapter.tools.executeCommand.updates,
						...(adapter.tools.imageUpdates ?? []),
						...adapter.tools.failedTool.updates,
					];

					for (const update of allToolUpdates) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update,
						});
					}
					await waitForMicrotasks();

					const messages = harness.getMessages();
					const tools = findToolCalls(messages);
					expect(tools.length).toBeGreaterThanOrEqual(3);

					const commandExtracted = tools.some(
						(t) =>
							extractToolCommand(t.rawInput) ===
							adapter.tools.executeCommand.expectedCommandText,
					);
					expect(commandExtracted).toBe(true);

					expect(
						countFailedToolCalls(tools, {
							includeUnexplained: false,
						}),
					).toBe(adapter.tools.failedTool.expectedFailedCountLenient);
					expect(
						countFailedToolCalls(tools, {
							includeUnexplained: true,
						}),
					).toBe(adapter.tools.failedTool.expectedFailedCountStrict);

					// Full verbosity renders code diffs with .agent-client-diff-line
					const { plugin: fullPlugin } = createMockPlugin({
						traceVerbosity: "full",
					});
					const { container: fullContainer } = renderTurnAtVerbosity({
						messages,
						plugin: fullPlugin,
						verbosity: "full",
					});
					expect(
						fullContainer.querySelector(".agent-client-diff-line"),
					).toBeTruthy();
					cleanup();

					// Compact groups noisy tools
					const segments = segmentAssistantTurns(messages);
					const compactRows = collectVisibleTurnRows(
						segments[0],
						messages,
						"compact",
					);
					expect(
						compactRows.some((r) => r.type === "compactGroups"),
					).toBe(true);
				} finally {
					await harness.close();
				}
			});
		});

		// ====================================================================
		// Tree 8: Subagents & nested transcripts
		// ====================================================================
		describe("8. Subagents & nested transcripts", () => {
			it("nests child updates under parent tool call and keeps subagents ungrouped in compact", async () => {
				if (!adapter.capabilities.supportsSubagentTranscript) {
					return;
				}
				const harness = createInProcessAcpHarness();
				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");
					harness.setMessages([makeUserMessage("Delegate task")]);

					if (adapter.subagents.single) {
						for (const item of adapter.subagents.single
							.parentUpdates) {
							await harness.emitAgentSessionUpdate({
								sessionId: session.sessionId,
								update: item.update,
								_meta: item.meta,
							});
						}
						for (const item of adapter.subagents.single
							.childUpdates) {
							await harness.emitAgentSessionUpdate({
								sessionId: session.sessionId,
								update: item.update,
								_meta: item.meta,
							});
						}
					}

					if (adapter.subagents.batch) {
						for (const u of adapter.subagents.batch.updates) {
							await harness.emitAgentSessionUpdate({
								sessionId: session.sessionId,
								update: u,
							});
						}
					}

					if (
						adapter.capabilities.supportsCursorTask &&
						adapter.subagents.cursorTask
					) {
						for (const ct of adapter.subagents.cursorTask.updates) {
							harness.emitCursorTask({
								toolCallId: ct.toolCallId,
								description: ct.title ?? "Cursor Task",
								prompt: ct.text ?? "Inspect",
								subagentType: "explore",
							});
						}
					}

					await waitForMicrotasks();
					const messages = harness.getMessages();

					// Child updates must NOT create extra top-level assistant messages
					const assistantMessages = messages.filter(
						(m) => m.role === "assistant",
					);
					const expectedTopLevelCount =
						(adapter.subagents.single ? 1 : 0) +
						(adapter.subagents.batch ? 1 : 0) +
						(adapter.capabilities.supportsCursorTask &&
						adapter.subagents.cursorTask
							? new Set(
									adapter.subagents.cursorTask.updates.map(
										(u) => u.toolCallId,
									),
								).size
							: 0);
					expect(assistantMessages).toHaveLength(
						expectedTopLevelCount,
					);

					const tools = findToolCalls(messages);
					if (adapter.subagents.single) {
						const parent = tools.find((t) =>
							(t.title ?? "").includes(
								adapter.subagents.single!.expectedParentTitle,
							),
						);
						expect(parent).toBeTruthy();
						expect(parent?.nestedCalls?.length).toBeGreaterThan(0);
					}

					if (adapter.subagents.batch) {
						const batchTool = tools.find((t) =>
							(t.title ?? "").includes(
								adapter.subagents.batch!.expectedLabel,
							),
						);
						expect(batchTool).toBeTruthy();
						expect(countSubagentsInCall(batchTool!)).toBe(
							adapter.subagents.batch.expectedCount,
						);
					}
				} finally {
					await harness.close();
				}
			});
		});

		// ====================================================================
		// Tree 9: Persistence & Markdown export parity
		// ====================================================================
		describe("9. Persistence & Markdown export parity", () => {
			it("round-trips SessionStorage and exports readable Markdown without raw diff fences for plans", async () => {
				const harness = createInProcessAcpHarness();
				try {
					await harness.initialize();
					const session = await harness.newSession("/vault");
					harness.setMessages([
						makeUserMessage("Persist and export"),
					]);

					if (adapter.streaming.textChunks.length) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update: {
								sessionUpdate: "agent_message_chunk",
								content: {
									type: "text",
									text: adapter.streaming.textChunks.join(""),
								},
							},
						});
					}

					if (
						adapter.capabilities.supportsPlanUpdateV2 &&
						adapter.plans.v2Updates?.length
					) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update: {
								sessionUpdate: "plan_update",
								plan: adapter.plans.v2Updates[0]
									.plan as acp.PlanUpdateContent,
							},
						});
					} else if (
						adapter.capabilities.supportsPlanV1 &&
						adapter.plans.v1Entries?.length
					) {
						await harness.emitAgentSessionUpdate({
							sessionId: session.sessionId,
							update: {
								sessionUpdate: "plan",
								entries: adapter.plans.v1Entries,
							},
						});
					}

					if (
						adapter.capabilities.supportsToolPlanDocuments &&
						adapter.plans.toolPlanDocuments?.length
					) {
						for (const u of adapter.plans.toolPlanDocuments[0]
							.updates) {
							await harness.emitAgentSessionUpdate({
								sessionId: session.sessionId,
								update: u,
							});
						}
					}

					await waitForMicrotasks();

					const messages = harness.getMessages();
					const { plugin, files } = createMockPlugin();

					const loaded = await roundTripSessionStorage(
						plugin,
						session.sessionId,
						adapter.harnessId,
						messages,
						{ title: "Contract Persistence Test" },
					);
					expect(loaded).toHaveLength(messages.length);
					expect(loaded[0].content).toEqual(messages[0].content);

					const { markdown } = await exportChatMarkdown(
						plugin,
						files,
						loaded,
						adapter.displayName,
						adapter.harnessId,
						session.sessionId,
					);

					expect(markdown).toContain("---");
					expect(markdown).toContain("Persist and export");
					if (adapter.streaming.textChunks.length) {
						expect(markdown).toContain(
							adapter.streaming.textChunks.join(""),
						);
					}
					if (
						adapter.capabilities.supportsToolPlanDocuments &&
						adapter.plans.toolPlanDocuments?.length
					) {
						expect(markdown).toContain(
							adapter.plans.toolPlanDocuments[0]
								.expectedMarkdownSubstring,
						);
					}
					adapter.verifyExportedMarkdown?.(markdown, loaded);
				} finally {
					await harness.close();
				}
			});
		});
	});
}
