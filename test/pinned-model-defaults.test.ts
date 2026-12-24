import { describe, it, expect } from "vitest";
import type { SessionConfigOption } from "../src/types/session";
import {
	buildSessionModelRestorePlan,
	cachedOptionsEqual,
	doesSessionMatchPinnedDefault,
	extractCachedPinnableOptions,
	extractPinnableDefaults,
	getPinnedValueForOption,
	hasPinnableConfigOptions,
	hasPinnedModelDefault,
	isEffortConfigOption,
	isModelConfigOption,
	shouldUpdateLastUsedForOption,
	togglePinnedOptionValue,
} from "../src/services/pinned-model-defaults";

const modelOpt: SessionConfigOption = {
	id: "model",
	name: "Model",
	category: "model",
	type: "select",
	currentValue: "gemini-4-neon",
	options: [
		{ value: "gemini-4-neon", name: "Gemini 4 Neon" },
		{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
	],
};

const effortOpt: SessionConfigOption = {
	id: "thought_level",
	name: "Thinking Level",
	category: "thought_level",
	type: "select",
	currentValue: "high",
	options: [
		{ value: "low", name: "Low" },
		{ value: "high", name: "High" },
	],
};

const modeOpt: SessionConfigOption = {
	id: "mode",
	name: "Mode",
	category: "mode",
	type: "select",
	currentValue: "code",
	options: [
		{ value: "code", name: "Code" },
		{ value: "plan", name: "Plan" },
	],
};

describe("pinned-model-defaults", () => {
	it("identifies model and effort options while excluding mode", () => {
		expect(isModelConfigOption(modelOpt)).toBe(true);
		expect(isEffortConfigOption(effortOpt)).toBe(true);
		expect(isModelConfigOption(modeOpt)).toBe(false);
		expect(isEffortConfigOption(modeOpt)).toBe(false);
		expect(
			isEffortConfigOption({
				...effortOpt,
				category: undefined,
				id: "reasoning_effort",
				name: "Reasoning Effort",
			}),
		).toBe(true);
		expect(hasPinnableConfigOptions([modeOpt])).toBe(false);
		expect(hasPinnableConfigOptions([modeOpt, modelOpt])).toBe(true);
	});

	it("extracts model + effort snapshot without mode", () => {
		expect(extractPinnableDefaults([modelOpt, effortOpt, modeOpt])).toEqual(
			{
				model: "gemini-4-neon",
				effort: { thought_level: "high" },
			},
		);
		expect(extractPinnableDefaults([modeOpt])).toBeNull();
	});

	it("matches pinned defaults accurately", () => {
		const pinned = {
			model: "gemini-4-neon",
			effort: { thought_level: "high" },
		};
		expect(
			doesSessionMatchPinnedDefault([modelOpt, effortOpt, modeOpt], pinned),
		).toBe(true);
		expect(
			doesSessionMatchPinnedDefault(
				[{ ...modelOpt, currentValue: "gemini-4-hydrogen" }, effortOpt],
				pinned,
			),
		).toBe(false);
		expect(
			doesSessionMatchPinnedDefault(
				[modelOpt, { ...effortOpt, currentValue: "low" }],
				pinned,
			),
		).toBe(false);
		expect(doesSessionMatchPinnedDefault([modelOpt], undefined)).toBe(
			false,
		);
		expect(hasPinnedModelDefault(undefined)).toBe(false);
		expect(hasPinnedModelDefault({})).toBe(false);
		expect(hasPinnedModelDefault(pinned)).toBe(true);
	});

	it("caches flat model and effort options and compares equality", () => {
		const cached = extractCachedPinnableOptions([
			modelOpt,
			effortOpt,
			modeOpt,
		]);
		expect(cached).toEqual([
			{
				id: "model",
				name: "Model",
				category: "model",
				options: [
					{ value: "gemini-4-neon", label: "Gemini 4 Neon" },
					{ value: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
				],
			},
			{
				id: "thought_level",
				name: "Thinking Level",
				category: "thought_level",
				options: [
					{ value: "low", label: "Low" },
					{ value: "high", label: "High" },
				],
			},
		]);
		expect(cachedOptionsEqual(cached, [...cached])).toBe(true);
		expect(cachedOptionsEqual(cached, [cached[0]])).toBe(false);
	});

	it("prevents updating lastUsed* for pinned fields while allowing unpinned fields", () => {
		const pinned = {
			model: "gemini-4-neon",
			effort: { thought_level: "high" },
		};
		expect(shouldUpdateLastUsedForOption(pinned, modelOpt)).toBe(false);
		expect(shouldUpdateLastUsedForOption(pinned, effortOpt)).toBe(false);
		expect(shouldUpdateLastUsedForOption(pinned, modeOpt)).toBe(true);
		expect(shouldUpdateLastUsedForOption(undefined, modelOpt)).toBe(true);
	});

	it("resolves restore precedence: sessionMeta > pinned > lastUsed", () => {
		expect(
			buildSessionModelRestorePlan({
				lastUsedModel: "last-model",
				lastUsedConfigOptions: { thought_level: "low", other: "x" },
			}),
		).toEqual({
			model: "last-model",
			configOptions: { thought_level: "low", other: "x" },
		});

		expect(
			buildSessionModelRestorePlan({
				pinned: {
					model: "pinned-model",
					effort: { thought_level: "high" },
				},
				lastUsedModel: "last-model",
				lastUsedConfigOptions: { thought_level: "low", other: "x" },
			}),
		).toEqual({
			model: "pinned-model",
			configOptions: { thought_level: "high", other: "x" },
		});

		expect(
			buildSessionModelRestorePlan({
				pinned: {
					model: "pinned-model",
					effort: { thought_level: "high" },
				},
				lastUsedModel: "last-model",
				lastUsedConfigOptions: { thought_level: "low", other: "x" },
				sessionMeta: {
					modelId: "session-model",
					effortOptions: { thought_level: "low" },
				},
			}),
		).toEqual({
			model: "session-model",
			configOptions: { thought_level: "low", other: "x" },
		});
	});

	it("gets and toggles model and effort pins independently", () => {
		expect(getPinnedValueForOption(undefined, modelOpt)).toBeUndefined();

		const afterModelPin = togglePinnedOptionValue(
			undefined,
			modelOpt,
			"gemini-4-neon",
		);
		expect(afterModelPin).toEqual({ model: "gemini-4-neon" });
		expect(getPinnedValueForOption(afterModelPin, modelOpt)).toBe(
			"gemini-4-neon",
		);
		expect(
			getPinnedValueForOption(afterModelPin, effortOpt),
		).toBeUndefined();

		const afterEffortPin = togglePinnedOptionValue(
			afterModelPin,
			effortOpt,
			"high",
		);
		expect(afterEffortPin).toEqual({
			model: "gemini-4-neon",
			effort: { thought_level: "high" },
		});
		expect(getPinnedValueForOption(afterEffortPin, effortOpt)).toBe("high");

		// Replace pinned effort without touching pinned model
		const afterEffortReplace = togglePinnedOptionValue(
			afterEffortPin,
			effortOpt,
			"low",
		);
		expect(afterEffortReplace).toEqual({
			model: "gemini-4-neon",
			effort: { thought_level: "low" },
		});

		// Unpin model while keeping pinned effort
		const afterModelUnpin = togglePinnedOptionValue(
			afterEffortReplace,
			modelOpt,
			"gemini-4-neon",
		);
		expect(afterModelUnpin).toEqual({
			effort: { thought_level: "low" },
		});

		// Unpinning the last remaining field returns undefined
		expect(
			togglePinnedOptionValue(afterModelUnpin, effortOpt, "low"),
		).toBeUndefined();

		// Mode is ignored and preserves existing pins
		expect(togglePinnedOptionValue(afterModelPin, modeOpt, "plan")).toEqual(
			afterModelPin,
		);
	});
});
