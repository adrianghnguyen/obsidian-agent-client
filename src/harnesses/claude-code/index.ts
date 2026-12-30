import { defineHarness } from "../shared/define-harness";
import { SESSION_AUTH_NONE } from "../shared/session-auth-policy";
import { checkNpmPackageUpdate } from "../shared/update-check";
import { claudeCodePreset } from "./preset";

const CLAUDE_CODE_NPM_PACKAGE = "@agentclientprotocol/claude-agent-acp";

export const claudeCodeHarness = defineHarness(claudeCodePreset, {
	sessionAuthPolicy: SESSION_AUTH_NONE,
	updateCheck: {
		kind: "npm",
		installCommand: `npm install -g ${CLAUDE_CODE_NPM_PACKAGE}@latest`,
		check: (ctx) =>
			checkNpmPackageUpdate(CLAUDE_CODE_NPM_PACKAGE, ctx.agentInfo?.version),
	},
});
