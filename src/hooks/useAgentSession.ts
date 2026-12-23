/**
 * Sub-hook for managing agent session lifecycle and configuration.
 *
 * Handles session creation, restart, close, config/mode/model management,
 * and session-level update processing.
 */

import * as React from "react";
const { useState, useCallback, useRef } = React;

import type {
	ChatSession,
	SessionModeState,
	SessionUpdate,
	SessionConfigOption,
} from "../types/session";
import type { AcpClient } from "../acp/acp-client";
import type { ISettingsAccess } from "../services/settings-service";
import type { ErrorInfo } from "../types/errors";
import { extractErrorMessage, extractErrorCode } from "../utils/error-utils";
import {
	enrichCursorErrorInfo,
	resolveCursorEndpoint,
} from "../harnesses/cursor";
import { openHarnessSession } from "../harnesses";
import {
	ANTIGRAVITY_PRESET_ID,
	enrichAntigravityErrorInfo,
	isAntigravityAgent,
	mapAntigravityProcessError,
	resolveAntigravityEndpoint,
	syncAntigravityUseG1Credits,
} from "../harnesses/antigravity";
import { getLogger } from "../utils/logger";
import {
	type AgentDisplayInfo,
	getDefaultAgentId,
	getAvailableAgentsFromSettings,
	getCurrentAgent,
	findAgentSettings,
	buildAgentConfigWithApiKey,
	buildHarnessSessionOpenEnv,
	createInitialSession,
} from "../services/session-helpers";
import {
	resolveHarnessSpawnArgs,
	resolveHarnessSpawnCommand,
} from "../services/harness-spawn-command";
import {
	applyLegacyValue,
	tryRestoreConfigOption,
	restoreSavedConfigOptions,
	restoreLegacyConfig,
} from "../services/session-state";
import {
	buildSessionModelRestorePlan,
	cachedOptionsEqual,
	extractCachedPinnableOptions,
	isEffortConfigOption,
	isModelConfigOption,
	shouldUpdateLastUsedForOption,
} from "../services/pinned-model-defaults";

// ============================================================================
// Types
// ============================================================================

export interface UseAgentSessionReturn {
	session: ChatSession;
	isReady: boolean;

	// Session lifecycle
	createSession: (
		overrideAgentId?: string,
		overrideCwd?: string,
	) => Promise<void>;
	restartSession: (
		newAgentId?: string,
		overrideCwd?: string,
	) => Promise<void>;
	closeSession: () => Promise<void>;
	forceRestartAgent: () => Promise<void>;
	cancelOperation: () => Promise<void>;
	getAvailableAgents: () => AgentDisplayInfo[];
	updateSessionFromLoad: (
		sessionId: string,
		modes?: SessionModeState,
		configOptions?: SessionConfigOption[],
	) => Promise<void>;

	// Config
	setMode: (modeId: string) => Promise<void>;
	setConfigOption: (configId: string, value: string) => Promise<void>;

	/** Handle session-level updates (commands, mode, config, usage, error) */
	handleSessionUpdate: (update: SessionUpdate) => void;
}

// ============================================================================
// Hook Implementation
// ============================================================================

export function useAgentSession(
	agentClient: AcpClient,
	settingsAccess: ISettingsAccess,
	workingDirectory: string,
	setErrorInfo: (error: ErrorInfo | null, agentId?: string) => void,
	initialAgentId?: string,
	adoptedSession?: ChatSession | null,
): UseAgentSessionReturn {
	// ============================================================
	// Session State
	// ============================================================

	const initialSettings = settingsAccess.getSnapshot();
	const effectiveInitialAgentId =
		initialAgentId || getDefaultAgentId(initialSettings);
	const initialAgent = getCurrentAgent(
		initialSettings,
		effectiveInitialAgentId,
	);

	const [session, setSession] = useState<ChatSession>(() =>
		adoptedSession
			? adoptedSession
			: createInitialSession(
					effectiveInitialAgentId,
					initialAgent.displayName,
					workingDirectory,
				),
	);

	const isReady = session.state === "ready";

	// Ref for accessing latest session in callbacks without deps
	const sessionRef = useRef(session);
	sessionRef.current = session;

	// Generation counter for createSession: a run superseded by a newer call
	// must not paint its late result — success or failure — over the newer
	// attempt (mirrors useAgentMessages' generationRef, #200). Without this,
	// the superseded run's rejection ("ACP connection closed" after its
	// process is killed by the newer initialize) lands AFTER the newer run
	// cleared errorInfo, leaving a stale error banner over a working session.
	const createGenerationRef = useRef(0);

	// ============================================================
	// Session Update Handler (session-level only)
	// ============================================================

	const handleSessionUpdate = useCallback(
		(update: SessionUpdate) => {
			switch (update.type) {
				case "available_commands_update":
					setSession((prev) => ({
						...prev,
						availableCommands: update.commands,
					}));
					break;
				case "current_mode_update":
					setSession((prev) => {
						if (!prev.modes) return prev;
						return {
							...prev,
							modes: {
								...prev.modes,
								currentModeId: update.currentModeId,
							},
						};
					});
					break;
				case "config_option_update":
					setSession((prev) => ({
						...prev,
						configOptions: update.configOptions,
					}));
					break;
				case "usage_update":
					setSession((prev) => ({
						...prev,
						usage: {
							used: update.used,
							size: update.size,
							cost: update.cost ?? undefined,
						},
					}));
					break;
				case "process_error":
					setSession((prev) => ({ ...prev, state: "error" }));
					{
						const settings = settingsAccess.getSnapshot();
						const endpoint = isAntigravityAgent(
							update.error.agentId,
						)
							? resolveAntigravityEndpoint(
									settings.presetAgents.antigravity?.command,
								)
							: "";
						const errorInfo = isAntigravityAgent(
							update.error.agentId,
						)
							? mapAntigravityProcessError(update.error, endpoint)
							: {
									title: update.error.title || "Agent Error",
									message:
										update.error.message ||
										"An error occurred",
									suggestion: update.error.suggestion,
									link: update.error.link,
								};
						setErrorInfo(errorInfo, update.error.agentId);
					}
					break;
			}
		},
		[setErrorInfo, settingsAccess],
	);

	// ============================================================
	// Session Lifecycle
	// ============================================================

	const createSession = useCallback(
		async (overrideAgentId?: string, overrideCwd?: string) => {
			const generation = ++createGenerationRef.current;
			const effectiveCwd = overrideCwd || workingDirectory;
			const settings = settingsAccess.getSnapshot();
			const agentId = overrideAgentId || getDefaultAgentId(settings);
			const currentAgent = getCurrentAgent(settings, agentId);

			setSession((prev) => ({
				...prev,
				sessionId: null,
				state: "initializing",
				agentId: agentId,
				agentDisplayName: currentAgent.displayName,
				authMethods: [],
				availableCommands: undefined,
				modes: undefined,
				configOptions: undefined,
				usage: undefined,
				promptCapabilities: prev.promptCapabilities,
				agentCapabilities: prev.agentCapabilities,
				agentInfo: prev.agentInfo,
				createdAt: new Date(),
				lastActivityAt: new Date(),
			}));
			setErrorInfo(null);

			try {
				const agentSettings = findAgentSettings(settings, agentId);

				if (!agentSettings) {
					setSession((prev) => ({ ...prev, state: "error" }));
					setErrorInfo(
						{
							title: "Agent Not Found",
							message: `Agent with ID "${agentId}" not found in settings`,
							suggestion:
								"Please check your agent configuration in settings.",
						},
						agentId,
					);
					return;
				}

				const resolvedCommand = await resolveHarnessSpawnCommand(
					agentId,
					agentSettings.command,
				);
				const resolvedArgs = resolveHarnessSpawnArgs(
					agentId,
					resolvedCommand,
					agentSettings.args,
				);
				const agentConfig = buildAgentConfigWithApiKey(
					{
						...agentSettings,
						command: resolvedCommand,
						args: resolvedArgs,
					},
					agentId,
					effectiveCwd,
				);

				const useG1Credits =
					agentId === ANTIGRAVITY_PRESET_ID
						? settings.presetAgents[ANTIGRAVITY_PRESET_ID]
								?.useG1Credits
						: undefined;
				if (typeof useG1Credits === "boolean") {
					try {
						await syncAntigravityUseG1Credits(useG1Credits);
					} catch (syncError) {
						getLogger().warn(
							"[Antigravity] Failed to sync useG1Credits:",
							syncError,
						);
					}
				}

				const initResult =
					!agentClient.isInitialized() ||
					agentClient.getCurrentAgentId() !== agentId
						? await agentClient.initialize(agentConfig)
						: null;

				const sessionResult = await openHarnessSession(
					agentId,
					effectiveCwd,
					agentClient,
					{
						command: agentConfig.command,
						args: agentConfig.args,
						wslMode: settings.windowsWslMode,
						env: buildHarnessSessionOpenEnv(
							agentConfig,
							(secretId) =>
								agentClient.resolvePresetSecret(secretId),
						),
					},
				);

				// Pre-compute restored modes/configOptions BEFORE
				// marking state as "ready" to avoid a UI race: without this,
				// the dropdowns briefly show the agent's default values and
				// a message sent during the window hits the agent in the
				// wrong mode. With this, the first render after session
				// creation already shows the user's saved selection.
				let finalModes = sessionResult.modes;
				let finalConfigOptions = sessionResult.configOptions;

				if (sessionResult.configOptions && sessionResult.sessionId) {
					const cached = extractCachedPinnableOptions(
						sessionResult.configOptions,
					);
					if (
						cached.length > 0 &&
						!cachedOptionsEqual(
							settings.cachedConfigOptionChoices?.[agentId],
							cached,
						)
					) {
						void settingsAccess.updateSettings({
							cachedConfigOptionChoices: {
								...(settings.cachedConfigOptionChoices ?? {}),
								[agentId]: cached,
							},
						});
					}
					const plan = buildSessionModelRestorePlan({
						pinned: settings.pinnedModelDefaults?.[agentId],
						lastUsedModel: settings.lastUsedModels[agentId],
						lastUsedConfigOptions:
							settings.lastUsedConfigOptions[agentId],
					});
					let configOptions = sessionResult.configOptions;
					configOptions = await restoreSavedConfigOptions(
						agentClient,
						sessionResult.sessionId,
						configOptions,
						plan.configOptions,
					);
					configOptions = await tryRestoreConfigOption(
						agentClient,
						sessionResult.sessionId,
						configOptions,
						"model",
						plan.model,
					);
					configOptions = await tryRestoreConfigOption(
						agentClient,
						sessionResult.sessionId,
						configOptions,
						"mode",
						settings.lastUsedModes[agentId],
					);
					finalConfigOptions = configOptions;
				} else if (sessionResult.sessionId) {
					const restored = await restoreLegacyConfig(
						agentClient,
						sessionResult,
						settings.lastUsedModes[agentId],
					);
					finalModes = restored.modes;
				}

				// Superseded by a newer createSession — its state is already
				// authoritative; discard this run's result.
				if (generation !== createGenerationRef.current) {
					return;
				}
				setSession((prev) => ({
					...prev,
					sessionId: sessionResult.sessionId,
					state: "ready",
					authMethods: initResult?.authMethods ?? [],
					modes: finalModes,
					configOptions: finalConfigOptions,
					promptCapabilities: initResult
						? initResult.promptCapabilities
						: prev.promptCapabilities,
					agentCapabilities: initResult
						? initResult.agentCapabilities
						: prev.agentCapabilities,
					agentInfo: initResult
						? initResult.agentInfo
						: prev.agentInfo,
					lastActivityAt: new Date(),
				}));
			} catch (error) {
				if (generation !== createGenerationRef.current) {
					return;
				}
				setSession((prev) => ({ ...prev, state: "error" }));
				const agentSettings = findAgentSettings(
					settingsAccess.getSnapshot(),
					agentId,
				);
				const message = extractErrorMessage(error);
				const cursorEnriched = enrichCursorErrorInfo(
					agentId,
					{
						title: "Session Creation Failed",
						message: `Failed to create new session: ${message}`,
						suggestion:
							"Please check the agent configuration and try again.",
					},
					{
						command: agentSettings?.command.trim() || "agent",
						args: agentSettings?.args ?? ["acp"],
						endpoint: resolveCursorEndpoint(
							agentSettings?.args ?? ["acp"],
						),
						errorMessage: message,
						acpErrorCode: extractErrorCode(error),
					},
				);
				const endpoint = isAntigravityAgent(agentId)
					? resolveAntigravityEndpoint(agentSettings?.command)
					: "";
				setErrorInfo(
					enrichAntigravityErrorInfo(
						agentId,
						endpoint,
						cursorEnriched,
					),
					agentId,
				);
			}
		},
		[agentClient, settingsAccess, workingDirectory, setErrorInfo],
	);

	const restartSession = useCallback(
		async (newAgentId?: string, overrideCwd?: string) => {
			await createSession(newAgentId, overrideCwd);
		},
		[createSession],
	);

	const closeSession = useCallback(async () => {
		const s = sessionRef.current;
		if (s.sessionId) {
			try {
				await agentClient.cancel(s.sessionId);
			} catch (error) {
				getLogger().warn("Failed to cancel session:", error);
			}
		}
		try {
			await agentClient.disconnect();
		} catch (error) {
			getLogger().warn("Failed to disconnect:", error);
		}
		setSession((prev) => ({
			...prev,
			sessionId: null,
			state: "disconnected",
		}));
	}, [agentClient]);

	const forceRestartAgent = useCallback(async () => {
		const currentAgentId = sessionRef.current.agentId;
		await agentClient.disconnect();
		await createSession(currentAgentId);
	}, [agentClient, createSession]);

	const cancelOperation = useCallback(async () => {
		const s = sessionRef.current;
		if (!s.sessionId) return;
		try {
			await agentClient.cancel(s.sessionId);
			setSession((prev) => ({ ...prev, state: "ready" }));
		} catch (error) {
			getLogger().warn("Failed to cancel operation:", error);
			setSession((prev) => ({ ...prev, state: "ready" }));
		}
	}, [agentClient]);

	const getAvailableAgents = useCallback(() => {
		const settings = settingsAccess.getSnapshot();
		return getAvailableAgentsFromSettings(settings);
	}, [settingsAccess]);

	const updateSessionFromLoad = useCallback(
		async (
			sessionId: string,
			modes?: SessionModeState,
			configOptions?: SessionConfigOption[],
		) => {
			// Pre-compute restored config BEFORE marking ready to avoid a UI
			// race where the dropdowns briefly show the agent's current values
			// before the user's saved selection is re-applied. See the matching
			// refactor in createSession for the rationale.
			const s = sessionRef.current;
			const settings = settingsAccess.getSnapshot();
			const agentId = s.agentId;

			let finalModes = modes;
			let finalConfigOptions = configOptions;

			if (configOptions && sessionId) {
				const cached = extractCachedPinnableOptions(configOptions);
				if (
					cached.length > 0 &&
					!cachedOptionsEqual(
						settings.cachedConfigOptionChoices?.[agentId],
						cached,
					)
				) {
					void settingsAccess.updateSettings({
						cachedConfigOptionChoices: {
							...(settings.cachedConfigOptionChoices ?? {}),
							[agentId]: cached,
						},
					});
				}
				const sessionMeta = settings.savedSessions?.find(
					(item) => item.sessionId === sessionId,
				);
				const plan = buildSessionModelRestorePlan({
					pinned: settings.pinnedModelDefaults?.[agentId],
					lastUsedModel: settings.lastUsedModels[agentId],
					lastUsedConfigOptions:
						settings.lastUsedConfigOptions[agentId],
					sessionMeta,
				});
				let restored = configOptions;
				restored = await restoreSavedConfigOptions(
					agentClient,
					sessionId,
					restored,
					plan.configOptions,
				);
				restored = await tryRestoreConfigOption(
					agentClient,
					sessionId,
					restored,
					"model",
					plan.model,
				);
				restored = await tryRestoreConfigOption(
					agentClient,
					sessionId,
					restored,
					"mode",
					settings.lastUsedModes[agentId],
				);
				finalConfigOptions = restored;
			} else if (sessionId && modes) {
				const restored = await restoreLegacyConfig(
					agentClient,
					{ sessionId, modes, configOptions: undefined },
					settings.lastUsedModes[agentId],
				);
				finalModes = restored.modes;
			}

			setSession((prev) => ({
				...prev,
				sessionId,
				state: "ready",
				modes: finalModes ?? prev.modes,
				configOptions: finalConfigOptions ?? prev.configOptions,
				lastActivityAt: new Date(),
			}));
		},
		[agentClient, settingsAccess],
	);

	// ============================================================
	// Config (including legacy)
	// ============================================================

	const setLegacyConfigValue = useCallback(
		async (value: string) => {
			const s = sessionRef.current;
			if (!s.sessionId) {
				getLogger().debug("Cannot set mode: no active session");
				return;
			}

			const previousValue = s.modes?.currentModeId;

			setSession((prev) => applyLegacyValue(prev, value));

			try {
				await agentClient.setSessionMode(s.sessionId, value);

				if (s.agentId) {
					const currentSettings = settingsAccess.getSnapshot();
					void settingsAccess.updateSettings({
						lastUsedModes: {
							...currentSettings.lastUsedModes,
							[s.agentId]: value,
						},
					});
				}
			} catch (error) {
				getLogger().error("Failed to set mode:", error);
				if (previousValue) {
					setSession((prev) => applyLegacyValue(prev, previousValue));
				}
			}
		},
		[agentClient, settingsAccess],
	);

	const setMode = useCallback(
		(modeId: string) => setLegacyConfigValue(modeId),
		[setLegacyConfigValue],
	);

	const setConfigOption = useCallback(
		async (configId: string, value: string) => {
			const s = sessionRef.current;
			if (!s.sessionId) {
				getLogger().debug(
					"Cannot set config option: no active session",
				);
				return;
			}

			const previousConfigOptions = s.configOptions;

			setSession((prev) => {
				if (!prev.configOptions) return prev;
				return {
					...prev,
					configOptions: prev.configOptions.map((opt) =>
						opt.id === configId && opt.type === "select"
							? { ...opt, currentValue: value }
							: opt,
					),
				};
			});

			try {
				const updatedOptions = await agentClient.setSessionConfigOption(
					s.sessionId,
					configId,
					value,
				);
				setSession((prev) => ({
					...prev,
					configOptions: updatedOptions,
				}));

				const changedOption = updatedOptions.find(
					(o) => o.id === configId,
				);
				if (changedOption && s.agentId) {
					const currentSettings = settingsAccess.getSnapshot();
					const pinned =
						currentSettings.pinnedModelDefaults?.[s.agentId];
					const allowLastUsed = shouldUpdateLastUsedForOption(
						pinned,
						changedOption,
					);
					const patch: Partial<typeof currentSettings> = {};

					// Cache latest model/effort choices for Settings dropdowns
					const cached = extractCachedPinnableOptions(updatedOptions);
					if (
						cached.length > 0 &&
						!cachedOptionsEqual(
							currentSettings.cachedConfigOptionChoices?.[
								s.agentId
							],
							cached,
						)
					) {
						patch.cachedConfigOptionChoices = {
							...(currentSettings.cachedConfigOptionChoices ??
								{}),
							[s.agentId]: cached,
						};
					}

					// Persist per-session override for resume when model/effort changes
					if (
						isModelConfigOption(changedOption) ||
						isEffortConfigOption(changedOption)
					) {
						const idx = (
							currentSettings.savedSessions ?? []
						).findIndex((item) => item.sessionId === s.sessionId);
						if (idx !== -1) {
							const nextSaved = [
								...currentSettings.savedSessions,
							];
							const existing = nextSaved[idx];
							if (isModelConfigOption(changedOption)) {
								nextSaved[idx] = {
									...existing,
									modelId: value,
								};
							} else {
								nextSaved[idx] = {
									...existing,
									effortOptions: {
										...(existing.effortOptions ?? {}),
										[configId]: value,
									},
								};
							}
							patch.savedSessions = nextSaved;
						}
					}

					if (changedOption.category === "model") {
						if (allowLastUsed) {
							patch.lastUsedModels = {
								...currentSettings.lastUsedModels,
								[s.agentId]: value,
							};
						}
					} else if (changedOption.category === "mode") {
						patch.lastUsedModes = {
							...currentSettings.lastUsedModes,
							[s.agentId]: value,
						};
					} else if (
						configId !== "__proto__" &&
						configId !== "constructor"
					) {
						if (allowLastUsed) {
							const allOptions =
								currentSettings.lastUsedConfigOptions;
							const agentOptions = allOptions[s.agentId] ?? {};
							patch.lastUsedConfigOptions = {
								...allOptions,
								[s.agentId]: {
									...agentOptions,
									[configId]: value,
								},
							};
						}
					}

					if (Object.keys(patch).length > 0) {
						void settingsAccess.updateSettings(patch);
					}
				}
			} catch (error) {
				getLogger().error("Failed to set config option:", error);
				if (previousConfigOptions) {
					setSession((prev) => ({
						...prev,
						configOptions: previousConfigOptions,
					}));
				}
			}
		},
		[agentClient, settingsAccess],
	);

	// ============================================================
	// Return
	// ============================================================

	return {
		session,
		isReady,
		createSession,
		restartSession,
		closeSession,
		forceRestartAgent,
		cancelOperation,
		getAvailableAgents,
		updateSessionFromLoad,
		setMode,
		setConfigOption,
		handleSessionUpdate,
	};
}
