# ACP Protocol Behavior Tree

Canonical 9-tree × 4-layer expectation map for `obsidian-agent-client`'s Agent Client Protocol (ACP) implementation and contract test suite (`test/acp-contract/`).

## Architecture Layers

Every ACP protocol flow is verified across four layers plus persistence and export:

| Layer | Name | Primary Modules | Responsibility |
| --- | --- | --- | --- |
| **L1** | Wire / SDK | `ndJsonStream` → `AcpClient`, `AcpHandler`, `AcpTypeConverter`, `PermissionManager`, `ElicitationManager`, `TerminalManager`, `cursor-extensions.ts` | JSON-RPC framing, capability negotiation, `sessionId` filtering, rawInput normalization, permission/elicitation FIFO queues, terminal lifecycle |
| **L2** | Domain State | `message-state.ts` (`applySingleUpdate`, `mergeToolCallContent`), `session-state.ts`, `composer-send-queue.ts` | Immutable `ChatMessage[]` & `ChatSession` state transitions, tool call merging, nested subagent attachment, composer flush gates |
| **L3** | Turn & Verbosity Projection | `trace-turn.ts` (`segmentAssistantTurns`, `collectVisibleTurnRows`, `pickFinalThoughtIndex`), `trace-verbosity.ts` (`hidden` / `compact` / `full`) | Turn segmentation, working-buffer folding (`hidden`), kind grouping + final thought (`compact`), full trace (`full`), plan & permission promotion |
| **L4** | Rendered UI DOM, Persistence & Export | `TurnTraceRenderer`, `MessageBubble`, `PlanBlock`, `ToolCallBlock`, `ElicitationBlock`, `PermissionBanner`, `SessionStorage`, `ChatExporter` | Accessible DOM rendering (`MarkdownRenderer`, no `innerHTML`), expand/collapse defaults, session JSON persistence, Obsidian Markdown export |

---

## The 9 Core Behavior Trees

### 1. Session Lifecycle & `sessionId` Isolation

- **L1:** `initialize` negotiates capabilities (`fs.readTextFile: false`, `fs.writeTextFile: false`, `terminal: true`, `_meta["subagent-transcript"]: true`). `session/new` (or `session/load` / `session/resume` / `session/fork`) returns `sessionId` and initial controls. `AcpHandler.emitSessionUpdate()` drops any `session/update` whose `sessionId` does not match `getCurrentSessionId()` when a current session is active. `session/cancel` cancels active permissions and pending elicitations via `PermissionManager.cancelAll()` and `ElicitationManager.cancelAll()`.
- **L2:** `ChatSession.sessionId` tracks the active session; `session/new` resets message state cleanly; foreign session updates never mutate `ChatMessage[]`.
- **L3:** Turn segmentation only sees messages belonging to the active session.
- **L4:** UI renders only the active session's turns; `SessionStorage` stores transcripts keyed by `sessionId`.

### 2. Session Controls & Metadata

- **L1:** `AcpTypeConverter.toSessionResult()` and `AcpHandler.sessionUpdate()` convert `configOptions` (`select` / grouped `select` / `boolean`), legacy `modes`, `availableCommands`, `session_info_update` (`title`, `updatedAt`), and `usage_update` (`used`, `size`, `cost`).
- **L2:** `session-state.ts` (`applyLegacyValue`, `tryRestoreConfigOption`, `restoreSavedConfigOptions`) restores saved config options by category or option id while ignoring unknown/stale values.
- **L3:** Control updates do not inject spurious assistant turn rows.
- **L4:** `ChatHeader`, `SearchableModelDropdown`, `SessionModeModal`, and context usage indicators reflect updated metadata; `SessionStorage` persists session title and timestamps.

### 3. Prompting & Streaming Text / Thought

- **L1:** `agent_message_chunk`, `agent_thought_chunk`, and `user_message_chunk` (text blocks) emit typed `SessionUpdate` events.
- **L2:**
  - `agent_message_chunk` appends to the trailing `text` block of the active assistant message.
  - `agent_thought_chunk` appends to the trailing `agent_thought` block of the active assistant message.
  - `user_message_chunk` is ignored during live turns when the user message is already present (live-echo suppression, e.g. Antigravity), and replayed into `role: "user"` messages during `session/load` / `session/resume` history replay.
- **L3:**
  - `hidden`: `agent_thought` items fold into `hiddenBuffer`; only answer `text` stays top-level.
  - `compact`: `pickFinalThoughtIndex` promotes the final `agent_thought` (or completed `think` tool) before trailing answer text to `finalThought` (collapsed by default); earlier thoughts fold into `compactGroups`.
  - `full`: all thoughts render in order with `thoughtExpandedByDefault("full") === true`.
- **L4:** Answer text renders via `.agent-client-markdown-text-renderer`; thoughts render in `.agent-client-collapsible-thought`.

### 4. Plans & User-Facing Plan / Artifact Documents

Covers native ACP plans and harness tool-emitted plan documents:
- **ACP v1 `plan`:** `entries` (`content`, `status`, `priority`) stored as `{ type: "plan", kind: "items", entries }`.
- **ACP v2 `plan_update`:** `kind: "items" | "markdown" | "file"` keyed by `planId` (`update` / upsert on `planId`); `plan_removed` removes the matching `planId`.
  - `kind: "file"`: vault-relative URIs render a clickable link button; out-of-vault `file://` URIs on desktop read and render the `.md` file inline as formatted Markdown (capped, cancellation-safe, graceful path fallback if unreadable).
- **Tool-emitted plan / artifact documents:**
  - Antigravity `write_file` / `edit` with `rawInput.ArtifactMetadata.UserFacing === true` or brain artifact paths (`plan.md`, `implementation_plan.md`, `walkthrough.md`, `task.md`, `*.plan.md`).
  - Cursor `cursor/create_plan` / `createPlan` / `*.plan.md` / `/.cursor/plans/`.
  - Claude Code `/.claude/plans/*.md` / `ExitPlanMode` (`rawInput.plan`).
  - Generic exact `plan.md` / `implementation_plan.md` (without false-matching unrelated notes like `Notes/project plan.md`).
- **L3:**
  - Never hidden in `hiddenBuffer` (`isHiddenTraceItem` returns `false`).
  - Never grouped into `Edited N files` in `compact` (`isCompactGroupingExcluded` excludes plan documents).
  - Never folded behind a click (`shouldFoldToolDetails` returns `false` across `hidden`, `compact`, and `full`).
  - Excluded from `pickFinalThoughtIndex` so plan cards are not misclassified as thinking.
- **L4:**
  - Rendered via `PlanBlock` or `ToolCallBlock` (`PlanDocumentBlock`) with `.agent-client-markdown-text-renderer` — **never** raw green `+` `.agent-client-diff-line` diffs.
  - Visible and expanded by default in `hidden`, `compact`, and `full`.
  - **Local artifact image resolution (desktop):** `resolveLocalArtifactImages` rewrites `![alt](path)` inside the artifact file's own canonical directory (`realpath` prefix check, blocking `..` traversal) to `data:<mime>;base64,...` before `MarkdownRenderer`.
  - **Header actions (`.agent-client-plan-document-actions`):** `Copy` (`.agent-client-plan-document-copy`) and collision-safe `Save to vault` (`.agent-client-plan-document-save`, creating `plan.md`, `plan_2.md`, ...) call `e.stopPropagation()` so clicking never collapses the card.
  - **Feedback `Approve` shortcut:** When `RequestFeedback: true` and `onQuickReply` is wired (both sidebar and floating views), `.agent-client-plan-document-approve` sends `"Approve"` once, disables/marks `"Approved"`, and stays disabled while `isSending` is true; absent when `RequestFeedback` is false.
  - Exported in `ChatExporter` as readable markdown / `> [!plan]` callouts rather than raw diff blocks.

### 5. Interactive Questions / Elicitations

- **L1:**
  - `elicitation/create` (`mode: "form"`) routes through `ElicitationManager` and `AcpTypeConverter.toElicitationFields()`, supporting `single_select`, `multi_select`, `string`, `number`/`integer`, `boolean`, and companion `*_other` / `*_custom` write-in fields.
  - `cursor/ask_question` normalizes to the same `ElicitationField[]` and `ElicitationManager.requestCustom()` queue.
  - `mode: "url"` or empty/unsupported schemas are declined (`{ action: "decline" }`).
  - **Never auto-approved:** `autoAllowPermissions` never auto-approves elicitations.
  - **FIFO queue:** multiple concurrent elicitations queue; only the head is `isActive: true`; resolving/cancelling activates the next.
- **L2:** `elicitation_request` / `elicitation_update` attach and update `ElicitationMessageContent` in `ChatMessage[]`. `canFlushComposerSend()` blocks queued composer sends while `hasActiveElicitation` is true.
- **L3:** Active and resolved elicitations remain visible top-level rows in `hidden`, `compact`, and `full`.
- **L4:** `ElicitationBlock` supports single-question and multi-step navigation (preserving drafts across steps), integrated `Other` write-in input, `Submit` / `Decline` / `Cancel`, `Escape` key cancellation, and resolved summary display.

### 6. Permissions

- **L1:** `session/request_permission` routes through `PermissionManager`:
  - `autoAllow: true` immediately resolves with the first `allow_once` / `allow_always` option without queuing UI.
  - `autoAllow: false` enqueues in FIFO order (`isActive: true` only on head), emits `tool_call` with `permissionRequest`, and activates the next queued item upon `respond()` or cancels all on `cancelAll()`.
- **L2:** `canFlushComposerSend()` blocks queued composer sends while `hasActivePermission` is true.
- **L3:** Active permission requests stay promoted outside `hiddenBuffer` and `compactGroups` (`isHiddenTraceItem` returns `false`, `shouldFoldToolDetails` returns `false`) across `hidden`, `compact`, and `full`.
- **L4:** `PermissionBanner` / `ToolCallBlock` displays options unfolded with clear active vs. resolved state.

### 7. Tool Calls, Diffs, Images, Commands, Failure/Abort Analysis & Verbosity Grouping

- **L1:** `tool_call` and `tool_call_update` normalize `rawInput` / `rawOutput` (including stringified JSON like Antigravity's `CommandLine`) and convert `diff`, `terminal`, `content` (text), and `image` blocks.
- **L2:** `mergeToolCallContent()` merges incremental updates, replaces prior diffs when new diffs arrive, concatenates adjacent text blocks, and preserves existing fields when update fields are `undefined`.
- **L3:**
  - `extractToolCommand()` reads `CommandLine` (Antigravity) and `command` + `args` (Cursor/ACP).
  - `countFailedToolCalls()` distinguishes `lenient` (explicit error/exit) vs. `strict` (unexplained failures/aborts).
  - `hidden`: noisy tools fold into `hiddenBuffer`.
  - `compact`: consecutive noisy tools group by kind via `groupTraceContent()`.
  - `full`: all tools render individually with expanded details.
- **L4:** `ToolCallBlock` renders code diffs with `.agent-client-diff-line` (unlike plan documents), images, terminal output, and command headers.

### 8. Subagents & Nested Transcripts

- **L1:**
  - `_meta` (`parentToolUseId`, `subagent`, e.g. Claude Code `_meta.claudeCode.parentToolUseId`) tags child updates with `parentToolUseId`.
  - `cursor/task` normalizes to subagent `tool_call` updates.
  - `invoke_subagent` (single or batch `Subagents[]`, e.g. Antigravity) is recognized as a subagent tool call (`isSubagentToolCall`, `countSubagentsInCall`).
- **L2:** `applySingleUpdate()` attaches child tool calls, `agent_message_chunk`, and `agent_thought_chunk` with `parentToolUseId` into the parent tool call's `nestedCalls` rather than creating top-level messages.
- **L3:**
  - `hidden`: in-flight subagent activity surfaces in `hiddenBufferActiveLabel()`.
  - `compact`: subagent tool calls stay ungrouped (each subagent call is its own row rather than collapsed into generic `other` groups).
  - `full`: parent and nested transcript render expanded.
- **L4:** `ToolCallBlock` renders nested calls and subagent status cleanly.

### 9. Persistence & Markdown Export Parity

- **L2/L4 (`SessionStorage`):** Saving and loading a session round-trips `ChatMessage[]`, `plan` / `plan_update`, `elicitation` (including `response`), `tool_call` (including `nestedCalls` and plan documents), and session metadata (`title`, `cwd`, `createdAt`, `updatedAt`).
- **L4 (`ChatExporter`):** Exporting `ChatMessage[]` to Markdown produces valid YAML frontmatter, preserves user/assistant turns, exports plan documents as readable markdown / `> [!plan]` callouts (never raw `` ```diff `` `+` lines), and includes elicitation summaries and subagent/tool outputs.
