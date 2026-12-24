/**
 * Pure helpers for pinned default model & effort/thought-level per harness.
 *
 * Design:
 * - Users can pin a harness's current model + effort/thought-level as its
 *   default for new chats. Mode stays on its existing lastUsedModes behavior.
 * - While a field is pinned, changing it mid-chat affects only the active
 *   session (and is recorded in SavedSessionInfo for resume) — it does not
 *   overwrite the pin or the unpinned lastUsed* fallback.
 * - Last-advertised model/effort select options are cached per harness so
 *   Settings can show dropdowns even when no chat is open.
 */

import {
	flattenConfigSelectOptions,
	type SavedSessionInfo,
	type SessionConfigOption,
	type SessionConfigSelectGroup,
} from "../types/session";

export interface PinnedModelDefault {
	model?: string;
	/** Effort / thought-level option id → value */
	effort?: Record<string, string>;
}

export interface CachedSelectOptionChoice {
	value: string;
	label: string;
}

export interface CachedConfigOption {
	id: string;
	name: string;
	category?: string;
	options: CachedSelectOptionChoice[];
}

const EFFORT_PATTERN = /effort|thought|thinking|reasoning/i;

export function isModelConfigOption(option: SessionConfigOption): boolean {
	return option.type === "select" && option.category === "model";
}

export function isEffortConfigOption(option: SessionConfigOption): boolean {
	if (option.type !== "select") return false;
	if (option.category === "model" || option.category === "mode") {
		return false;
	}
	if (option.category === "thought_level") return true;
	return EFFORT_PATTERN.test(option.id) || EFFORT_PATTERN.test(option.name);
}

/** Return true if a session advertises at least one pinnable model or effort select option. */
export function hasPinnableConfigOptions(
	configOptions: SessionConfigOption[] | undefined,
): boolean {
	if (!configOptions) return false;
	return configOptions.some(
		(o) => isModelConfigOption(o) || isEffortConfigOption(o),
	);
}

/** Snapshot current model + effort values from live configOptions. */
export function extractPinnableDefaults(
	configOptions: SessionConfigOption[] | undefined,
): PinnedModelDefault | null {
	if (!configOptions) return null;

	let model: string | undefined;
	const effort: Record<string, string> = {};

	for (const option of configOptions) {
		if (option.type !== "select" || !option.currentValue) continue;
		if (isModelConfigOption(option)) {
			model = option.currentValue;
		} else if (isEffortConfigOption(option)) {
			effort[option.id] = option.currentValue;
		}
	}

	const hasEffort = Object.keys(effort).length > 0;
	if (!model && !hasEffort) return null;

	const result: PinnedModelDefault = {};
	if (model) result.model = model;
	if (hasEffort) result.effort = effort;
	return result;
}

/** Return true when pinned has at least one value and every pinned value matches the session. */
export function doesSessionMatchPinnedDefault(
	configOptions: SessionConfigOption[] | undefined,
	pinned: PinnedModelDefault | undefined,
): boolean {
	if (!configOptions || !pinned) return false;

	const pinnedEffortEntries = Object.entries(pinned.effort ?? {});
	if (!pinned.model && pinnedEffortEntries.length === 0) return false;

	if (pinned.model) {
		const modelOpt = configOptions.find(isModelConfigOption);
		if (!modelOpt || modelOpt.currentValue !== pinned.model) {
			return false;
		}
	}

	for (const [id, value] of pinnedEffortEntries) {
		const opt = configOptions.find(
			(o) => o.type === "select" && o.id === id,
		);
		if (!opt || opt.currentValue !== value) {
			return false;
		}
	}

	return true;
}

/** Extract compact cached select choices for model & effort options. */
export function extractCachedPinnableOptions(
	configOptions: SessionConfigOption[] | undefined,
): CachedConfigOption[] {
	if (!configOptions) return [];

	const cached: CachedConfigOption[] = [];
	for (const option of configOptions) {
		if (
			option.type !== "select" ||
			(!isModelConfigOption(option) && !isEffortConfigOption(option))
		) {
			continue;
		}

		const isGrouped =
			option.options.length > 0 && "group" in option.options[0];
		const choices: CachedSelectOptionChoice[] = [];
		if (isGrouped) {
			for (const group of option.options as SessionConfigSelectGroup[]) {
				for (const opt of group.options) {
					choices.push({
						value: opt.value,
						label: `${group.name} / ${opt.name}`,
					});
				}
			}
		} else {
			for (const opt of flattenConfigSelectOptions(option.options)) {
				choices.push({ value: opt.value, label: opt.name });
			}
		}

		if (choices.length > 0) {
			cached.push({
				id: option.id,
				name: option.name,
				category: option.category ?? undefined,
				options: choices,
			});
		}
	}
	return cached;
}

export function cachedOptionsEqual(
	a: CachedConfigOption[] | undefined,
	b: CachedConfigOption[],
): boolean {
	if (!a) return b.length === 0;
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		const left = a[i];
		const right = b[i];
		if (
			left.id !== right.id ||
			left.name !== right.name ||
			left.category !== right.category ||
			left.options.length !== right.options.length
		) {
			return false;
		}
		for (let j = 0; j < left.options.length; j++) {
			if (
				left.options[j].value !== right.options[j].value ||
				left.options[j].label !== right.options[j].label
			) {
				return false;
			}
		}
	}
	return true;
}

export function hasPinnedModelDefault(
	pinned: PinnedModelDefault | undefined,
): boolean {
	if (!pinned) return false;
	return Boolean(
		pinned.model ||
			(pinned.effort && Object.keys(pinned.effort).length > 0),
	);
}

/** Return the pinned value for a single model or effort config option, if any. */
export function getPinnedValueForOption(
	pinned: PinnedModelDefault | undefined,
	option: SessionConfigOption,
): string | undefined {
	if (!pinned) return undefined;
	if (isModelConfigOption(option)) {
		return pinned.model;
	}
	if (isEffortConfigOption(option)) {
		return pinned.effort?.[option.id];
	}
	return undefined;
}

/**
 * Toggle a single option value as pinned default without affecting other fields.
 * Returns undefined when the resulting pin object is empty (caller should delete the key).
 */
export function togglePinnedOptionValue(
	pinned: PinnedModelDefault | undefined,
	option: SessionConfigOption,
	value: string,
): PinnedModelDefault | undefined {
	const next: PinnedModelDefault = {};
	if (pinned?.model) {
		next.model = pinned.model;
	}
	const nextEffort = pinned?.effort ? { ...pinned.effort } : {};

	if (isModelConfigOption(option)) {
		if (next.model === value) {
			delete next.model;
		} else {
			next.model = value;
		}
	} else if (isEffortConfigOption(option)) {
		if (nextEffort[option.id] === value) {
			delete nextEffort[option.id];
		} else {
			nextEffort[option.id] = value;
		}
	} else {
		return hasPinnedModelDefault(pinned) ? { ...pinned } : undefined;
	}

	if (Object.keys(nextEffort).length > 0) {
		next.effort = nextEffort;
	}

	return hasPinnedModelDefault(next) ? next : undefined;
}

/**
 * Determine whether changing a config option mid-chat should update lastUsed*.
 * When the field is pinned for this harness, leave both the pin and lastUsed*
 * untouched (the override lives on the active session / SavedSessionInfo).
 */
export function shouldUpdateLastUsedForOption(
	pinned: PinnedModelDefault | undefined,
	option: SessionConfigOption,
): boolean {
	if (!pinned) return true;
	if (isModelConfigOption(option) && pinned.model) {
		return false;
	}
	if (isEffortConfigOption(option) && pinned.effort?.[option.id]) {
		return false;
	}
	return true;
}

export interface SessionModelRestorePlanInput {
	pinned?: PinnedModelDefault;
	lastUsedModel?: string;
	lastUsedConfigOptions?: Record<string, string>;
	sessionMeta?: Pick<SavedSessionInfo, "modelId" | "effortOptions">;
}

export interface SessionModelRestorePlan {
	model: string | undefined;
	configOptions: Record<string, string>;
}

/**
 * Compute target model + config options to restore on create or resume.
 * Precedence:
 * 1. Session's own saved modelId / effortOptions (when resuming)
 * 2. Harness's pinned default (model + effort)
 * 3. Harness's lastUsedModels / lastUsedConfigOptions fallback
 */
export function buildSessionModelRestorePlan(
	input: SessionModelRestorePlanInput,
): SessionModelRestorePlan {
	const model =
		input.sessionMeta?.modelId ?? input.pinned?.model ?? input.lastUsedModel;

	const configOptions: Record<string, string> = {
		...(input.lastUsedConfigOptions ?? {}),
		...(input.pinned?.effort ?? {}),
		...(input.sessionMeta?.effortOptions ?? {}),
	};

	return { model, configOptions };
}
