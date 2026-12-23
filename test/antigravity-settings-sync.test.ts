import { describe, expect, it, vi } from "vitest";
import {
	syncAntigravityUseG1Credits,
	type AntigravitySettingsSyncIo,
} from "../src/harnesses/antigravity/settings-sync";
import { normalizePresetAgents } from "../src/services/settings-normalizer";
import { PRESET_AGENTS } from "../src/services/preset-agents";

function makeIo(files: Record<string, string>): AntigravitySettingsSyncIo & {
	writeText: ReturnType<typeof vi.fn>;
} {
	return {
		fileExists: vi.fn(async (path: string) => path in files),
		readText: vi.fn(async (path: string) => files[path]),
		writeText: vi.fn(async (path: string, content: string) => {
			files[path] = content;
		}),
	};
}

const TEST_PATH = "/home/user/.gemini/antigravity-acp/settings.json";

describe("syncAntigravityUseG1Credits", () => {
	it("merges useG1Credits: true while preserving existing keys", async () => {
		const files = {
			[TEST_PATH]: JSON.stringify({ auth: { type: "oauth-personal" } }),
		};
		const io = makeIo(files);

		const result = await syncAntigravityUseG1Credits(true, io, TEST_PATH);

		expect(result).toBe("updated");
		expect(JSON.parse(files[TEST_PATH])).toEqual({
			auth: { type: "oauth-personal" },
			useG1Credits: true,
		});
		expect(io.writeText).toHaveBeenCalledTimes(1);
	});

	it("updates useG1Credits to false when disabled", async () => {
		const files = {
			[TEST_PATH]: JSON.stringify({
				auth: { type: "oauth-personal" },
				useG1Credits: true,
			}),
		};
		const io = makeIo(files);

		const result = await syncAntigravityUseG1Credits(false, io, TEST_PATH);

		expect(result).toBe("updated");
		expect(JSON.parse(files[TEST_PATH])).toEqual({
			auth: { type: "oauth-personal" },
			useG1Credits: false,
		});
	});

	it("skips writing when value already matches", async () => {
		const files = {
			[TEST_PATH]: JSON.stringify({
				auth: { type: "oauth-personal" },
				useG1Credits: true,
			}),
		};
		const io = makeIo(files);

		const result = await syncAntigravityUseG1Credits(true, io, TEST_PATH);

		expect(result).toBe("unchanged");
		expect(io.writeText).not.toHaveBeenCalled();
	});

	it("returns missing and does not create a stub file when absent", async () => {
		const files: Record<string, string> = {};
		const io = makeIo(files);

		const result = await syncAntigravityUseG1Credits(true, io, TEST_PATH);

		expect(result).toBe("missing");
		expect(io.writeText).not.toHaveBeenCalled();
		expect(files[TEST_PATH]).toBeUndefined();
	});

	it("returns invalid and does not overwrite malformed JSON", async () => {
		const files = { [TEST_PATH]: "{not json" };
		const io = makeIo(files);

		const result = await syncAntigravityUseG1Credits(true, io, TEST_PATH);

		expect(result).toBe("invalid");
		expect(io.writeText).not.toHaveBeenCalled();
		expect(files[TEST_PATH]).toBe("{not json");
	});
});

describe("normalizePresetAgents useG1Credits", () => {
	const noopMigrate = ({ current }: { current: string }) => current;

	it("preserves boolean useG1Credits", () => {
		const enabled = normalizePresetAgents(
			{ presetAgents: { antigravity: { useG1Credits: true } } },
			PRESET_AGENTS,
			noopMigrate,
		);
		const disabled = normalizePresetAgents(
			{ presetAgents: { antigravity: { useG1Credits: false } } },
			PRESET_AGENTS,
			noopMigrate,
		);

		expect(enabled.antigravity.useG1Credits).toBe(true);
		expect(disabled.antigravity.useG1Credits).toBe(false);
	});

	it("omits non-boolean or missing useG1Credits", () => {
		const normalized = normalizePresetAgents(
			{ presetAgents: { antigravity: { useG1Credits: "yes" } } },
			PRESET_AGENTS,
			noopMigrate,
		);

		expect(normalized.antigravity.useG1Credits).toBeUndefined();
		expect("useG1Credits" in normalized.antigravity).toBe(false);
	});
});
