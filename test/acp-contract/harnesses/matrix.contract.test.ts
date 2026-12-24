// @vitest-environment jsdom
import { defineAcpContractSuite } from "../suite";
import { antigravityAdapter } from "./antigravity.adapter";
import { claudeCodeAdapter } from "./claude-code.adapter";
import { codexAdapter } from "./codex.adapter";
import { cursorAdapter } from "./cursor.adapter";

defineAcpContractSuite(antigravityAdapter);
defineAcpContractSuite(cursorAdapter);
defineAcpContractSuite(claudeCodeAdapter);
defineAcpContractSuite(codexAdapter);
