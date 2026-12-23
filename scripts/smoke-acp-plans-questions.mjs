/**
 * Live ACP protocol smoke test for native plans (`plan: {}`) and form
 * elicitations (`elicitation: { form: {} }`).
 *
 * Usage:
 *   node scripts/smoke-acp-plans-questions.mjs            # tests agy acp (default)
 *   node scripts/smoke-acp-plans-questions.mjs cursor     # tests Cursor agent acp
 *
 * Verifies that the local CLI accepts the new `clientCapabilities` during
 * `initialize`, creates a session, and responds cleanly (no capability error
 * or hang). Optionally pass --prompt to send a real turn asking the agent to
 * ask a multiple-choice question.
 */
import { spawn } from "node:child_process";
import * as readline from "node:readline";

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith("--")) ?? "agy";
const sendPrompt = args.includes("--prompt");

const configs = {
	agy: {
		command: "agy",
		args: ["acp"],
	},
	cursor: {
		command: "agent",
		args: ["acp"],
	},
};

const cfg = configs[target];
if (!cfg) {
	console.error(`Unknown target "${target}". Use "agy" or "cursor".`);
	process.exit(1);
}

const child = spawn(cfg.command, cfg.args, {
	stdio: ["pipe", "pipe", "pipe"],
	shell: process.platform === "win32",
});

let nextId = 1;
const pending = new Map();
const events = [];

function send(msg) {
	child.stdin.write(JSON.stringify(msg) + "\n");
}

function request(method, params) {
	const id = nextId++;
	return new Promise((resolve, reject) => {
		pending.set(id, { resolve, reject, method });
		send({ jsonrpc: "2.0", id, method, params });
	});
}

const rl = readline.createInterface({ input: child.stdout });
rl.on("line", (line) => {
	let msg;
	try {
		msg = JSON.parse(line);
	} catch {
		return;
	}
	if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
		const entry = pending.get(msg.id);
		if (entry) {
			pending.delete(msg.id);
			if (msg.error) entry.reject(new Error(`${entry.method}: ${JSON.stringify(msg.error)}`));
			else entry.resolve(msg.result);
		}
		return;
	}
	if (msg.method === "elicitation/create") {
		console.log("[SMOKE] Received elicitation/create:", JSON.stringify(msg.params, null, 2));
		events.push({ type: "elicitation/create", params: msg.params });
		send({ jsonrpc: "2.0", id: msg.id, result: { action: "decline" } });
		return;
	}
	if (msg.method === "cursor/ask_question") {
		console.log("[SMOKE] Received cursor/ask_question:", JSON.stringify(msg.params, null, 2));
		events.push({ type: "cursor/ask_question", params: msg.params });
		send({
			jsonrpc: "2.0",
			id: msg.id,
			result: { outcome: { outcome: "skipped", reason: "smoke test" } },
		});
		return;
	}
	if (msg.method === "session/update") {
		const kind = msg.params?.update?.sessionUpdate;
		if (kind === "plan" || kind === "plan_update" || kind === "plan_removed") {
			console.log(`[SMOKE] Received ${kind}:`, JSON.stringify(msg.params.update));
			events.push({ type: kind, update: msg.params.update });
		}
	}
});

child.stderr.on("data", (chunk) => {
	const text = chunk.toString().trim();
	if (text) console.error(`[stderr] ${text}`);
});

const timeout = setTimeout(() => {
	console.error("[SMOKE] Timed out.");
	child.kill();
	process.exit(1);
}, sendPrompt ? 60000 : 15000);

try {
	const initResult = await request("initialize", {
		protocolVersion: 1,
		clientCapabilities: {
			fs: { readTextFile: false, writeTextFile: false },
			terminal: true,
			plan: {},
			elicitation: { form: {} },
		},
		clientInfo: {
			name: "obsidian-agent-client-smoke",
			title: "Agent Client Smoke",
			version: "0.0.0",
		},
	});
	console.log(`[SMOKE] ${target} initialize OK:`, JSON.stringify(initResult.agentInfo ?? {}));

	if (sendPrompt) {
		const session = await request("session/new", {
			cwd: process.cwd(),
			mcpServers: [],
		});
		console.log(`[SMOKE] session/new OK: ${session.sessionId}`);
		await request("session/prompt", {
			sessionId: session.sessionId,
			prompt: [
				{
					type: "text",
					text: "Use your ask_question / question tool to ask me one simple multiple-choice question: 'Pick a color' with options Red and Blue. Do not modify any files.",
				},
			],
		});
		console.log(`[SMOKE] Events captured: ${events.map((e) => e.type).join(", ") || "(none)"}`);
	}
} catch (err) {
	console.error(`[SMOKE] FAILED for ${target}:`, err.message);
	process.exitCode = 1;
} finally {
	clearTimeout(timeout);
	child.kill();
}
