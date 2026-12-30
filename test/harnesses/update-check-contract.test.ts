import { describe, it, expect, beforeEach, vi } from "vitest";
import * as obsidian from "obsidian";
import { HARNESS_DEFINITIONS } from "../../src/harnesses";
import {
	checkAntigravityCliUpdate,
	checkCursorCliUpdate,
	checkNpmPackageUpdate,
	fetchLatestCursorVersion,
	isCursorVersionNewer,
	parseAntigravityLatestRelease,
	parseCursorVersion,
	resetHarnessUpdateCheckCaches,
} from "../../src/harnesses/shared/update-check";

const VALID_UPDATE_KINDS = new Set([
	"npm",
	"release-json",
	"install-script",
]);

describe("harness update check registry contract", () => {
	beforeEach(() => {
		resetHarnessUpdateCheckCaches();
		vi.restoreAllMocks();
	});

	for (const harness of HARNESS_DEFINITIONS) {
		describe(harness.preset.presetId, () => {
			it("declares a valid updateCheck strategy", () => {
				expect(
					harness.updateCheck,
					`Harness "${harness.preset.presetId}" must declare an updateCheck strategy`,
				).toBeDefined();
				expect(
					VALID_UPDATE_KINDS.has(harness.updateCheck?.kind ?? ""),
				).toBe(true);
				expect(
					harness.updateCheck?.installCommand?.trim().length ?? 0,
				).toBeGreaterThan(0);
				expect(typeof harness.updateCheck?.check).toBe("function");
			});
		});
	}

	it("returns a notification from each registered update-check kind when newer versions exist", async () => {
		vi.spyOn(obsidian, "requestUrl").mockImplementation(async (params) => {
			const url = typeof params === "string" ? params : params.url;
			if (url.includes("registry.npmjs.org")) {
				return { json: { version: "9.9.9" }, text: "" } as never;
			}
			if (url.includes("antigravity.google/api/releases.json")) {
				return {
					json: {
						latest: {
							cli: {
								version: "9.9.9",
								url: "/docs/changelog/?tab=cli#rel-cli-9.9.9",
							},
						},
					},
					text: "",
				} as never;
			}
			if (url.includes("cursor.com/install")) {
				return {
					json: {},
					text: "$downloadUrl = 'https://downloads.cursor.com/lab/2099.01.01-abcdef1/'",
				} as never;
			}
			throw new Error(`Unexpected URL in test: ${url}`);
		});

		const npmResult = await checkNpmPackageUpdate(
			"@agentclientprotocol/claude-agent-acp",
			"1.0.0",
		);
		expect(npmResult?.title).toBe("Agent Update Available");
		expect(npmResult?.suggestion).toBe(
			"npm install -g @agentclientprotocol/claude-agent-acp@latest",
		);

		const agyResult = await checkAntigravityCliUpdate({
			agentId: "antigravity",
			agentInfo: { name: "Antigravity ACP Server", version: "1.5.8" },
		});
		expect(agyResult?.title).toBe("Agent Update Available");
		expect(agyResult?.suggestion).toBe("agy update");
		expect(agyResult?.link?.url).toBe(
			"https://antigravity.google/docs/changelog/?tab=cli#rel-cli-9.9.9",
		);

		const cursorResult = await checkCursorCliUpdate(
			{ agentId: "cursor" },
			async () => "2026.11.13-eacade1",
			true,
		);
		expect(cursorResult?.title).toBe("Agent Update Available");
		expect(cursorResult?.suggestion).toBe("agent update");
	});
});

describe("update-check parsers and comparisons", () => {
	beforeEach(() => {
		resetHarnessUpdateCheckCaches();
		vi.restoreAllMocks();
	});

	it("parses valid Antigravity release payloads and rejects untrusted URLs", () => {
		expect(
			parseAntigravityLatestRelease({
				latest: {
					cli: {
						version: "v1.6.6",
						url: "/docs/changelog/?tab=cli#rel-cli-1.6.6",
					},
				},
			}),
		).toEqual({
			version: "1.6.6",
			changelogUrl:
				"https://antigravity.google/docs/changelog/?tab=cli#rel-cli-1.6.6",
		});

		expect(
			parseAntigravityLatestRelease({
				latest: {
					cli: {
						version: "1.6.6",
						url: "https://evil.example/changelog",
					},
				},
			}),
		).toEqual({ version: "1.6.6" });

		expect(
			parseAntigravityLatestRelease({
				latest: {
					cli: {
						version: "1.6.6",
						url: "javascript:alert(1)",
					},
				},
			}),
		).toEqual({ version: "1.6.6" });

		expect(parseAntigravityLatestRelease({})).toBeNull();
		expect(
			parseAntigravityLatestRelease({ latest: { cli: { version: "bad" } } }),
		).toBeNull();
	});

	it("parses Cursor versions from Windows and POSIX install scripts and compares dates safely", () => {
		expect(
			parseCursorVersion(
				"$downloadUrl = 'https://downloads.cursor.com/lab/2026.12.29-c9d2c23/'",
			),
		).toBe("2026.12.29-c9d2c23");

		expect(
			parseCursorVersion(
				'DOWNLOAD_URL="https://downloads.cursor.com/lab/2026.12.29-c9d2c23/darwin/arm64/agent-cli-package.tar.gz"',
			),
		).toBe("2026.12.29-c9d2c23");

		expect(parseCursorVersion("2026.11.13-eacade1\n")).toBe(
			"2026.11.13-eacade1",
		);
		expect(parseCursorVersion("no version here")).toBeNull();

		expect(
			isCursorVersionNewer("2026.11.13-eacade1", "2026.12.29-c9d2c23"),
		).toBe(true);
		expect(
			isCursorVersionNewer("2026.12.29-c9d2c23", "2026.12.29-c9d2c23"),
		).toBe(false);
		expect(
			isCursorVersionNewer("2026.12.29-c9d2c23", "2026.11.13-eacade1"),
		).toBe(false);
		expect(isCursorVersionNewer("unknown", "2026.12.29-c9d2c23")).toBe(
			false,
		);
	});

	it("sends non-browser User-Agent and text/plain Accept headers to cursor.com/install", async () => {
		const spy = vi.spyOn(obsidian, "requestUrl").mockResolvedValue({
			json: {},
			text: "$downloadUrl = 'https://downloads.cursor.com/lab/2026.12.29-c9d2c23/'",
		} as never);

		await expect(fetchLatestCursorVersion(true)).resolves.toBe(
			"2026.12.29-c9d2c23",
		);
		expect(spy).toHaveBeenCalledWith({
			url: "https://cursor.com/install?win32=true",
			headers: {
				"User-Agent": "WindowsPowerShell/5.1",
				Accept: "text/plain",
			},
		});

		await expect(fetchLatestCursorVersion(false)).resolves.toBe(
			"2026.12.29-c9d2c23",
		);
		expect(spy).toHaveBeenCalledWith({
			url: "https://cursor.com/install",
			headers: {
				"User-Agent": "curl/8.0",
				Accept: "text/plain",
			},
		});
	});
});
