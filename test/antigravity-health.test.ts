import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, writeFile, chmod, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { checkAntigravityHealth } from "../src/harnesses/antigravity/health";

describe("checkAntigravityHealth (unified agy CLI happy path)", () => {
	const originalEnv = { ...process.env };
	let tempDir: string;

	beforeEach(async () => {
		tempDir = await mkdtemp(join(tmpdir(), "agy-health-"));
		delete process.env.AGY_ACP_BIN;
		delete process.env.GEMINI_API_KEY;
	});

	afterEach(async () => {
		process.env = { ...originalEnv };
		vi.restoreAllMocks();
		await rm(tempDir, { recursive: true, force: true });
	});

	it("reports only cli, auth, and endpoint checks (no legacy localharness check)", async () => {
		const fakeAgy = join(tempDir, "agy");
		await writeFile(fakeAgy, "#!/bin/sh\necho ok\n");
		await chmod(fakeAgy, 0o755);

		const report = await checkAntigravityHealth(fakeAgy, {
			env: { GEMINI_API_KEY: "test-key" },
		});

		expect(report.checks.map((c) => c.id)).toEqual([
			"cli",
			"auth",
			"endpoint",
		]);
		expect(report.checks.find((c) => c.id === "cli")?.status).toBe("ok");
		expect(report.checks.find((c) => c.id === "endpoint")?.detail).toBe(
			`Spawn command: ${fakeAgy} acp --process-per-session`,
		);
		expect(report.checks.find((c) => c.id === "auth")?.status).toBe("ok");
		expect(report.endpoint).toBe(`${fakeAgy} acp --process-per-session`);
	});

	it("reports errors when an explicit path is missing", async () => {
		const missing = join(tempDir, "missing-agy");
		const report = await checkAntigravityHealth(missing, {
			env: { GEMINI_API_KEY: "test-key" },
		});

		expect(report.overall).toBe("error");
		expect(report.checks.find((c) => c.id === "cli")?.status).toBe("error");
		expect(report.checks.find((c) => c.id === "endpoint")?.status).toBe(
			"error",
		);
	});
});
