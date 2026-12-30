import { defineHarness } from "../shared/define-harness";
import { SESSION_AUTH_NONE } from "../shared/session-auth-policy";
import { checkNpmPackageUpdate } from "../shared/update-check";
import { codexPreset } from "./preset";

const CODEX_NPM_PACKAGE = "@agentclientprotocol/codex-acp";

export const codexHarness = defineHarness(codexPreset, {
	sessionAuthPolicy: SESSION_AUTH_NONE,
	updateCheck: {
		kind: "npm",
		installCommand: `npm install -g ${CODEX_NPM_PACKAGE}@latest`,
		check: (ctx) =>
			checkNpmPackageUpdate(CODEX_NPM_PACKAGE, ctx.agentInfo?.version),
	},
});
