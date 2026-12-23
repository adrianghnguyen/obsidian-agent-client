import type { PresetAgentDefinition } from "../shared/preset-types";
import { ANTIGRAVITY_CLI_ACP_ARGS, ANTIGRAVITY_CLI_NAME } from "./paths";

export const antigravityPreset: PresetAgentDefinition = {
	presetId: "antigravity",
	defaultDisplayName: "Antigravity",
	defaultCommand: ANTIGRAVITY_CLI_NAME,
	defaultArgs: [...ANTIGRAVITY_CLI_ACP_ARGS],
	absorbsCustomAgentId: "antigravity",
	installHint: {
		default:
			"curl -fsSL https://antigravity.google/cli/install.sh | bash (or run agy update if already installed)",
		nativeWindows:
			"Install Antigravity CLI (agy.exe) or run agy update if already installed",
	},
	settingsCopy: {
		pathDesc:
			"Path to the Antigravity CLI (agy) on this computer (not synced). Leave as agy to auto-detect when you connect. Auto-detect saves this device only.",
	},
	docsPage: "antigravity",
};
