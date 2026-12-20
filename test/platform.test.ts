import { describe, it, expect, beforeEach, vi } from "vitest";
import { execFile, execSync } from "child_process";
import { Platform } from "obsidian";
import {
	convertWindowsPathToWsl,
	convertWslPathToWindows,
	escapeShellArgBash,
	escapeShellArgWindows,
	buildWslArgvScript,
	buildWslTerminalScript,
	wrapCommandForWsl,
	prepareShellCommand,
	buildWslEnv,
	expandWindowsEnvVars,
	getEnvPathKey,
	getEnhancedWindowsEnv,
	getEnhancedWindowsEnvAsync,
	getFullWindowsPathAsync,
	clearWindowsPathCache,
	isSameDirectory,
} from "../src/utils/platform";

vi.mock("child_process", async (importOriginal) => {
	const actual = await importOriginal<typeof import("child_process")>();
	return {
		...actual,
		execSync: vi.fn(actual.execSync),
		execFile: vi.fn(actual.execFile),
	};
});

const WSL_EXE = "C:\\Windows\\System32\\wsl.exe";

function resetPlatform(): void {
	Platform.isWin = false;
	Platform.isMacOS = false;
	Platform.isLinux = false;
	Platform.isDesktopApp = true;
}

beforeEach(resetPlatform);

describe("convertWindowsPathToWsl", () => {
	it("converts a Windows drive path", () => {
		expect(convertWindowsPathToWsl("C:\\Users\\me")).toBe("/mnt/c/Users/me");
	});
	it("lowercases the drive letter and normalizes slashes", () => {
		expect(convertWindowsPathToWsl("D:/Foo/Bar")).toBe("/mnt/d/Foo/Bar");
	});
	it("is idempotent on already-WSL paths", () => {
		expect(convertWindowsPathToWsl("/mnt/c/x")).toBe("/mnt/c/x");
	});
	it("passes through non-drive paths unchanged", () => {
		expect(convertWindowsPathToWsl("relative/dir")).toBe("relative/dir");
	});
});

describe("convertWslPathToWindows", () => {
	it("converts a /mnt path", () => {
		expect(convertWslPathToWindows("/mnt/c/Users/me")).toBe("C:\\Users\\me");
	});
	it("passes through non-/mnt paths unchanged", () => {
		expect(convertWslPathToWindows("/home/me")).toBe("/home/me");
	});
	it("round-trips with convertWindowsPathToWsl", () => {
		const win = "C:\\Users\\me\\vault";
		expect(convertWslPathToWindows(convertWindowsPathToWsl(win))).toBe(win);
	});
});

describe("escapeShellArgBash", () => {
	it("wraps plain args in single quotes", () => {
		expect(escapeShellArgBash("foo")).toBe("'foo'");
	});
	it("preserves spaces inside quotes", () => {
		expect(escapeShellArgBash("foo bar")).toBe("'foo bar'");
	});
	it("escapes embedded single quotes", () => {
		expect(escapeShellArgBash("it's")).toBe("'it'\\''s'");
	});
});

describe("escapeShellArgWindows", () => {
	it("leaves simple args unquoted", () => {
		expect(escapeShellArgWindows("foo")).toBe("foo");
	});
	it("quotes args with spaces", () => {
		expect(escapeShellArgWindows("foo bar")).toBe('"foo bar"');
	});
	it("doubles percent signs", () => {
		expect(escapeShellArgWindows("%PATH%")).toBe("%%PATH%%");
	});
});

describe("buildWslArgvScript", () => {
	const script = buildWslArgvScript();
	it("runs a login shell so ~/.profile is sourced (env preserved)", () => {
		expect(script).toContain(" -l ");
	});
	it("execs the forwarded argv", () => {
		expect(script).toContain('exec "$@"');
	});
	it("references $SHELL directly with a /bin/sh fallback", () => {
		expect(script).toContain("${SHELL:-/bin/sh}");
		expect(script).toContain("*/fish");
	});
	it("sources ~/.profile (bash -l skips it when ~/.bash_profile exists)", () => {
		expect(script).toContain(". ~/.profile");
	});
	it("fails fast if cd to the working dir fails (no run in wrong dir)", () => {
		expect(script).toContain('cd "$1" || exit');
	});
	it("does not bake in any command/args (pure constant)", () => {
		// Sanity: the script must not contain a placeholder that implies
		// string interpolation of user data.
		expect(script).not.toContain("undefined");
	});
});

describe("wrapCommandForWsl — agent (useArgvExec)", () => {
	it("uses --exec + /bin/sh -c <script>, forwarding command/args as ordered argv", () => {
		const { command, args } = wrapCommandForWsl(
			"/home/u/agent",
			["acp"],
			"C:\\vault",
			undefined,
			undefined,
			true,
		);
		expect(command).toBe(WSL_EXE);
		// header: --exec /bin/sh -c <launcher script>
		expect(args.slice(0, 3)).toEqual(["--exec", "/bin/sh", "-c"]);
		// launcher keeps a login shell so the environment is preserved
		expect(args[3]).toContain(" -l ");
		// and sources ~/.profile (regression guard: bash -l skips it when
		// ~/.bash_profile exists; linuxbrew/nvm/mise/bare-commands need it)
		expect(args[3]).toContain(". ~/.profile");
		// positionals: sh <pathDir> <cwd> <command> <args...> — ORDER matters
		// ("" pathDir must be present so $1..$N line up with the script)
		expect(args.slice(4)).toEqual([
			"sh",
			"",
			"/mnt/c/vault",
			"/home/u/agent",
			"acp",
		]);
	});

	it("keeps a command path with spaces as a single, correctly-positioned argv element", () => {
		const { args } = wrapCommandForWsl(
			"/home/u/my agent",
			[],
			"C:\\vault",
			undefined,
			undefined,
			true,
		);
		expect(args.slice(4)).toEqual([
			"sh",
			"",
			"/mnt/c/vault",
			"/home/u/my agent",
		]);
	});

	it("forwards the additionalPath dir as the first positional (before cwd)", () => {
		const { args } = wrapCommandForWsl(
			"/home/u/agent",
			[],
			"C:\\vault",
			undefined,
			"C:\\node\\bin",
			true,
		);
		expect(args.slice(4)).toEqual([
			"sh",
			"/mnt/c/node/bin",
			"/mnt/c/vault",
			"/home/u/agent",
		]);
	});

	it("passes -d <distribution> before the launcher header", () => {
		const { args } = wrapCommandForWsl(
			"/home/u/agent",
			[],
			"C:\\vault",
			"Ubuntu",
			undefined,
			true,
		);
		expect(args.slice(0, 5)).toEqual([
			"-d",
			"Ubuntu",
			"--exec",
			"/bin/sh",
			"-c",
		]);
		// positionals (index 5 is the launcher script)
		expect(args.slice(6)).toEqual([
			"sh",
			"",
			"/mnt/c/vault",
			"/home/u/agent",
		]);
	});
});

describe("wrapCommandForWsl — terminal (shell string via hybrid)", () => {
	it("uses --exec + login shell, command line as a single positional (pipes preserved)", () => {
		const { command, args } = wrapCommandForWsl(
			"ls -la | grep foo",
			[],
			"C:\\vault",
			undefined,
			undefined,
			false,
		);
		expect(command).toBe(WSL_EXE);
		// header: --exec /bin/sh -c <launcher script>
		expect(args.slice(0, 3)).toEqual(["--exec", "/bin/sh", "-c"]);
		// launcher runs the command line under the user's login shell
		const script = args[3];
		expect(script).toContain(" -l ");
		expect(script).toContain("${SHELL:-/bin/sh}");
		expect(script).toContain('-c "$1"');
		expect(script).toContain(". ~/.profile"); // regression guard

		// positionals: sh <innerCommand> — the command line is ONE intact element
		expect(args).toHaveLength(6);
		expect(args[4]).toBe("sh");
		const innerCommand = args[5];
		expect(innerCommand).toContain("ls -la | grep foo"); // raw pipe preserved
		expect(innerCommand).toContain("cd '/mnt/c/vault'");
	});

	it("includes the PATH export and cd in the command line when additionalPath is set", () => {
		const { args } = wrapCommandForWsl(
			"node x.js",
			[],
			"C:\\v",
			undefined,
			"C:\\node\\bin",
			false,
		);
		const innerCommand = args[args.length - 1];
		expect(innerCommand).toContain('export PATH="/mnt/c/node/bin:$PATH"');
		expect(innerCommand).toContain("node x.js");
	});
});

describe("buildWslTerminalScript", () => {
	const s = buildWslTerminalScript();
	it("runs the command line under the user's login shell via -c", () => {
		expect(s).toContain(" -l ");
		expect(s).toContain('-c "$1"');
		expect(s).toContain("${SHELL:-/bin/sh}");
	});
	it("falls back to /bin/sh for non-POSIX shells", () => {
		expect(s).toContain("*/fish");
	});
	it("sources ~/.profile (bash -l skips it when ~/.bash_profile exists)", () => {
		expect(s).toContain(". ~/.profile");
	});
	it("is a pure constant (no baked-in user data)", () => {
		expect(s).not.toContain("undefined");
	});
});

describe("wrapCommandForWsl — validation", () => {
	it("rejects UNC working directories", () => {
		expect(() =>
			wrapCommandForWsl("/x", [], "\\\\server\\share"),
		).toThrow(/UNC/);
	});
	it("rejects invalid distribution names", () => {
		expect(() =>
			wrapCommandForWsl("/x", [], "C:\\v", "bad;name"),
		).toThrow(/distribution/i);
	});
});

describe("prepareShellCommand", () => {
	it("WSL agent: wsl.exe via --exec, no shell", () => {
		Platform.isWin = true;
		const r = prepareShellCommand("/home/u/agent", ["acp"], "C:\\vault", {
			wslMode: true,
			alwaysEscape: true,
		});
		expect(r.command).toBe(WSL_EXE);
		expect(r.needsShell).toBe(false);
		expect(r.args).toContain("--exec");
	});

	it("WSL terminal: wsl.exe via --exec + login shell, command line as positional", () => {
		Platform.isWin = true;
		const r = prepareShellCommand("ls | grep x", [], "C:\\vault", {
			wslMode: true,
			alwaysEscape: false,
		});
		expect(r.command).toBe(WSL_EXE);
		expect(r.needsShell).toBe(false);
		expect(r.args.slice(0, 3)).toEqual(["--exec", "/bin/sh", "-c"]);
		// the command line (with the pipe) is the last positional, intact
		expect(r.args[r.args.length - 1]).toContain("ls | grep x");
	});

	it("macOS: wraps in a login shell (-l -c)", () => {
		Platform.isMacOS = true;
		const r = prepareShellCommand("agent", [], "/home/u", {
			wslMode: false,
		});
		expect(r.args[0]).toBe("-l");
		expect(r.args[1]).toBe("-c");
		expect(r.needsShell).toBe(false);
	});

	it("Windows non-WSL: needs cmd.exe shell", () => {
		Platform.isWin = true;
		const r = prepareShellCommand("agent", ["x"], "C:\\vault", {
			wslMode: false,
		});
		expect(r.needsShell).toBe(true);
	});
});

describe("buildWslEnv", () => {
	it("adds a forwarded key with the /u flag", () => {
		const out = buildWslEnv({ FOO: "bar" }, ["FOO"]);
		expect(out.WSLENV).toBe("FOO/u");
	});

	it("skips empty values (never clobbers a profile-set var)", () => {
		const base = { FOO: "" };
		const out = buildWslEnv(base, ["FOO"]);
		expect(out.WSLENV).toBeUndefined();
		expect(out).toBe(base); // unchanged reference when nothing to add
	});

	it("skips undefined values", () => {
		const out = buildWslEnv({}, ["MISSING"]);
		expect(out.WSLENV).toBeUndefined();
	});

	it("skips invalid key names", () => {
		const out = buildWslEnv({ "A:B": "x" }, ["A:B"]);
		expect(out.WSLENV).toBeUndefined();
	});

	it("merges with an existing WSLENV without clobbering", () => {
		const out = buildWslEnv({ FOO: "bar", WSLENV: "EXISTING/p" }, ["FOO"]);
		expect(out.WSLENV).toBe("EXISTING/p:FOO/u");
	});

	it("does not duplicate an already-listed key", () => {
		const out = buildWslEnv({ FOO: "bar", WSLENV: "FOO/p" }, ["FOO"]);
		expect(out.WSLENV).toBe("FOO/p");
	});

	it("does not mutate the input env", () => {
		const base: NodeJS.ProcessEnv = { FOO: "bar" };
		buildWslEnv(base, ["FOO"]);
		expect(base.WSLENV).toBeUndefined();
	});

	it("does not throw when WSLENV is present but not a string (defensive)", () => {
		const base = {
			FOO: "bar",
			WSLENV: 123 as unknown as string,
		};
		expect(() => buildWslEnv(base, ["FOO"])).not.toThrow();
		expect(buildWslEnv(base, ["FOO"]).WSLENV).toBe("FOO/u");
	});
});

describe("isSameDirectory", () => {
	it("treats equivalent WSL and Windows paths as the same", () => {
		expect(isSameDirectory("/mnt/c/x", "C:\\x")).toBe(true);
	});
	it("ignores trailing slashes", () => {
		expect(isSameDirectory("/mnt/c/x/", "/mnt/c/x")).toBe(true);
	});
	it("is case-insensitive on Windows", () => {
		Platform.isWin = true;
		expect(isSameDirectory("C:\\Foo", "C:\\foo")).toBe(true);
	});
	it("is case-sensitive off Windows", () => {
		Platform.isWin = false;
		expect(isSameDirectory("/mnt/c/Foo", "/mnt/c/foo")).toBe(false);
	});
});

describe("expandWindowsEnvVars", () => {
	it("expands %VAR% placeholders case-insensitively", () => {
		const env = { SystemRoot: "C:\\WINDOWS" };
		expect(
			expandWindowsEnvVars(
				"%SystemRoot%\\system32;%SYSTEMROOT%\\System32\\WindowsPowerShell\\v1.0\\",
				env,
			),
		).toBe(
			"C:\\WINDOWS\\system32;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\",
		);
	});

	it("leaves unknown placeholders unchanged", () => {
		expect(expandWindowsEnvVars("%UNKNOWN_VAR%\\bin", {})).toBe(
			"%UNKNOWN_VAR%\\bin",
		);
	});
});

describe("getEnvPathKey", () => {
	it("finds existing mixed-case Path key", () => {
		expect(getEnvPathKey({ Path: "C:\\Windows" })).toBe("Path");
	});

	it("finds existing uppercase PATH key", () => {
		expect(getEnvPathKey({ PATH: "/usr/bin" })).toBe("PATH");
	});

	it("defaults to PATH when absent", () => {
		expect(getEnvPathKey({ FOO: "bar" })).toBe("PATH");
	});
});

describe("getEnhancedWindowsEnv", () => {
	beforeEach(() => {
		clearWindowsPathCache();
		vi.mocked(execSync).mockReset();
	});

	it("updates mixed-case Path in place without adding duplicate PATH and expands REG_EXPAND_SZ", () => {
		Platform.isWin = true;
		const origSystemRoot = process.env.SystemRoot;
		process.env.SystemRoot = "C:\\WINDOWS";
		try {
			vi.mocked(execSync)
				.mockReturnValueOnce(
					"HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment\r\n" +
						"    Path    REG_EXPAND_SZ    %SystemRoot%\\system32;%SYSTEMROOT%\\System32\\WindowsPowerShell\\v1.0\\\r\n",
				)
				.mockReturnValueOnce(
					"HKEY_CURRENT_USER\\Environment\r\n" +
						"    Path    REG_EXPAND_SZ    C:\\Users\\me\\bin\r\n",
				);

			const enhanced = getEnhancedWindowsEnv({
				Path: "C:\\Custom\\bin;C:\\WINDOWS\\system32",
			});

			expect(Object.keys(enhanced)).toEqual(["Path"]);
			expect(enhanced.PATH).toBeUndefined();
			expect(enhanced.Path).toBe(
				"C:\\Custom\\bin;C:\\WINDOWS\\system32;C:\\Users\\me\\bin;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\",
			);
		} finally {
			if (origSystemRoot === undefined) {
				delete process.env.SystemRoot;
			} else {
				process.env.SystemRoot = origSystemRoot;
			}
		}
	});
});

describe("getEnhancedWindowsEnvAsync", () => {
	beforeEach(() => {
		clearWindowsPathCache();
		vi.mocked(execSync).mockReset();
		vi.mocked(execFile).mockReset();
	});

	it("queries HKLM and HKCU in parallel, expands REG_EXPAND_SZ, preserves Path casing, and populates shared cache", async () => {
		Platform.isWin = true;
		const origSystemRoot = process.env.SystemRoot;
		process.env.SystemRoot = "C:\\WINDOWS";
		try {
			const hklmOut =
				"HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment\r\n" +
				"    Path    REG_EXPAND_SZ    %SystemRoot%\\system32;%SYSTEMROOT%\\System32\\WindowsPowerShell\\v1.0\\\r\n";
			const hkcuOut =
				"HKEY_CURRENT_USER\\Environment\r\n" +
				"    Path    REG_EXPAND_SZ    C:\\Users\\me\\bin\r\n";

			vi.mocked(execFile).mockImplementation(
				(_file, args, _options, callback) => {
					const cb = callback as (
						error: Error | null,
						stdout: string,
						stderr: string,
					) => void;
					const key = Array.isArray(args) ? args[1] : "";
					const out = key.startsWith("HKLM") ? hklmOut : hkcuOut;
					queueMicrotask(() => cb(null, out, ""));
					return {} as ReturnType<typeof execFile>;
				},
			);

			const enhanced = await getEnhancedWindowsEnvAsync({
				Path: "C:\\Custom\\bin;C:\\WINDOWS\\system32",
			});

			expect(execFile).toHaveBeenCalledTimes(2);
			expect(Object.keys(enhanced)).toEqual(["Path"]);
			expect(enhanced.PATH).toBeUndefined();
			expect(enhanced.Path).toBe(
				"C:\\Custom\\bin;C:\\WINDOWS\\system32;C:\\Users\\me\\bin;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\",
			);

			// Subsequent async and sync calls hit the shared cache
			const enhancedAgain = await getEnhancedWindowsEnvAsync({
				Path: "C:\\Other\\bin",
			});
			const enhancedSync = getEnhancedWindowsEnv({
				Path: "C:\\Other\\bin",
			});
			expect(execFile).toHaveBeenCalledTimes(2);
			expect(execSync).not.toHaveBeenCalled();
			expect(enhancedAgain.Path).toContain("C:\\Users\\me\\bin");
			expect(enhancedSync.Path).toBe(enhancedAgain.Path);
		} finally {
			if (origSystemRoot === undefined) {
				delete process.env.SystemRoot;
			} else {
				process.env.SystemRoot = origSystemRoot;
			}
		}
	});

	it("deduplicates concurrent getFullWindowsPathAsync calls and resets on clearWindowsPathCache", async () => {
		Platform.isWin = true;
		const resolvers: Array<() => void> = [];
		vi.mocked(execFile).mockImplementation(
			(_file, args, _options, callback) => {
				const cb = callback as (
					error: Error | null,
					stdout: string,
					stderr: string,
				) => void;
				const key = Array.isArray(args) ? args[1] : "";
				const out = key.startsWith("HKLM")
					? "HKEY_LOCAL_MACHINE\r\n    Path    REG_SZ    C:\\Windows\r\n"
					: "HKEY_CURRENT_USER\r\n    Path    REG_SZ    C:\\Users\\me\\bin\r\n";
				resolvers.push(() => cb(null, out, ""));
				return {} as ReturnType<typeof execFile>;
			},
		);

		const p1 = getFullWindowsPathAsync();
		const p2 = getFullWindowsPathAsync();
		expect(execFile).toHaveBeenCalledTimes(2);

		for (const resolve of resolvers) resolve();
		const [r1, r2] = await Promise.all([p1, p2]);
		expect(r1).toBe("C:\\Users\\me\\bin;C:\\Windows");
		expect(r2).toBe(r1);

		clearWindowsPathCache();
		const p3 = getFullWindowsPathAsync();
		expect(execFile).toHaveBeenCalledTimes(4);
		for (const resolve of resolvers.slice(2)) resolve();
		expect(await p3).toBe("C:\\Users\\me\\bin;C:\\Windows");
	});

	it("returns baseEnv unchanged when registry query fails", async () => {
		Platform.isWin = true;
		vi.mocked(execFile).mockImplementation(
			(_file, _args, _options, callback) => {
				const cb = callback as (
					error: Error | null,
					stdout: string,
					stderr: string,
				) => void;
				queueMicrotask(() => cb(new Error("reg failed"), "", ""));
				return {} as ReturnType<typeof execFile>;
			},
		);

		const base = { Path: "C:\\Custom\\bin" };
		const enhanced = await getEnhancedWindowsEnvAsync(base);
		expect(enhanced).toBe(base);
	});
});
