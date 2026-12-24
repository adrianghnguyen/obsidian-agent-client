#!/usr/bin/env node
/**
 * Opt-in live ACP harness & per-model conformance probe runner.
 *
 * Probes installed ACP harnesses (Antigravity `agy`, Cursor `agent`,
 * Claude Code `claude-agent-acp`, Codex `codex-acp`), enumerates advertised
 * models, executes safe conformance scenarios, classifies wire traces against
 * obsidian-agent-client's supported rendering paths, and optionally writes
 * sanitized JSONL wire transcripts + Markdown/JSON conformance matrices.
 *
 * Usage:
 *   node scripts/probe-acp-conformance.mjs --help
 *   node scripts/probe-acp-conformance.mjs --harness antigravity --list-models
 *   node scripts/probe-acp-conformance.mjs --harness all --scenarios handshake,streaming,plan --out ./probe-out
 */

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";

const ALL_HARNESSES = ["antigravity", "cursor", "claude", "codex"];
const ALL_SCENARIOS = ["handshake", "streaming", "plan", "question", "tools"];
const DEFAULT_SCENARIOS = ["handshake", "streaming", "plan"];

const HARNESS_SPECS = {
	antigravity: {
		id: "antigravity",
		label: "Antigravity (agy acp)",
		command: "agy",
		args: ["acp"],
	},
	cursor: {
		id: "cursor",
		label: "Cursor (agent acp)",
		command: "agent",
		args: ["acp"],
	},
	claude: {
		id: "claude",
		label: "Claude Code (claude-agent-acp)",
		command: "claude-agent-acp",
		args: [],
	},
	codex: {
		id: "codex",
		label: "Codex (codex-acp)",
		command: "codex-acp",
		args: [],
	},
};

const HARNESS_ALIASES = {
	agy: "antigravity",
	antigravity: "antigravity",
	cursor: "cursor",
	agent: "cursor",
	claude: "claude",
	"claude-code": "claude",
	"claude-agent-acp": "claude",
	codex: "codex",
	"codex-acp": "codex",
};

function printHelp() {
	console.log(`Usage: node scripts/probe-acp-conformance.mjs [options]

Options:
  --harness <name>       Harness to probe: antigravity|cursor|claude|codex|all (default: all)
  --cwd <dir>            Working directory passed to session/new (default: current directory)
  --model <id>           Model ID to test (repeatable or comma-separated)
  --all-models           Test all models advertised by session/new
  --list-models          List advertised models/modes/configOptions and exit
  --scenarios <list>     Comma-separated: handshake,streaming,plan,question,tools
                         (default: handshake,streaming,plan)
  --out <dir>            Write sanitized JSONL transcripts + JSON/MD conformance matrix
  --timeout <ms>         Timeout per prompt turn in ms (default: 45000)
  -h, --help             Show this help message
`);
}

function parseArgs(argv) {
	const opts = {
		harnesses: [],
		cwd: process.cwd(),
		models: [],
		allModels: false,
		listModels: false,
		scenarios: [...DEFAULT_SCENARIOS],
		outDir: null,
		timeoutMs: 45000,
		help: false,
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "-h" || arg === "--help") {
			opts.help = true;
			continue;
		}
		if (arg === "--all-models") {
			opts.allModels = true;
			continue;
		}
		if (arg === "--list-models") {
			opts.listModels = true;
			continue;
		}
		if (arg === "--harness" && argv[i + 1]) {
			const raw = argv[++i];
			for (const part of raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
				if (part === "all") {
					opts.harnesses.push(...ALL_HARNESSES);
				} else if (HARNESS_ALIASES[part]) {
					opts.harnesses.push(HARNESS_ALIASES[part]);
				} else {
					throw new Error(`Unknown harness "${part}". Valid: ${ALL_HARNESSES.join(", ")}, all`);
				}
			}
			continue;
		}
		if (arg === "--cwd" && argv[i + 1]) {
			opts.cwd = path.resolve(argv[++i]);
			continue;
		}
		if (arg === "--model" && argv[i + 1]) {
			const raw = argv[++i];
			for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
				opts.models.push(part);
			}
			continue;
		}
		if (arg === "--scenarios" && argv[i + 1]) {
			const raw = argv[++i];
			const parsed = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
			for (const s of parsed) {
				if (!ALL_SCENARIOS.includes(s)) {
					throw new Error(`Unknown scenario "${s}". Valid: ${ALL_SCENARIOS.join(", ")}`);
				}
			}
			opts.scenarios = parsed;
			continue;
		}
		if (arg === "--out" && argv[i + 1]) {
			opts.outDir = path.resolve(argv[++i]);
			continue;
		}
		if (arg === "--timeout" && argv[i + 1]) {
			const n = Number(argv[++i]);
			if (!Number.isFinite(n) || n <= 0) {
				throw new Error("--timeout must be a positive number");
			}
			opts.timeoutMs = n;
			continue;
		}
		throw new Error(`Unknown or incomplete option: ${arg}`);
	}

	if (opts.harnesses.length === 0) {
		opts.harnesses = [...ALL_HARNESSES];
	} else {
		opts.harnesses = [...new Set(opts.harnesses)];
	}
	opts.models = [...new Set(opts.models)];
	opts.scenarios = [...new Set(opts.scenarios)];

	return opts;
}

function isCommandAvailable(cmd) {
	const pathEnv = process.env.PATH || "";
	const dirs = pathEnv.split(path.delimiter).filter(Boolean);
	const exts =
		process.platform === "win32"
			? (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD;.PS1").split(";").filter(Boolean)
			: [""];

	for (const dir of dirs) {
		for (const ext of exts) {
			const full = path.join(dir, cmd + ext);
			try {
				if (fs.existsSync(full) && fs.statSync(full).isFile()) {
					return full;
				}
			} catch {
				// ignore unreadable entries
			}
		}
	}
	return null;
}

function sanitizeValue(value) {
	const home = os.homedir();
	const username = os.userInfo().username;
	const homeFwd = home.replace(/\\/g, "/");
	const replaceStr = (str) => {
		let out = str;
		if (home) {
			out = out.split(home).join("<HOME>");
			out = out.split(homeFwd).join("<HOME>");
		}
		if (username) {
			out = out.replace(new RegExp(`([/\\\\]Users[/\\\\])${escapeRegex(username)}`, "gi"), "$1<USER>");
			out = out.replace(new RegExp(`(/home/)${escapeRegex(username)}`, "gi"), "$1<USER>");
		}
		return out;
	};

	if (typeof value === "string") return replaceStr(value);
	if (Array.isArray(value)) return value.map(sanitizeValue);
	if (value && typeof value === "object") {
		const out = {};
		for (const [k, v] of Object.entries(value)) {
			out[k] = sanitizeValue(v);
		}
		return out;
	}
	return value;
}

function escapeRegex(str) {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractAdvertisedModels(sessionResult) {
	const models = [];
	const seen = new Set();
	let modelConfigId = null;
	let currentModelId = null;

	const addModel = (id, name, source) => {
		if (!id || seen.has(id)) return;
		seen.add(id);
		models.push({ id, name: name || id, source });
	};

	if (Array.isArray(sessionResult?.configOptions)) {
		for (const opt of sessionResult.configOptions) {
			if (opt?.id === "model" || opt?.category === "model") {
				modelConfigId = opt.id;
				currentModelId = opt.currentValue ?? currentModelId;
				const list = Array.isArray(opt.options) ? opt.options : [];
				for (const item of list) {
					if (typeof item === "string") {
						addModel(item, item, "configOptions");
					} else if (item && typeof item === "object") {
						addModel(item.value ?? item.id, item.name ?? item.label, "configOptions");
					}
				}
			}
		}
	}

	if (sessionResult?.models) {
		const m = sessionResult.models;
		if (m.currentModelId) currentModelId = currentModelId ?? m.currentModelId;
		const list = Array.isArray(m.availableModels)
			? m.availableModels
			: Array.isArray(m)
				? m
				: [];
		for (const item of list) {
			if (typeof item === "string") {
				addModel(item, item, "models");
			} else if (item && typeof item === "object") {
				addModel(item.modelId ?? item.id ?? item.value, item.name ?? item.title, "models");
			}
		}
	}

	return {
		models,
		modelConfigId,
		currentModelId: currentModelId ?? models[0]?.id ?? null,
	};
}

class AcpProbeClient {
	constructor(spec, cwd) {
		this.spec = spec;
		this.cwd = cwd;
		this.child = null;
		this.nextId = 1;
		this.pending = new Map();
		this.transcript = [];
		this.turnEvents = [];
		this.stderrLines = [];
		this.rl = null;
		this.closed = false;
	}

	start() {
		this.child = spawn(this.spec.command, this.spec.args, {
			cwd: this.cwd,
			stdio: ["pipe", "pipe", "pipe"],
			shell: process.platform === "win32",
		});

		this.rl = readline.createInterface({ input: this.child.stdout });
		this.rl.on("line", (line) => this.#onStdoutLine(line));

		this.child.stderr.on("data", (chunk) => {
			const text = chunk.toString().trim();
			if (text) {
				this.stderrLines.push(...text.split(/\r?\n/));
			}
		});

		this.child.on("exit", (code, signal) => {
			this.closed = true;
			for (const [id, entry] of this.pending.entries()) {
				this.pending.delete(id);
				entry.reject(new Error(`Process exited (code=${code}, signal=${signal}) while awaiting ${entry.method}`));
			}
		});

		this.child.on("error", (err) => {
			this.closed = true;
			for (const [id, entry] of this.pending.entries()) {
				this.pending.delete(id);
				entry.reject(err);
			}
		});
	}

	#record(dir, msg) {
		this.transcript.push({
			ts: new Date().toISOString(),
			dir,
			msg: sanitizeValue(msg),
		});
	}

	#send(msg) {
		if (this.closed || !this.child?.stdin?.writable) return;
		this.#record("out", msg);
		this.child.stdin.write(JSON.stringify(msg) + "\n");
	}

	request(method, params, timeoutMs = 15000) {
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				if (this.pending.has(id)) {
					this.pending.delete(id);
					reject(new Error(`${method} timed out after ${timeoutMs}ms`));
				}
			}, timeoutMs);

			this.pending.set(id, {
				method,
				resolve: (val) => {
					clearTimeout(timer);
					resolve(val);
				},
				reject: (err) => {
					clearTimeout(timer);
					reject(err);
				},
			});
			this.#send({ jsonrpc: "2.0", id, method, params });
		});
	}

	resetTurnEvents() {
		this.turnEvents = [];
	}

	#onStdoutLine(line) {
		let msg;
		try {
			msg = JSON.parse(line);
		} catch {
			return;
		}
		this.#record("in", msg);

		if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
			const entry = this.pending.get(msg.id);
			if (entry) {
				this.pending.delete(msg.id);
				if (msg.error) {
					entry.reject(new Error(`${entry.method}: ${JSON.stringify(msg.error)}`));
				} else {
					entry.resolve(msg.result);
				}
			}
			return;
		}

		if (msg.method) {
			this.turnEvents.push(msg);
		}

		if (msg.id !== undefined && msg.method) {
			this.#handleIncomingRequest(msg);
		}
	}

	#handleIncomingRequest(msg) {
		switch (msg.method) {
			case "elicitation/create":
				this.#send({
					jsonrpc: "2.0",
					id: msg.id,
					result: { action: "decline" },
				});
				break;
			case "cursor/ask_question":
				this.#send({
					jsonrpc: "2.0",
					id: msg.id,
					result: { outcome: { outcome: "skipped", reason: "acp-conformance-probe" } },
				});
				break;
			case "cursor/create_plan":
				this.#send({
					jsonrpc: "2.0",
					id: msg.id,
					result: { outcome: { outcome: "accepted" } },
				});
				break;
			case "cursor/task":
				this.#send({
					jsonrpc: "2.0",
					id: msg.id,
					result: { outcome: { outcome: "completed" } },
				});
				break;
			case "session/request_permission":
				this.#send({
					jsonrpc: "2.0",
					id: msg.id,
					result: { outcome: { outcome: "cancelled" } },
				});
				break;
			default:
				this.#send({
					jsonrpc: "2.0",
					id: msg.id,
					error: { code: -32601, message: `Method not supported by probe: ${msg.method}` },
				});
				break;
		}
	}

	async stop() {
		if (this.rl) {
			this.rl.close();
			this.rl = null;
		}
		if (this.child && !this.closed) {
			try {
				this.child.stdin.end();
			} catch {
				// ignore
			}
			this.child.kill();
		}
	}
}

function classifyStreaming(events, promptResult) {
	const chunks = [];
	const thoughtChunks = [];
	const userEchoChunks = [];

	for (const ev of events) {
		if (ev.method !== "session/update") continue;
		const u = ev.params?.update;
		if (!u) continue;
		if (u.sessionUpdate === "agent_message_chunk") {
			chunks.push(u.content?.text ?? "");
		} else if (u.sessionUpdate === "agent_thought_chunk") {
			thoughtChunks.push(u.content?.text ?? "");
		} else if (u.sessionUpdate === "user_message_chunk") {
			userEchoChunks.push(u.content?.text ?? "");
		}
	}

	const text = chunks.join("");
	return {
		status: text.trim().length > 0 ? "pass" : "fail",
		wirePath: text.trim().length > 0 ? "agent_message_chunk" : "none",
		evidence: {
			agentMessageChunks: chunks.length,
			thoughtChunks: thoughtChunks.length,
			userEchoChunks: userEchoChunks.length,
			stopReason: promptResult?.stopReason ?? null,
			sampleText: text.slice(0, 140),
		},
	};
}

function classifyPlan(events, promptResult) {
	const planUpdates = [];
	const planV1 = [];
	const cursorCreatePlans = [];
	const artifactToolCalls = [];
	const otherToolCalls = [];
	const textChunks = [];

	for (const ev of events) {
		if (ev.method === "cursor/create_plan") {
			cursorCreatePlans.push(ev.params);
			continue;
		}
		if (ev.method !== "session/update") continue;
		const u = ev.params?.update;
		if (!u) continue;

		if (u.sessionUpdate === "plan_update") {
			planUpdates.push(u.plan);
		} else if (u.sessionUpdate === "plan") {
			planV1.push(u.entries ?? []);
		} else if (u.sessionUpdate === "agent_message_chunk") {
			textChunks.push(u.content?.text ?? "");
		} else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
			const paths = (u.locations ?? []).map((l) => l.path).filter(Boolean);
			const rawInputObj =
				typeof u.rawInput === "string"
					? tryParseJson(u.rawInput)
					: u.rawInput;
			const hasArtifactMeta = Boolean(rawInputObj?.ArtifactMetadata);
			const targetFile = rawInputObj?.TargetFile ?? paths[0] ?? "";
			const isPlanFile = /(^|[\\/])([^\\/]*plan[^\\/]*|learning_proposal)\.md$/i.test(String(targetFile));
			if (hasArtifactMeta || isPlanFile) {
				artifactToolCalls.push({
					toolCallId: u.toolCallId,
					kind: u.kind,
					title: u.title,
					targetFile: sanitizeValue(targetFile),
					hasArtifactMetadata: hasArtifactMeta,
				});
			} else {
				otherToolCalls.push({
					toolCallId: u.toolCallId,
					kind: u.kind,
					title: u.title,
				});
			}
		}
	}

	const detectedPaths = [];
	if (planUpdates.length > 0) detectedPaths.push("native-plan-update");
	if (planV1.length > 0) detectedPaths.push("native-plan-v1");
	if (cursorCreatePlans.length > 0) detectedPaths.push("cursor-create-plan");
	if (artifactToolCalls.length > 0) detectedPaths.push("artifact-plan-tool-call");

	const fullText = textChunks.join("");
	const wirePath =
		detectedPaths.length > 0
			? detectedPaths.join("+")
			: fullText.trim().length > 0
				? "plain-text-only"
				: "none";

	const status =
		detectedPaths.length > 0
			? "pass"
			: fullText.trim().length > 0
				? "unsupported"
				: "fail";

	return {
		status,
		wirePath,
		evidence: {
			planUpdateTypes: planUpdates.map((p) => p?.type).filter(Boolean),
			planV1Count: planV1.length,
			cursorCreatePlanCount: cursorCreatePlans.length,
			artifactToolCalls,
			otherToolCallCount: otherToolCalls.length,
			stopReason: promptResult?.stopReason ?? null,
			textLength: fullText.length,
		},
	};
}

function classifyQuestion(events, promptResult) {
	const elicitations = [];
	const cursorQuestions = [];
	const textChunks = [];

	for (const ev of events) {
		if (ev.method === "elicitation/create") {
			const props = ev.params?.requestedSchema?.properties ?? {};
			const keys = Object.keys(props);
			elicitations.push({
				mode: ev.params?.mode ?? null,
				keys,
				hasOtherCompanion: keys.some((k) => k.endsWith("_other")),
				hasCustomCompanion: keys.some((k) => k.endsWith("_custom")),
			});
		} else if (ev.method === "cursor/ask_question") {
			cursorQuestions.push({
				questionCount: ev.params?.questions?.length ?? 0,
			});
		} else if (ev.method === "session/update" && ev.params?.update?.sessionUpdate === "agent_message_chunk") {
			textChunks.push(ev.params.update.content?.text ?? "");
		}
	}

	const wirePath =
		elicitations.length > 0
			? "elicitation/create"
			: cursorQuestions.length > 0
				? "cursor/ask_question"
				: textChunks.join("").trim().length > 0
					? "plain-text-only"
					: "none";

	const status =
		elicitations.length > 0 || cursorQuestions.length > 0
			? "pass"
			: textChunks.join("").trim().length > 0
				? "unsupported"
				: "fail";

	return {
		status,
		wirePath,
		evidence: {
			elicitations,
			cursorQuestions,
			stopReason: promptResult?.stopReason ?? null,
		},
	};
}

function classifyTools(events, promptResult) {
	const toolCalls = [];
	const permissionRequests = [];
	let stringifiedRawInputCount = 0;

	for (const ev of events) {
		if (ev.method === "session/request_permission") {
			permissionRequests.push({
				title: ev.params?.toolCall?.title ?? null,
				kind: ev.params?.toolCall?.kind ?? null,
			});
			continue;
		}
		if (ev.method !== "session/update") continue;
		const u = ev.params?.update;
		if (u?.sessionUpdate === "tool_call" || u?.sessionUpdate === "tool_call_update") {
			if (typeof u.rawInput === "string") stringifiedRawInputCount++;
			toolCalls.push({
				sessionUpdate: u.sessionUpdate,
				kind: u.kind ?? null,
				status: u.status ?? null,
				title: u.title ?? null,
			});
		}
	}

	return {
		status: toolCalls.length > 0 ? "pass" : "unsupported",
		wirePath: toolCalls.length > 0 ? "tool_call" : "plain-text-only",
		evidence: {
			toolCallEvents: toolCalls.length,
			kinds: [...new Set(toolCalls.map((t) => t.kind).filter(Boolean))],
			stringifiedRawInputCount,
			permissionRequestCount: permissionRequests.length,
			stopReason: promptResult?.stopReason ?? null,
		},
	};
}

function tryParseJson(str) {
	try {
		return JSON.parse(str);
	} catch {
		return null;
	}
}

async function selectModel(client, modelInfo, targetModelId) {
	if (!targetModelId || targetModelId === modelInfo.currentModelId) {
		return { selected: targetModelId ?? modelInfo.currentModelId ?? "default", switched: false };
	}
	const match = modelInfo.models.find((m) => m.id === targetModelId);
	const preferConfigOption = match ? match.source === "configOptions" : Boolean(modelInfo.modelConfigId);

	if (preferConfigOption && modelInfo.modelConfigId) {
		await client.request("session/set_config_option", {
			sessionId: client.sessionId,
			configId: modelInfo.modelConfigId,
			value: targetModelId,
		});
		return { selected: targetModelId, switched: true, method: "session/set_config_option" };
	}
	try {
		await client.request("session/set_model", {
			sessionId: client.sessionId,
			modelId: targetModelId,
		});
		return { selected: targetModelId, switched: true, method: "session/set_model" };
	} catch (err) {
		if (modelInfo.modelConfigId) {
			await client.request("session/set_config_option", {
				sessionId: client.sessionId,
				configId: modelInfo.modelConfigId,
				value: targetModelId,
			});
			return { selected: targetModelId, switched: true, method: "session/set_config_option" };
		}
		throw err;
	}
}

async function probeHarness(spec, opts) {
	const installedPath = isCommandAvailable(spec.command);
	if (!installedPath) {
		return {
			harness: spec.id,
			label: spec.label,
			installed: false,
			installedPath: null,
			runs: [
				{
					model: "(none)",
					capabilities: Object.fromEntries(
						opts.scenarios.map((s) => [s, { status: "skipped", wirePath: "not-installed", evidence: {} }]),
					),
				},
			],
		};
	}

	const client = new AcpProbeClient(spec, opts.cwd);
	client.start();

	let initResult;
	let sessionResult;
	try {
		initResult = await client.request(
			"initialize",
			{
				protocolVersion: 1,
				clientCapabilities: {
					fs: { readTextFile: false, writeTextFile: false },
					terminal: true,
					plan: {},
					elicitation: { form: {} },
				},
				clientInfo: {
					name: "obsidian-agent-client-probe",
					title: "ACP Conformance Probe",
					version: "0.1.0",
				},
			},
			15000,
		);

		sessionResult = await client.request(
			"session/new",
			{
				cwd: opts.cwd,
				mcpServers: [],
			},
			15000,
		);
		client.sessionId = sessionResult.sessionId;
	} catch (err) {
		await client.stop();
		return {
			harness: spec.id,
			label: spec.label,
			installed: true,
			installedPath: sanitizeValue(installedPath),
			error: err.message,
			runs: [
				{
					model: "(handshake-failed)",
					capabilities: {
						handshake: { status: "fail", wirePath: "error", evidence: { error: err.message } },
						...Object.fromEntries(
							opts.scenarios
								.filter((s) => s !== "handshake")
								.map((s) => [s, { status: "skipped", wirePath: "handshake-failed", evidence: {} }]),
						),
					},
				},
			],
			transcript: client.transcript,
		};
	}

	const modelInfo = extractAdvertisedModels(sessionResult);

	if (opts.listModels) {
		await client.stop();
		return {
			harness: spec.id,
			label: spec.label,
			installed: true,
			installedPath: sanitizeValue(installedPath),
			agentInfo: initResult?.agentInfo ?? {},
			agentCapabilities: initResult?.agentCapabilities ?? {},
			modelInfo,
			modes: sessionResult?.modes ?? null,
			runs: [],
			transcript: client.transcript,
		};
	}

	let targetModels;
	if (opts.models.length > 0) {
		targetModels = opts.models;
	} else if (opts.allModels && modelInfo.models.length > 0) {
		targetModels = modelInfo.models.map((m) => m.id);
	} else {
		targetModels = [modelInfo.currentModelId ?? "default"];
	}

	const runs = [];
	const transcriptsByModel = {};

	for (const modelId of targetModels) {
		// Reuse initial session for the first model, create fresh session for subsequent models
		if (runs.length > 0) {
			sessionResult = await client.request(
				"session/new",
				{ cwd: opts.cwd, mcpServers: [] },
				15000,
			);
			client.sessionId = sessionResult.sessionId;
		}

		const capabilities = {};
		if (opts.scenarios.includes("handshake")) {
			capabilities.handshake = {
				status: "pass",
				wirePath: "initialize+session/new",
				evidence: {
					protocolVersion: initResult?.protocolVersion ?? null,
					agentInfo: initResult?.agentInfo ?? {},
					advertisedModels: modelInfo.models.map((m) => m.id),
				},
			};
		}

		let modelSwitchError = null;
		try {
			await selectModel(client, modelInfo, modelId);
		} catch (err) {
			modelSwitchError = err.message;
		}

		if (modelSwitchError) {
			for (const s of opts.scenarios.filter((sc) => sc !== "handshake")) {
				capabilities[s] = {
					status: "fail",
					wirePath: "model-switch-error",
					evidence: { error: modelSwitchError },
				};
			}
			runs.push({ model: modelId, capabilities });
			continue;
		}

		const promptScenarios = [
			{
				key: "streaming",
				prompt:
					"Reply with exactly one short sentence confirming you are ready. Do not call any tools or modify any files.",
				classify: classifyStreaming,
			},
			{
				key: "plan",
				prompt:
					"Draft a short 3-step implementation plan for adding a healthcheck endpoint. Do not modify any workspace files.",
				classify: classifyPlan,
			},
			{
				key: "question",
				prompt:
					"Use your ask_question or elicitation tool to ask me one simple multiple-choice question: 'Pick a color' with options Red and Blue. Do not modify any files.",
				classify: classifyQuestion,
			},
			{
				key: "tools",
				prompt:
					"List the files in the current directory using your read-only tool. Do not modify any files.",
				classify: classifyTools,
			},
		];

		for (const sc of promptScenarios) {
			if (!opts.scenarios.includes(sc.key)) continue;
			client.resetTurnEvents();
			try {
				const res = await client.request(
					"session/prompt",
					{
						sessionId: client.sessionId,
						prompt: [{ type: "text", text: sc.prompt }],
					},
					opts.timeoutMs,
				);
				capabilities[sc.key] = sc.classify(client.turnEvents, res);
			} catch (err) {
				capabilities[sc.key] = {
					status: "fail",
					wirePath: "error-or-timeout",
					evidence: { error: err.message },
				};
			}
		}

		runs.push({ model: modelId, capabilities });
		transcriptsByModel[modelId] = [...client.transcript];
	}

	await client.stop();

	return {
		harness: spec.id,
		label: spec.label,
		installed: true,
		installedPath: sanitizeValue(installedPath),
		agentInfo: initResult?.agentInfo ?? {},
		modelInfo,
		runs,
		transcriptsByModel,
		transcript: client.transcript,
	};
}

function renderMarkdownReport(results, scenarios) {
	const lines = [
		"# ACP Live Conformance Matrix",
		"",
		`Generated: ${new Date().toISOString()}`,
		"",
		`| Harness | Model | ${scenarios.join(" | ")} |`,
		`| --- | --- | ${scenarios.map(() => "---").join(" | ")} |`,
	];

	for (const r of results) {
		for (const run of r.runs) {
			const cells = scenarios.map((s) => {
				const c = run.capabilities[s];
				if (!c) return "skipped";
				return `${c.status} (${c.wirePath})`;
			});
			lines.push(`| ${r.harness} | ${run.model} | ${cells.join(" | ")} |`);
		}
	}

	lines.push("", "## Wire Evidence", "");
	for (const r of results) {
		lines.push(`### ${r.label}`, "");
		if (!r.installed) {
			lines.push("- Status: not installed (skipped)", "");
			continue;
		}
		if (r.error) {
			lines.push(`- Error: ${r.error}`, "");
		}
		for (const run of r.runs) {
			lines.push(`#### Model: \`${run.model}\``, "");
			for (const s of scenarios) {
				const c = run.capabilities[s];
				if (!c) continue;
				lines.push(`- **${s}**: \`${c.status}\` via \`${c.wirePath}\` — \`${JSON.stringify(c.evidence)}\``);
			}
			lines.push("");
		}
	}

	return lines.join("\n");
}

function writeOutputs(outDir, results, scenarios) {
	const transcriptsDir = path.join(outDir, "transcripts");
	fs.mkdirSync(transcriptsDir, { recursive: true });

	for (const r of results) {
		if (r.transcriptsByModel) {
			for (const [modelId, entries] of Object.entries(r.transcriptsByModel)) {
				const safeModel = modelId.replace(/[^a-zA-Z0-9._-]/g, "_");
				const file = path.join(transcriptsDir, `${r.harness}__${safeModel}.jsonl`);
				fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
			}
		} else if (Array.isArray(r.transcript) && r.transcript.length > 0) {
			const file = path.join(transcriptsDir, `${r.harness}.jsonl`);
			fs.writeFileSync(file, r.transcript.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
		}
	}

	const summaryPayload = {
		generatedAt: new Date().toISOString(),
		scenarios,
		results: results.map((r) => {
			const rest = { ...r };
			delete rest.transcript;
			delete rest.transcriptsByModel;
			return rest;
		}),
	};
	fs.writeFileSync(
		path.join(outDir, "conformance-matrix.json"),
		JSON.stringify(summaryPayload, null, 2) + "\n",
		"utf8",
	);
	fs.writeFileSync(
		path.join(outDir, "conformance-matrix.md"),
		renderMarkdownReport(results, scenarios),
		"utf8",
	);
}

async function main() {
	let opts;
	try {
		opts = parseArgs(process.argv.slice(2));
	} catch (err) {
		console.error(`Error: ${err.message}`);
		printHelp();
		process.exit(1);
	}

	if (opts.help) {
		printHelp();
		return;
	}

	const results = [];
	for (const harnessId of opts.harnesses) {
		const spec = HARNESS_SPECS[harnessId];
		console.error(`[probe] Probing ${spec.label}...`);
		const res = await probeHarness(spec, opts);
		results.push(res);

		if (opts.listModels) {
			console.log(`\n=== ${res.label} ===`);
			if (!res.installed) {
				console.log("  Status: NOT INSTALLED");
			} else if (res.error) {
				console.log(`  Error: ${res.error}`);
			} else {
				console.log(`  Agent: ${JSON.stringify(res.agentInfo)}`);
				console.log(`  Current model: ${res.modelInfo.currentModelId ?? "(none)"}`);
				console.log("  Advertised models:");
				for (const m of res.modelInfo.models) {
					console.log(`    - ${m.id} (${m.name}) [${m.source}]`);
				}
				if (res.modes) {
					console.log(`  Modes: ${JSON.stringify(res.modes)}`);
				}
			}
		}
	}

	if (!opts.listModels) {
		const md = renderMarkdownReport(results, opts.scenarios);
		console.log("\n" + md);
		if (opts.outDir) {
			writeOutputs(opts.outDir, results, opts.scenarios);
			console.error(`[probe] Wrote reports & sanitized transcripts to ${opts.outDir}`);
		}
	}
}

await main();
