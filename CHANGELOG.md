# Changelog

High-level overview of user-facing changes on this fork. Keep entries short — what users get, not implementation detail.

## [Unreleased]

## 0.43.0-beta.1

Polish the model picker for Antigravity Orchestrator models with a `Managed` pill, immediate single-step selection, and clear hover tooltips.

### Added

- **Orchestrator `Managed` badge & tooltip** — Labels `Orchestrator (Neon)` and `Orchestrator (Carbon)` with a subtle `Managed` pill and explains via tooltip and screen-reader `aria-label` that effort defaults to High, selecting skips Thinking Level, and Planner/Executor settings can be configured in `agy` with `/model`.

### Fixed

- **Immediate single-step selection for Orchestrator** — Clicking or pressing `Enter` on `Orchestrator (Neon)` / `(Carbon)` closes the picker cleanly without briefly flashing the Thinking Level step, and `ArrowRight` is guarded cleanly in both compact and searchable (>10 models) modes.
- **Single-line popover header** — Added `triggerTitle` so the detailed tooltip appears on hover without wrapping inside the open model picker header.

## 0.42.0

In-chat update notifications for Antigravity CLI and Cursor CLI, backed by a harness registry contract test.

### Added

- **Antigravity CLI update notifications** — Checks `antigravity.google/api/releases.json` when connecting to Antigravity and displays the in-chat update banner with `agy update` and a release notes link when a newer CLI version is available.
- **Cursor CLI update notifications** — Probes the installed Cursor CLI version (`agent --version`) and checks Cursor's published release version using non-browser headers, displaying the in-chat update banner with `agent update` even when Cursor omits `agentInfo` during ACP init.
- **Harness update-check contract test** — Ensures every registered harness declares a valid update check strategy (npm, release JSON, or install script).

## 0.41.6

Show spinning working icons whenever subagents or tools are still running or awaiting results, center empty chats, cap mid-stream spacer gaps while waiting, and align streaming replies cleanly at the top without prompt peek or spurious `Jump to top` overlays.

### Fixed

- **Active tool and subagent working spinners** — In-progress and pending tool calls (including subagents) now display a spinning loader icon in Full, Compact, and Hidden views (even when decorative icons are turned off), using clear blue active contrast on light themes and honoring reduced-motion settings.
- **Hidden mode while awaiting dispatched subagents** — Keeps the turn buffer active with a spinning icon and `"Awaiting subagent results…"` while a turn with a dispatched subagent is still open, including when interim text streams before the turn ends.
- **Tab and status-bar busy state for post-turn subagents** — Keeps session tabs and the status bar showing a working spinner (and defers unread/completion notification) when a live subagent stays active after a reply finishes, without mixing a blue unread glow onto a spinning icon.
- **Cancelled in-flight tool calls** — Marks cancelled active tool calls in the latest turn as `"Cancelled"` (instead of leaving them spinning forever or labeling them `"Not run"` / `"Failed"`).
- **Empty-chat and mid-conversation dead space** — Vertically centers the empty-state prompt in both floating and sidebar chats, disables the bottom stream-downwards spacer whenever no user prompt exists yet, caps the spacer at `96px` while waiting before a reply begins, and collapses it to `0px` once a turn finishes.
- **Streaming reply top alignment & `Jump to top` offset** — Lifts the `96px` cap once reply text begins streaming and aligns the reply jump to `0px` top inset so the preceding user prompt does not peek above the reply, and includes the scroll container's `16px` top padding in `updateJumpToTop` metrics so `Jump to top` does not overlap a reply already flush at the top edge.

## 0.41.4

Toolbar hotkey popover tooltips, wider active-note attached pill, and clickable vault files in conversation.

### Fixed

- **Toolbar hotkey popover tooltips** — Added `aria-label` and `data-tooltip-position="top"` alongside `title` on the Model/Effort picker and all sibling toolbar selectors (mode, verbosity, and config dropdowns), refreshing synchronously on hover/focus so Obsidian's popover tooltip reflects bound, changed, or unbound hotkeys immediately.
- **Active-note attached pill width & tooltip** — Removed premature width compression on the merged active-note pill so it expands to its natural width up to the composer row width, and added the full note name (and selection line range when present) to its tooltip and `aria-label`.

### Added

- **Clickable vault files in conversation** — Clicking assistant message footer pills or in-vault file paths shown on tool call cards (edit, read, etc.) focuses an already-open tab for that file or opens a new tab otherwise, jumping to line numbers or headings when present. Out-of-vault and missing paths remain plain text.

## 0.41.2

Anchor the floating "Add to context" selection pill at the end of the highlighted text instead of centered above the selection box.

### Fixed

- **Selection pill placement** — Positioned the floating `Add to context` pill directly below and right-aligned to the end of the highlighted block (skipping empty trailing rects, flipping above near the bottom edge, and clamping within the message pane), and tracked mouse releases outside the scroll area.

## 0.41.0

Keyboard-driven Model & Effort selector with customizable hotkey, arrow navigation, and live hotkey tooltips.

### Added

- **Select model & effort command + hotkey tooltips** — Registered the `Select model & effort` command (`select-model-effort`) so you can open, step through, or close the Model/Effort picker from any focused chat panel, and surfaced your bound hotkey in the toolbar selector tooltip.
- **Full arrow-key & Home/End picker navigation** — Added `ArrowUp`/`ArrowDown`, `Home`/`End`, and `ArrowLeft`/`Backspace` navigation across the unified two-step Model → Effort dropdown and standalone selectors, plus inline pin toggling with keyboard focus preservation.

## 0.40.0

Quote selected text from any chat message, plan, or tool card directly into your next reply's context.

### Added

- **Select chat text to add to response context** — Highlighting text in the chat message list surfaces a floating `Add to context` pill (plus right-click menu item and `Mod+Shift+L` / palette command `Add selected chat text to response context`) with full sidebar and floating window parity.
- **Stackable composer quote chips** — Selected snippets stack as removable `Quote: "..."` chips above the input box with source attribution (`plan.md`, `Thinking`, `Tool: ...`, `Your message`, `Assistant reply`), deduplication, draft preservation, and `<selected_context>` XML prompt injection without cluttering the textarea.

## 0.39.0

Cross-harness plan and artifact document rendering, one-click plan actions, local artifact images, and a harness-agnostic ACP behavior tree contract suite.

### Added

- **Inline Markdown rendering for plan & artifact documents** — Renders Antigravity `plan.md` / `implementation_plan.md` / `walkthrough.md` / `task.md` (`UserFacing` artifacts), Cursor `Create Plan` / `*.plan.md`, Claude Code `~/.claude/plans/*.md` / `ExitPlanMode`, generic `plan.md`, and out-of-vault ACP `file://` plans as expanded Markdown cards across Hidden, Compact, and Full modes (instead of raw green `+` diffs or collapsed tool blocks).
- **Plan card actions & local artifact images** — Added header `Copy` and collision-safe `Save to vault` buttons, a lightweight `Approve` button when feedback is requested, and desktop-only local image embedding (`walkthrough.md` screenshots) scoped strictly to the artifact's directory.
- **ACP contract suite & live conformance probe** — Added `docs/reference/acp-behavior-tree.md`, 90 harness-agnostic contract tests across `acp-standard`, Antigravity, Cursor, Claude Code, and Codex, plus `npm run probe:acp` (`scripts/probe-acp-conformance.mjs`).

### Fixed

- **Markdown export & virtual-list stability** — Exported plan/artifact tool calls as readable `> [!plan]` callouts rather than raw diff blocks, fixed plan header action alignment and ARIA button nesting, and reset virtualized row measurements when switching trace verbosity.

## 0.38.0

Promote `0.38.0-beta.1` to stable.

### Changed

- **Unified Model & Effort selector** — When an agent exposes both a model and an effort/thinking-level selector, the toolbar combines them into a single `<Model> · <Effort>` chip. Picking a model transitions straight to the effort step (with a `← <Model>` back header and `ArrowLeft`/`Backspace` navigation), while keeping independent per-row pins and honest partial-pin vs. full-pin indicators.
- **Hold `×` to unpin and close pinned floating tabs** — Holding the `×` button on a pinned floating chat tab arms it (red pill and ring) and unpins + closes the session on release. Removed long-press-to-close from the tab body so pausing before a dock drag never accidentally closes or unpins a tab.

### Fixed

- **Tab close keyboard & button styling polish** — Pressing `Enter`/`Space` on an unpinned tab's `×` closes it, short-clicking or pressing `Enter`/`Space` on a pinned tab's `×` shows a hold-to-unpin-and-close hint, and armed/back/close button styles now override Obsidian's default button box-shadow and background cleanly.

## 0.38.0-beta.1

Unified two-step Model → Thinking Level selector and hold-`×` unpin-and-close for pinned floating chat tabs.

### Changed

- **Unified Model & Effort selector** — When an agent exposes both a model and an effort/thinking-level selector, the toolbar combines them into a single `<Model> · <Effort>` chip. Picking a model transitions straight to the effort step (with a `← <Model>` back header and `ArrowLeft`/`Backspace` navigation), while keeping independent per-row pins and honest partial-pin vs. full-pin indicators.
- **Hold `×` to unpin and close pinned floating tabs** — Holding the `×` button on a pinned floating chat tab arms it (red pill and ring) and unpins + closes the session on release. Removed long-press-to-close from the tab body so pausing before a dock drag never accidentally closes or unpins a tab.

### Fixed

- **Tab close keyboard & button styling polish** — Pressing `Enter`/`Space` on an unpinned tab's `×` closes it, short-clicking or pressing `Enter`/`Space` on a pinned tab's `×` shows a hold-to-unpin-and-close hint, and armed/back/close button styles now override Obsidian's default button box-shadow and background cleanly.

## 0.37.4

Promote `0.37.4-beta.2` to stable.

### Changed

- **Inline pins inside Model & Effort dropdowns** — Replaced the standalone toolbar pin button with per-row blue pin toggles inside both the Model and Thinking Level / Effort dropdowns, so you can see and change the pinned default for new chats independently of the active chat selection.
- **Blue pinned chip indicator** — Closed Model and Effort chips show a small filled blue pin and blue label whenever the active value matches the pinned default, and include `(default: <value>)` in the hover tooltip when switched away mid-chat.

### Fixed

- **Instant pin reactivity** — Pin changes from either dropdown or Settings now update open chat panels immediately instead of waiting for another update or new window.
- **Dropdown keyboard & accessibility polish** — Inline-pin popovers use valid `dialog` / `list` / `listitem` roles, clean `aria-pressed` labels, `ArrowUp`/`ArrowDown` navigation, `Escape` closing from any control with focus returned to the chip, and visible `:focus-visible` outlines.

## 0.37.4-beta.2

Pin your default model and thinking level independently right inside each dropdown menu.

### Changed

- **Inline pins inside Model & Effort dropdowns** — Replaced the standalone toolbar pin button with per-row blue pin toggles inside both the Model and Thinking Level / Effort dropdowns, so you can see and change the pinned default for new chats independently of the active chat selection.
- **Blue pinned chip indicator** — Closed Model and Effort chips show a small filled blue pin and blue label whenever the active value matches the pinned default, and include `(default: <value>)` in the hover tooltip when switched away mid-chat.

### Fixed

- **Dropdown keyboard & accessibility polish** — Inline-pin popovers use valid `dialog` / `list` / `listitem` roles, clean `aria-pressed` labels, `ArrowUp`/`ArrowDown` navigation, `Escape` closing from any control with focus returned to the chip, and visible `:focus-visible` outlines.

## 0.37.4-beta.1

Make the model and thinking-level pin button update immediately, show blue when active, and distinguish when your current selection differs from the pinned default.

### Fixed

- **Instant pin reactivity** — Clicking the toolbar pin button (or updating pinned defaults in Settings) now updates the chat toolbar immediately instead of waiting for a model change or new window.
- **Blue pinned state & cleaner contrast** — Pinned defaults now highlight in blue (matching unread accents across themes, including light themes like Everforest) with a filled pin icon and no default Obsidian button box-shadow cluttering the unpinned state.
- **Diverged pin cue** — When a different model or thinking level is pinned for new chats, the pin button shows a blue outline and border with a clear tooltip so switching mid-chat does not look like the pin disappeared.

## 0.37.2

Promote `0.37.2-beta.1` to stable.

### Fixed

- **Floating window top safe-area inset** — Clamps floating window `y` (and oversized `height`) below the visible `.titlebar` / `.workspace-tab-header-container` chrome (`+ 4px` margin, capped at `120px`), auto-rescuing saved `y: 0` layouts on open and resize while ignoring collapsed sidebar tab headers.
- **Electron drag-region isolation** — Added `-webkit-app-region: no-drag;` on `.agent-client-floating-window` so OS titlebar dragging cannot hijack drags on the floating window's header bar.

## 0.37.2-beta.1

Prevent the floating chat window from sliding behind Obsidian's top navigation bar / titlebar and becoming hard to drag.

### Fixed

- **Floating window top safe-area inset** — Clamps floating window `y` (and oversized `height`) below the visible `.titlebar` / `.workspace-tab-header-container` chrome (`+ 4px` margin, capped at `120px`), auto-rescuing saved `y: 0` layouts on open and resize while ignoring collapsed sidebar tab headers.
- **Electron drag-region isolation** — Added `-webkit-app-region: no-drag;` on `.agent-client-floating-window` so OS titlebar dragging cannot hijack drags on the floating window's header bar.

## 0.37.0

Promote `0.37.0-beta.1` to stable.

### Added

- **Whisper hotkey auto-takeover** — When voice input is enabled and an Agent Client chat view has DOM focus, a native Obsidian keymap `Scope` intercepts both `agent-client:voice-input-toggle` and `whisper:start-stop-recording` (respecting explicit `[]` unbinds, custom bindings, repeat, and IME composition) so Whisper never fires while you are dictating in chat, and continues handling `Ctrl+M` everywhere else.
- **Focus-gated voice toggle command** — `agent-client:voice-input-toggle` now uses `checkCallback` gated on DOM focus (or the Command Palette) and targets only the active chat view when multiple chats are open.

### Improved

- **Left-side microphone placement** — Moved the inline voice button to the left of the textarea across sidebar, floating, and embedded chats (`12px` left rail, `4px` gap to textarea), and added a visible `:focus-visible` ring for keyboard navigation.

## 0.37.0-beta.1

Move the voice input microphone button to the left side of the composer and automatically take over Whisper's recording hotkey (`Ctrl+M` / `Cmd+M`) while an Agent Client chat view has DOM focus.

### Added

- **Whisper hotkey auto-takeover** — When voice input is enabled and an Agent Client chat view has DOM focus, a native Obsidian keymap `Scope` intercepts both `agent-client:voice-input-toggle` and `whisper:start-stop-recording` (respecting explicit `[]` unbinds, custom bindings, repeat, and IME composition) so Whisper never fires while you are dictating in chat, and continues handling `Ctrl+M` everywhere else.
- **Focus-gated voice toggle command** — `agent-client:voice-input-toggle` now uses `checkCallback` gated on DOM focus (or the Command Palette) and targets only the active chat view when multiple chats are open.

### Improved

- **Left-side microphone placement** — Moved the inline voice button to the left of the textarea across sidebar, floating, and embedded chats (`12px` left rail, `4px` gap to textarea), and added a visible `:focus-visible` ring for keyboard navigation.

## 0.36.0

Promote `0.36.0-beta.1` to stable.

### Added

- **Antigravity `invoke_subagent` detection and role titles** — Recognizes `Running invoke_subagent` / `rawInput.Subagents` batches, replaces generic titles with subagent roles (or batch counts like `6 subagents: … (+5 more)`), and shows an expandable role + type list in `ToolCallBlock`.
- **`_meta.antigravity` subagent metadata parsing** — Extracts `parentToolUseId`, `subagent`, and `title` from `_meta.antigravity` alongside root and `_meta.claudeCode`.

### Improved

- **Subagent working indicators in Hidden & Compact** — Tracks in-flight status recursively across `nestedCalls`, displays `Subagent working: <Role>…` / `<N> subagents working…` (and `Ran <N> subagents` when finished) in Hidden mode, and shows `Subagent · Working` with loader icon in Compact/Full modes.
- **Tool-call badge contrast** — Uses `oklch` foreground contrast on `.agent-client-message-tool-call-badge` so pale-accent themes like Everforest Light remain legible.

## 0.36.0-beta.1

Detect Antigravity `invoke_subagent` calls (single and batched), display role titles and expandable subagent lists, and show explicit subagent working indicators in Hidden and Compact modes.

### Added

- **Antigravity `invoke_subagent` detection and role titles** — Recognizes `Running invoke_subagent` / `rawInput.Subagents` batches, replaces generic titles with subagent roles (or batch counts like `6 subagents: … (+5 more)`), and shows an expandable role + type list in `ToolCallBlock`.
- **`_meta.antigravity` subagent metadata parsing** — Extracts `parentToolUseId`, `subagent`, and `title` from `_meta.antigravity` alongside root and `_meta.claudeCode`.

### Improved

- **Subagent working indicators in Hidden & Compact** — Tracks in-flight status recursively across `nestedCalls`, displays `Subagent working: <Role>…` / `<N> subagents working…` (and `Ran <N> subagents` when finished) in Hidden mode, and shows `Subagent · Working` with loader icon in Compact/Full modes.
- **Tool-call badge contrast** — Uses `oklch` foreground contrast on `.agent-client-message-tool-call-badge` so pale-accent themes like Everforest Light remain legible.

## 0.35.0

Promote `0.35.0-beta.1` to stable.

### Added

- **Step-by-step multi-question prompts** — Prompts with 2+ questions now render one question at a time with `Question X of N` progress dots, `Back`/`Next`/`Submit` navigation, and preserved drafts so cards fit comfortably in floating chat windows and short sidebars.
- **Interactive questions prompt injection toggle** — Added **Settings → Prompt Injection → Interactive questions** (default on) reminding agents to use their interactive question/elicitation tool (e.g. `ask_question`) instead of plain-text option lists.

### Fixed

- **System prompt append on `load` / `resume` / `fork`** — Sends `_meta.antigravity.systemPrompt.append` across session load, resume, and fork RPCs as well as `session/new`.
- **Low-contrast accent styling on interactive questions** — Uses automatic `oklch` foreground contrast for Submit/Next (enabled and disabled) and a mixed accent border/radio color so themes like Everforest Light, Material Gruvbox, and Minimal remain legible.
- **Reactive `showEmojis` in `ElicitationBlock`** — Subscribes to `settingsService` so toggling emojis updates already-mounted question cards live.

## 0.35.0-beta.1

Compact step-by-step wizard for multi-question prompts, interactive-question prompt reminder, `systemPrompt.append` on loaded/resumed/forked sessions, accent contrast fixes, and reactive `showEmojis`.

### Added

- **Step-by-step multi-question prompts** — Prompts with 2+ questions now render one question at a time with `Question X of N` progress dots, `Back`/`Next`/`Submit` navigation, and preserved drafts so cards fit comfortably in floating chat windows and short sidebars.
- **Interactive questions prompt injection toggle** — Added **Settings → Prompt Injection → Interactive questions** (default on) reminding agents to use their interactive question/elicitation tool (e.g. `ask_question`) instead of plain-text option lists.

### Fixed

- **System prompt append on `load` / `resume` / `fork`** — Sends `_meta.antigravity.systemPrompt.append` across session load, resume, and fork RPCs as well as `session/new`.
- **Low-contrast accent styling on interactive questions** — Uses automatic `oklch` foreground contrast for Submit/Next (enabled and disabled) and a mixed accent border/radio color so themes like Everforest Light, Material Gruvbox, and Minimal remain legible.
- **Reactive `showEmojis` in `ElicitationBlock`** — Subscribes to `settingsService` so toggling emojis updates already-mounted question cards live.

## 0.34.1

Promote the `0.34.1-beta.1`–`0.34.1-beta.14` series to stable.

### Added

- **Antigravity system prompt append** — Sends enabled `promptInjection` instructions via `_meta.antigravity.systemPrompt.append` on `session/new` when supported (keeping `session/load` replay and slash commands clean).
- **Pinned default model & effort per harness** — Pin/unpin the current model and effort level from the chat toolbar or configure them in Settings, plus the Antigravity `useG1Credits` toggle.
- **Unified `agy acp` CLI** — Switched Antigravity to `agy acp --process-per-session` and removed the legacy bridge fallback.
- **Native plans and interactive questions** — Added `plan_update`/`plan_removed`, `elicitation/create`, and `cursor/ask_question` support.

### Fixed

- **Live `user_message_chunk` echo leak & block separation** — Drops live `user_message_chunk` echoes while a prompt is in flight and separates injected embedded-context text blocks with blank lines.

## 0.34.1-beta.14

Send Obsidian formatting instructions (`promptInjection`) via `_meta.antigravity.systemPrompt.append` on `session/new` when supported.

### Changed

- **Antigravity system prompt append** — When an agent advertises `agentCapabilities._meta.antigravity.systemPrompt.append: true` (e.g. `agy acp`), enabled `promptInjection` instructions are appended at session creation instead of injected into the first user prompt turn. This enforces them as real system-prompt instructions, keeps `session/load` history replay clean even without local messages, and leaves slash commands untouched. Other agents and resumed/loaded sessions fall back to per-prompt injection unchanged.

## 0.34.1-beta.13

Fix injected prompt instructions and context leaking into live user chat bubbles when using `agy acp`.

### Fixed

- **Live `user_message_chunk` echo leak** — Ignore `user_message_chunk` updates while a prompt is in flight so agents that echo prompt blocks back during live turns (including the unified `agy acp` CLI) no longer append injected formatting instructions, auto-mention text, `<obsidian_note_links>`, or duplicated prompt text into the user bubble. `session/load` history replay without a local transcript continues to work unchanged.
- **Injected prompt block separation** — Append trailing blank lines to injected text blocks (`systemBlocks`, `<obsidian_note_links>`, auto-mention notes) in embedded-context mode so agents that concatenate consecutive text blocks without separators receive cleanly delimited Markdown. User message text (including leading `/` slash commands) and embedded note resources remain untouched.

## 0.34.1-beta.12

Add pinned default model & effort per harness and the Antigravity `useG1Credits` toggle.

### Added

- **Pinned default model & effort per harness** — Added a compact pin icon toggle in the shared chat toolbar (floating and docked parity) to pin/unpin the current model and effort/thought level as a harness's default for new chats. Precedence on open/resume: session's own saved `modelId`/`effortOptions` → pinned default → `lastUsed*` fallback. Mid-chat overrides no longer overwrite pinned defaults or `lastUsed*`. Also added **Default model & effort** dropdowns (from cached advertised options) and a **Clear** button inside each harness card in Settings.
- **Antigravity AI credit overages toggle** — Added a synced **Use AI credit overages** toggle under Antigravity settings that writes `useG1Credits` to `~/.gemini/antigravity-acp/settings.json`.

## 0.34.1-beta.11

Switch Antigravity to the unified `agy acp --process-per-session` CLI and remove the legacy bridge fallback.

### Changed

- **Unified Antigravity CLI (`agy acp`)** — Probes platform paths for `agy` / `agy.exe` and spawns `acp --process-per-session` by default (matching the official ACP Registry manifest for `antigravity-acp`). Removed legacy `agy_acp_server.par`, `agy_acp_server.exe`, and `localharness_external` fallback paths.
- **Health check & error copy** — Health checks now verify only **Antigravity CLI**, **Authentication**, and **ACP endpoint** (`agy acp --process-per-session`), and report errors directly when an explicit configured path is missing instead of silently falling back. Updated Settings hints, error messages, and setup docs.

## 0.34.1-beta.10

Fix interactive questions stalling when Obsidian is hidden and improve light-theme button/radio contrast.

### Fixed

- **Immediate question flush when hidden** — Flushes `elicitation_request` and `elicitation_update` immediately (and uses a `setTimeout` fallback when `document.hidden`) so questions render and fire desktop notifications even while Obsidian is minimized or occluded. Also preserves terminal `elicitation_update` events during cancel cleanup.
- **Question card contrast** — Added explicit accent/contrast styling for the enabled `Submit` button and radio/checkbox inputs in light and dark themes.

## 0.34.1-beta.9

Add native ACP plans (`plan_update`, `plan_removed`) and interactive questions (`elicitation/create` + `cursor/ask_question`) across all supported harnesses.

### Added

- **Native interactive questions** — Opts into ACP form-mode elicitation (`elicitation: { form: {} }`) and upgrades `cursor/ask_question` to share the same inline question card in both docked and floating chat views. Supports single-select, multi-select, free-text `"Other"` write-in (`_other` / `_custom`), string, number, integer, and boolean fields, with FIFO queueing, composer blocking while awaiting an answer, desktop notifications, and Markdown export. Questions are never auto-approved when auto-allow permissions is enabled.
- **Native ACP plan updates** — Opts into `plan_update` and `plan_removed` (`plan: {}`), updating plans in place across turns and rendering `items` (with progress count), `markdown`, and clickable `file` plans.

## 0.34.1-beta.8

Fix high idle CPU and memory usage in floating tabbed chat views.

### Fixed

- **Floating tab title render loop** — Stopped floating chat tabs from re-rendering continuously when idle by stabilizing the session title callback and effect.
- **Message list layout thrashing** — Read cached virtualizer offsets during render instead of triggering synchronous layout measurements on every pass.

## 0.34.1-beta.7

Trigger the note context picker with standalone `[[` and allow spaces in plain `@` mentions.

### Improved

- **Standalone `[[` note picker** — Typing `[[` without a leading `@` now opens the file context picker and allows spaces until `]]`. Selecting a note inserts `@[[Note Title]]` so context chips, `×` removal, sending, and message links behave identically across triggers.
- **Spaces in plain `@` mentions** — Multi-word note names can now be searched directly after `@` without brackets (stopping at a newline, and closing automatically when no notes match).

## 0.34.1-beta.6

Make new conversation turns easier to spot in both docked and floating chat views.

### Improved

- **Between-turn separator** — Added a subtle hairline rule between consecutive user turns (omitted above Turn 1) with compact spacing, revealing the turn timestamp and previous turn duration on hover.
- **User prompt accent rail** — Added a thin accent border along the left edge of user message cards so each new turn stands out while scrolling.

## 0.34.1-beta.5

Make per-message conversation forks feel immediate and clarify when a new session is still booting.

### Improved

- **Instant forked transcript** — Per-message forks now display the sliced conversation immediately while the new agent session connects in the background, instead of waiting on a blank screen until cold boot finishes.
- **Single-boot custom directory forks** — Forking from a chat in a custom working directory now passes that directory up front so the new view boots once instead of starting in the vault root and restarting.
- **Reusable connecting status banner** — A compact banner above the composer now shows the live connecting timer and notes that messages sent while booting will be queued until ready.

## 0.34.1-beta.4

Significantly faster Obsidian startup when floating chat is enabled with no pinned sessions, plus non-blocking Windows `PATH` lookups.

### Improved

- **Lazy floating chat creation** — When floating chat is enabled with no pinned sessions, Agent Client no longer creates a hidden floating window or spawns a background agent process on startup (or when enabling floating chat in Settings). Opening or toggling floating chat creates it on demand as before.
- **Non-blocking Windows `PATH` lookup** — Registry `PATH` queries now run asynchronously in parallel instead of blocking Obsidian's UI thread when launching an agent.
- **Lighter chat mount and Sync handling** — Local slash-command scanning is deferred until idle and throttled on repeated focus/click events, and vault file-index rebuilds are debounced during burst file changes.

## 0.34.1-beta.3

Fix Windows `PATH` expansion when launching agents and improve overflowing input toolbar dropdowns.

### Fixed

- **Windows `PATH` environment** — Preserve existing `Path` casing instead of creating a duplicate `PATH` key, and expand `REG_EXPAND_SZ` placeholders (such as `%SystemRoot%`) when merging registry `PATH` entries so child processes and PowerShell resolve correctly.
- **Input toolbar overflow** — Wrap and truncate overflowing dropdown controls in the composer toolbar cleanly on narrow panes.

## 0.34.1-beta.2

Default **Session History** to showing the current vault only.

### Improved

- **Session History** — **Show current vault only** is now checked by default when opening history; uncheck it to include sessions from other vaults.

## 0.34.1-beta.1

Auto-jump to the top of the latest message when **Stream responses downwards** is enabled.

### Improved

- **Stream responses downwards** — Automatically jumps to the top of the latest assistant message when it arrives (both while watching the chat and when returning from another tab), without re-scrolling during subsequent streaming chunks.

## 0.34.0

Stream-downwards mode, scrollbar turn navigator rail, faster plugin startup, and device-local pinned conversations. Covers `0.34.0-beta.1`–`beta.2`.

### Added

- **Stream responses downwards** — Optional toggle at the bottom-right of the chat viewport (and in **Settings → Display → Stream responses downwards**) that pins newly sent prompts to the top of the viewport so replies stream downwards into view without auto-scrolling to the bottom.
- **Scrollbar turn navigator rail** — Subtle tick marks along the right edge of multi-turn chats show your conversation turns; hover a tick to preview your prompt and click to jump straight to that turn.

### Improved

- **Faster plugin startup** — Lazy-load the ACP SDK until a chat session connects and skip mounting the floating button DOM root unless the floating button entry mode is enabled.

### Fixed

- **Device-local pinned conversations** — Pin state now stays in this device’s local storage instead of syncing through `data.json`, preventing pinned threads from reopening as ghost tabs on other devices via Obsidian Sync.

## 0.34.0-beta.2

### Fixed

- **Device-local pinned conversations** — Pin state now stays in this device’s local storage instead of syncing through `data.json`, preventing pinned threads from reopening as ghost tabs on other devices via Obsidian Sync.

## 0.34.0-beta.1

### Added

- **Stream responses downwards** — Optional toggle at the bottom-right of the chat viewport (and in **Settings → Display → Stream responses downwards**) that pins newly sent prompts to the top of the viewport so replies stream downwards into view without auto-scrolling to the bottom.
- **Scrollbar turn navigator rail** — Subtle tick marks along the right edge of multi-turn chats show your conversation turns; hover a tick to preview your prompt and click to jump straight to that turn.

### Improved

- **Faster plugin startup** — Lazy-load the ACP SDK until a chat session connects and skip mounting the floating button DOM root unless the floating button entry mode is enabled.

## 0.33.0

Vault skill slash commands in the Antigravity (and Cursor) composer `/` menu.

### Added

- **Vault skill slash commands** — On Antigravity, typing `/` in the composer lists skills from the vault’s `.agents/skills` and `.gemini/skills` folders (and `~/.gemini/skills` when present). Cursor chats also list `.cursor/commands` plus `.agents/skills`. Agent-advertised commands still win on name; picking a skill inserts `/name` as plain text. New skills show up after focusing the chat — no Obsidian restart.

## 0.33.0-beta.1

Vault skill slash commands in the Antigravity (and Cursor) composer `/` menu.

### Added

- **Vault skill slash commands** — On Antigravity, typing `/` in the composer lists skills from the vault’s `.agents/skills` and `.gemini/skills` folders (and `~/.gemini/skills` when present). Cursor chats also list `.cursor/commands` plus `.agents/skills`. Agent-advertised commands still win on name; picking a skill inserts `/name` as plain text. New skills show up after focusing the chat — no Obsidian restart.

## 0.32.0

Searchable model picker, composer voice on the right, turn duration, and accent-folding slash / `@[[title]]` matching.

### Added

- **Model picker search** — When a session lists more than 10 models, the model chip opens a searchable list. Type a substring of the display name or model id; extra words each narrow the list. Matching text is highlighted; empty search shows `No models match`. Mode and verbosity menus are unchanged. See **Settings → Appearance → Model picker search**.
- **Turn duration on hover** — Completed assistant replies store end-to-end prompt timing; hover the response to see a muted `M:SS` label (also in restored session history).

### Changed

- **Voice mic on the right** — The composer microphone sits on the **right** of the chat input, beside the textarea.
- **Voice pending highlight** — While Gemini Live is still transcribing a clip, the in-flight text is **highlighted** until that segment locks in as committed composer text.

### Fixed

- Composer voice capture uses **AudioWorklet** instead of the deprecated ScriptProcessorNode, so starting the mic no longer logs a Chromium deprecation warning.
- Slash-command suggester and `@[[title]]` resolution use Obsidian `prepareSimpleSearch` / fold-safe basename matching so unaccented typing can match diacritic note titles on 1.15+ (graceful on 1.14).

## 0.32.0-beta.4

Searchable model picker when a session lists more than 10 models.

### Added

- **Model picker search** — When a session lists more than 10 models, the model chip opens a searchable list. Type a substring of the display name or model id; extra words each narrow the list. Matching text is highlighted; empty search shows `No models match`. Mode and verbosity menus are unchanged. See **Settings → Appearance → Model picker search**.

## 0.32.0-beta.3

Composer voice capture uses AudioWorklet instead of the deprecated ScriptProcessorNode.

### Fixed

- Composer voice capture uses **AudioWorklet** instead of the deprecated ScriptProcessorNode, so starting the mic no longer logs a Chromium deprecation warning.

## 0.32.0-beta.2

Voice mic on the right of the composer, with pending Live transcript highlight.

### Changed

- **Voice mic on the right** — The composer microphone sits on the **right** of the chat input, beside the textarea.
- **Voice pending highlight** — While Gemini Live is still transcribing a clip, the in-flight text is **highlighted** until that segment locks in as committed composer text.

## 0.32.0-beta.1

Turn duration on hover and accent-insensitive slash / `@[[title]]` matching.

### Added

- **Turn duration on hover** — Completed assistant replies store end-to-end prompt timing; hover the response to see a muted `M:SS` label (also in restored session history).

### Fixed

- Slash-command suggester and `@[[title]]` resolution use Obsidian `prepareSimpleSearch` / fold-safe basename matching so unaccented typing can match diacritic note titles on 1.15+ (graceful on 1.14).

## 0.31.1

Top-center jump chip with scroll-gated fade.

### Changed

- **Jump to top button** — **Top-center chip** over the message viewport (Cursor-style), with accent-tinted styling. It **fades in only after you scroll up** from the chat bottom and are within about **100px of the end** of a long assistant reply, so the **tail of the reply stays clear**; click jumps to the start of that message.

## 0.31.0

Assistant reply note pills and a clearer jump-to-top control.

### Added

- **Linked notes on assistant messages** — Footer pills under assistant replies list `[[wikilinks]]` plus files the agent edited, deleted, or moved; click to open. More than three files collapse behind `+N`. Disable in **Settings → Display → Show linked notes on assistant messages**.

### Changed

- **Jump to top button** — The conversation **Jump to top** pill sits bottom-right of the transcript, inset so it does not cover the scrollbar or composer file chips (`@` notes and new-file pills).

## 0.31.0-rc.2

### Changed

- **Jump to top button** — The conversation “Jump to top” pill sits in the bottom-right of the transcript, inset so it does not cover the scrollbar or composer file chips (`@` notes and new-file pills).

## 0.31.0-rc.1

### Added

- **Linked notes on assistant messages** — A footer pill strip under assistant replies lists `[[wikilinks]]` plus files the agent edited, deleted, or moved. Click a pill to open the note. More than three files collapse behind `+N`. Turn it off in **Settings → Display → Show linked notes on assistant messages**.

## 0.30.0

### Added

- **Pin session threads** — Pin conversations from Session History, the chat ⋮ menu, the Session Manager, or a floating tab (right-click). Pinned threads reopen when that harness starts again; pinned rows stay at the top of history and survive clear/eviction. **Hold to close** a pinned floating tab (~1 s) so a stray click does not dismiss it.
- **Dock and float a chat** — Move a live session between floating window and docked sidebar/editor tab without reconnecting. **Dock this chat** / **Float this chat** (header, More menu, or command palette), or drag a floating tab or dock button onto a target. Tabbed windows move only the tab you drag; moves block while connecting or authenticating.
- **Dock from floating tabs** — Right-click a tab for **Dock this chat**; tab bar **More** can **Dock all tabs** when several are open.
- **Session history on the tab bar** — Tabbed floating windows open Session history beside transparency (same modal as the sidebar).
- **Fork from any message** — Hover a chat message and click the branch icon to open a sibling chat with the transcript up to that point; the original chat stays open.

### Changed

- **Voice input while the agent connects** — Dictation works before the harness is ready; sends queue like typed input until the session is connected.
- **Composer toolbar pills size to their labels** — Model/mode dropdown pills grow to fit the longest option label.

### Fixed

- **Drag to dock / float** — Floating chat drag-and-drop onto the sidebar or editor works reliably on Windows/Electron.
- **Assistant reply action strip** — Copy, fork, and jump-to-top no longer leave a large empty gap under every response; the icons sit in one hover row at the bottom-right instead of a reserved vertical column.

## 0.30.0-rc.3

### Added

- **Fork from any message** — Hover a chat message and click the branch icon to open a new sibling chat with the transcript up to that point. The original conversation stays open so you can keep going there and take a different direction in the new chat.

## 0.30.0-rc.2

### Added

- **Dock from floating tabs** — Right-click a tab for **Dock this chat**; in a tabbed window with more than one tab, the tab bar **More** menu includes **Dock all tabs**.
- **Pin from a floating chat tab** — Right-click a tab in a tabbed floating window for **Pin session** / **Unpin session**, with the same rules as Session History and the chat More menu (including pinning before the first message when the harness is connected).
- **Session history on the tab bar** — Tabbed floating windows expose Session history beside transparency on the tab bar (same modal as the sidebar).

### Changed

- **Voice input while the agent connects** — Dictation works before the harness is ready; sends queue like typed input until the session is connected.
- **Composer toolbar pills size to their labels** — Model/mode dropdown pills grow to fit the longest option label.

### Fixed

- **Drag to dock / float** — Floating chat drag-and-drop onto the sidebar or editor works reliably on Windows/Electron (pointer-events during drag, drop payload when dragend runs before drop).

## 0.30.0-rc.1

### Added
- **Pin session threads** — Pin any number of conversations from Session History, the chat ⋮ menu, or the Session Manager. Pinned threads reopen automatically the next time that harness starts, even if you closed the tab. New chat / + still start a blank session. Pinned rows stay at the top of history and are skipped by clear/eviction.
- **Hold to close a pinned tab** — A short click or middle-click no longer closes a pinned floating-chat tab. Hold the tab (about a second) until it arms, then release.
- **Dock and float a chat** — Each chat can move between a floating window and a docked workspace tab without dropping the live session. Use **Dock this chat** on a floating chat, or **Float this chat** on a docked chat (header button or More menu), or the command palette entries **Dock floating chat** and **Float chat view**. Drag a floating tab, or the dock button, onto the sidebar or editor to dock it. Drag the docked chat's float button onto a floating window to float it. In a tabbed floating window, only the tab you move changes place. A connected session keeps the same agent process; moves are blocked while a chat is still connecting or authenticating.

## 0.29.0

### Added
- **Session history in floating chat header** — Floating chat (single window and tabbed window) now has a Session history control beside the transparency toggle, opening the same history modal as the sidebar (restore, fork, delete, and related actions).
- **Jump to top of the latest message** — When the latest message is long enough that its start has scrolled out of view, a "Jump to top" pill sits front and center at the bottom of the conversation (styled like the composer's context chips); click it to scroll back to the beginning of that message. It shows for any long latest message — streaming or finished — and fades once you've scrolled away from the bottom. Works the same in sidebar, floating, and embedded chats.
- **@-mentioned files as context chips** — Files you reference with `@[[note]]` in the composer now appear in the context chip row next to attached files, so every referenced file is visible at a glance. Each chip's × removes that mention, and hovering a chip reveals the full file name.
- **Harness boot timer** — While a new chat or floating window is waiting for the agent harness to connect, the empty chat area shows a live elapsed timer (for example `Connecting to Cursor... (0:12)`), which disappears as soon as the session is ready.
- **Status bar spinner while agents work** — When **Floating chat → Status bar** is enabled, the robot icon becomes a spinning loader whenever any open session is sending or loading history, so in-progress work is obvious at a glance (separate from the blue unread tint when a reply is waiting).

### Changed
- **Voice input while the agent connects** — You can start dictation before the harness session is ready; sending dictated text uses the same queued-send strip as typing until the agent is connected.
- **Composer toolbar pills size to their labels** — Model, mode, and other bottom-right dropdown pills no longer clip at a fixed width; each pill grows to fit the longest option label so the full name stays visible.
- **Context chips size to their content** — File/context chips no longer clip at a fixed width; each chip grows to fit its name, and a truncated chip exposes the full name on hover.
- **No more dead space below a response** — The idle "thinking" indicator no longer reserves a blank strip under the latest message, so the conversation ends snugly against the composer instead of leaving a gap.

## 0.28.0

### Added
- **Settings search** — A search box in the Agent Client settings header filters the plugin's own settings as you type. Pick a result to expand its section, scroll to the row, and flash it. Keyboard: Enter jumps to the top match, Escape clears.
- **Failed tool call analysis setting** — **Settings → Agent Client → Chat display** gains a Failed tool call analysis dropdown. Lenient (default) treats a failed tool call with no error detail as Not run and leaves it out of the "N failed" count; Strict counts every ACP failure. This keeps the Antigravity bridge's aborted/dropped calls from reading as errors.

### Fixed
- **Tool calls show why they failed** — A failed tool call without the detail panel open now shows a short reason line (denied, error message, or "the agent used another tool instead" for a call that never ran), instead of a bare red X.

## 0.27.0

### Added
- **Voice input microphone picker** — **Settings → Voice input → Microphone** now lists your audio inputs and saves the pick for this device only (device ids are machine-specific, so the choice stays local instead of syncing through your vault). A mic icon beside the dropdown tests the selection with a live level meter. Previously the plugin always used whatever input Chromium treated as the system default.

### Fixed
- **Context chip × always removes the active note** — The composer's active-note chip is now shown whenever a note is open, in every mode, and its × always drops the note (and any selected text) from the next send, even while a text selection is live or the floating mode is Don't attach. When the note would not attach, the chip reads struck-through with a + to re-attach it. The change applies to the next message only and then returns to the mode default.

## 0.26.2

### Fixed
- **Unread status across every chat surface** — A finished response now stays blue until you read it. The status-bar pill, the robot icon (soft glow), the per-session symbol in the Session Manager, and floating chat tabs all share one unread state: they light up blue when a turn completes while that chat is not focused, and clear the moment you focus that chat. The status-bar number now counts unread sessions, and the Advanced setting copy matches.

## 0.26.1

### Changed
- **Awaiting-reply counter folded into the status bar pill** — The separate awaiting-reply status-bar entry is gone. The number now sits inside the existing floating-chat status-bar pill, beside the robot icon, and both the icon and number turn soft blue when one or more sessions are idle awaiting your reply. The pill keeps a fixed width, reserving the number's slot even at 0, so the label never shifts. Still toggled by **Settings → Advanced → Show awaiting-reply number in the status bar pill**, and only visible when **Floating chat → Status bar** is selected.

## 0.26.0

### Added
- **Awaiting-reply status bar counter** — A subtle, non-interactive status-bar counter shows how many open chat sessions have finished their turn and are idle waiting for your next prompt. The count is live (goes up when an agent completes and down when you send or a permission appears) and covers sidebar, floating, and embedded chats. It hides at 0 and can be turned off in **Settings → Advanced → Show awaiting-reply counter in status bar**.

### Changed
- **Chat variants share the composer context row** — One component now renders the active-note `@` chip (with its dismiss/re-enable toggle) and the `@` chips for manually attached files in every chat variant, so chip behaviour, tooltips, and hit targets no longer drift apart. The floating attach-mode glyph stays floating-only.
- **Ribbon icon cycles the default agent** — Clicking the robot icon in the ribbon now advances the default agent through all enabled agents (presets then customs, wrapping around) and shows a notice with the new name, instead of opening the chat. The pick follows **Settings → Agents → Default agent scope** (this device only, or synced). Open the chat with the **Open chat view** command; the same cycle is exposed as the **Cycle default agent** command.
- **Status-bar icon cycles the default agent** — With **Floating chat → Status bar**, the status bar shows a bot icon and the current default agent name; a plain click advances the default agent (same as the ribbon), **Ctrl/Cmd-click** toggles floating chat, and hover still opens the Session Manager popover.

### Fixed
- **Sidebar auto-mention chip stays visible when dismissed** — Clicking the sidebar `@Note` chip's × keeps the chip in place with a struck-through label and a `+` to re-enable, matching floating chat. Previously the chip vanished, leaving the command palette as the only way back.
- **Sidebar uses the shared agent selector** — The sidebar header now offers the same agent dropdown as floating chat (reusing one `AgentSelector` component), and its More menu carries the same New chat / Session history / Export items.

## 0.25.0

### Added
- **Jump to top of response** — Hover an assistant reply to reveal a jump-to-top control above Copy; it scrolls that streamed response to the top of the chat.

### Fixed
- **Selection always attaches as context** — Selected text in a note now attaches on send even when auto-mention is off, the floating attach control is set to **Don't attach**, or the badge was dismissed with ×. It keeps attaching until the selection is collapsed, and it survives clicking into the chat composer (focus fallback to the note that owns the selection).
- **Floating chat context chips** — Attach-mode control and `@` note/file chips share one horizontal row (chips no longer stretch full width). The mode control lines up with the mic below and matches the chip hit-target height.

### Changed
- **Scroll to bottom** — When you scroll up in sidebar or floating chat, a small chevron sits at the bottom of the scrollbar track so you can jump back to the latest messages.
- **Floating chat attach chip** — The active-note mode glyph now sits inside the `@Note` chip on its left instead of as a separate icon. Click the glyph to cycle mode, the label or × to drop the note for the next send. When no note will attach (don't attach, after the first send, or no note open), the glyph shows on its own so mode is still changeable.

## 0.24.0

### Added
- **Cursor API key setting** — Settings → Cursor exposes **API key (Secrets manager)** (`CURSOR_API_KEY`) with step-by-step copy, env-field guidance, and setup-check text for the Windows desktop vs Terminal login mismatch; session-open and **Check setup** use the resolved secret like other presets.
- **Floating chat active note modes** — One control left of the floating composer cycles **first message only** (attach the open note once per session), **keep active note** (attach the focused file on every send), or **don't attach**. Each floating window and tab keeps its own mode so parallel floats do not pick up the wrong file when the editor focus changes.
- **Floating chat active note default** — **Settings → Composer → Mentions & context → Floating chat active note** sets the starting mode for new floating sessions; the composer button only changes the current session. Sidebar and embedded chat still follow global **Auto-mention active note**.
- **Floating chat context chips** — When a note will auto-attach, an `@` chip shows its name beside the mode control (file +1 / file ∞ icons). Manually attached files appear as separate `@` badges in the same row; **don't attach** hides only the auto note chip. Multiple chips wrap instead of stretching one wide label.

### Changed
- **Floating chat composer layout** — Active-note mode and context chips sit on one horizontal row above the floating textarea (wrap when the window is narrow); sidebar chat keeps its existing top context row.
- **Voice input recording mic** — While dictating, the mic button turns red and the icon becomes live level bars driven by input volume. Hover to reveal a stop square, then click to stop. Enter or the composer send button still sends the transcript.

## 0.23.0

### Added
- **Voice input advanced settings** — Settings → Voice input exposes custom vocabulary (keyword recognition), pause tolerance (silence before a segment ends), stop flush delay, and speech-detection tuning (prefix padding, start/end sensitivity). Values apply on the next dictation session.

### Fixed
- **Cursor Check setup on Windows** — Health probes no longer run through a Unix login shell; they use the same cmd spawn path as chat so `agent acp` and sign-in are detected when the CLI works in PowerShell.
- **Session open auth (all presets)** — Shared session-open coordinator runs ACP `authenticate` only when a harness `sessionAuthPolicy` reports credentials are not ready. Cursor skips `cursor_login` when `agent status` or `CURSOR_API_KEY` already shows a login (no browser login on every chat load). Claude, Codex, Antigravity, and future presets declare the same contract; registry tests loop every harness so unconditional pre-session auth cannot regress.

### Changed
- **Settings layout** — Settings opens as a short flat list: Agents, Composer, Appearance, Reply formatting, Behavior, Floating chat, Export, Voice input, and Advanced. The default agent sits at the top of Agents. Node path, speech detection, and debug mode are under Advanced. Hide unused agents, the export filename, and the frontmatter tag sit in their sections. Version, documentation, and releases share one line, and recent changes stay folded. Only Agents starts expanded. Section headers show the current value.

## 0.22.0

### Added
- **Composer send buffer** — Send/Enter while a harness is connecting, switching, or finishing a turn queues the message. Cancellable chips sit above the text box; the toolbar uses a queue icon (`list-plus`) instead of send until the session is ready and idle. Chip X cancels that payload so it never sends. The next item flushes then (Cursor and Antigravity).
- **Settings version banner** — Settings shows the installed plugin version, a short list of recent changelog items, and a link to GitHub Releases and tags.
- **Cursor / Antigravity Path** is per device. Enable the harness once; Auto-detect and typed absolute paths stay on this computer and are not written to synced `data.json`. Empty / `agent` / `agy_acp_server.par` probe this machine, so you do not need separate Windows vs Mac agents.
- **Cursor preset** — first-class ACP via `agent acp` (not a custom-agent JSON recipe), setup docs, settings **Check setup** health probe, and distinct connection-failure copy in chat when auth, PATH, endpoint, or process exit fails.
- **Antigravity preset** — first-class support for Google's Antigravity ACP bridge (`agy_acp_server.par` / `.exe` on Windows), with platform path auto-detect, settings health check (bridge, ACP auth, endpoint), and chat error banners that name failure modes and next steps.
- **Default agent scope** — Settings → Getting started: keep the default agent on **All devices (sync)** or **This device only** (local overlay, does not overwrite other computers via Sync).
- **Floating chat transparency lock** — when idle fade delay is greater than 0, an icon in the floating header (next to More / close) locks every floating window fully opaque or restores idle fade. Persists across restarts; delay 0 hides the button.

### Changed
- **README and in-repo docs** — badges, install links, and setup guides point at this fork (`adrianghnguyen/obsidian-agent-client`) and `docs/` in the repository instead of upstream GitHub Pages.
- **Built-in presets trimmed** — Gemini CLI, Mistral Vibe, OpenCode, Kiro, and Hermes Agent are no longer first-class harnesses. Add them as [custom agents](/agent-setup/custom-agents) if you still use those CLIs.
- **Verbosity menu** uses a short header summary with per-option descriptions (Hidden, Compact, Full) in the chat toolbar dropdown.
- **Compact verbosity** groups tools across the whole assistant turn (not per bubble), including singles (`Read · 1`), in-progress tools, edits, and `other` tools (TODOs). The final thought is peeled onto the timeline and expanded; other bodies stay folded until you expand a card.
- **Hidden verbosity** shows one folded turn-level working buffer (tools, intermediate thoughts, and the last thought). Expanding the buffer reveals Compact-style groups, not full tool cards.
- **Hidden and Compact** keep ACP plans and Cursor Create Plan outside the working buffer/groups (same as permission prompts).

### Fixed
- **Settings load** drops orphan `presetAgents` keys from removed harnesses and rewrites `data.json` on the next save; invalid or missing default agent resolves to **Cursor** instead of the first preset in registry order.
- **Cloud E2E vault fixture** — `scripts/cloud-e2e/apply-vault-fixtures.sh` overlays synced defaults (Cursor default, four presets, Whisper on OpenAI) after materialize.
- **Cursor Check setup** treats `agent status` "Not logged in" (exit 0) as missing auth unless `CURSOR_API_KEY` is set, so a green card no longer appears before `agent login`.
- **Antigravity health** now requires `localharness_external` or `ANTIGRAVITY_HARNESS_PATH`, accepts `GEMINI_API_KEY` without a `settings.json`, and probes this computer when Path is empty or a foreign-machine path is missing.
- **Antigravity** health check treats `~/.gemini/antigravity-acp/` (Google OAuth / `acp_token.json`) as the primary auth store. The CLI folder is optional and no longer the only green path.
- **Antigravity** no longer calls `authenticate("gemini-api-key")` when ACP OAuth is already on disk (AI Pro / Google login). API-key mode still authenticates when that is the selected method or `GEMINI_API_KEY` is set without ACP creds.
- **Antigravity** Auto-detect probes `agy_acp_server.exe` on Windows (`.par` remains the macOS/Linux basename).
- **Antigravity** empty chat shows “Starting ACP bridge…” so a ~30s cold `initialize` does not look like a hang.
- **Copy assistant replies** from the copy control at the bottom of the agent message (same hover action as user-sent commands). Copies visible reply text only, not Hidden/Compact tool buffers or thoughts.
- **Floating chat** places the caret in the composer when a window is opened, expanded from minimized, or focused via hotkey/API. Already-visible windows are not refocused on vault clicks, dragging, or header/transparency controls.
- **Voice input** Enter during live dictation sends the current composer/transcript buffer (same as the send control), then clears the speech-to-text turn. Shift+Enter still inserts a newline; the Stop button still stops without sending.
- **Voice input** clears the speech-to-text buffer on send, Enter, stop generation, and voice-clip send, so the previous transcript does not appear on the next turn.
- **Hidden verbosity** no longer renders one summary row per tool message; intermediate thoughts, reads, searches, edits, and TODOs collapse into a single buffer per turn. Permission prompts stay visible outside the buffer.

## 0.21.0

### Added
- **Verbosity level** in the chat toolbar (next to mode / thought level) and Settings → Display: Hidden, Compact (default), or Full. Hides or folds thinking traces and noisy tool details without changing ACP thought_level.

### Fixed
- Floating chat default window size now honors Settings width/height (CSS minimums no longer override smaller configured defaults).

### Changed
- Compact/Hidden verbosity collapse consecutive noisy tools (reads, searches, commands, etc.) into one expandable row.
- Voice input mic button sits to the left of the chat textarea.
- Floating chat tabs can be closed with middle mouse click.
- Smaller default floating chat window size (340×400).
- Floating chat last window size and position are stored per device (not synced via Obsidian Sync).
- **Cycle session mode** / **Switch session mode** are focus-gated: the hotkey only runs while a chat view has keyboard focus (command palette still works).

## 0.20.1

### Removed
- **Harness warmup on Obsidian load** — Antigravity ACP init takes tens of minutes, so background warm did not help first chat; feature reverted.

## 0.20.0

### Added
- **Session History lists every local chat across harnesses** (Cursor, Antigravity, and others), not only the current vault or live agent. Restore/Play switches to the saved harness and reloads the local transcript when ACP load cannot.
- **Clear session history** at the top of the history modal: clear any sessions **older than** 15 minutes, 1 hour, 7 days, or all time, with a confirm that it wipes all agent harnesses.
- **Filter history by harness** dropdown in Session History (All harnesses, or a specific agent).
- Command palette: **Open session history** (opens the history modal on the focused chat).

## 0.19.0

### Changed
- Voice input: mic moves inline with the chat textarea (circular control). While recording, a capsule shows stop, timer, live audio level bars, and a circular send that stops dictation and submits like Enter.
- Floating chat: active voice recording keeps the window opaque via a composable presence engagement latch (treated as focused for idle transparency).

## 0.18.0

### Added
- **Session History recalls agent harness.** History lists sessions from all agents (for the current vault filter), shows which agent each session used, and switches to that agent before restore so cross-agent restore succeeds.
- **Floating chat idle transparency.** Optionally fade the floating window after you leave it (pointer out, no focus inside), after a configurable delay. Hover, scroll, focus inside, or drag/resize keeps it opaque. **Idle opacity (%)** controls how visible the faded window stays (slider + number; lower = more transparent). Set fade delay to 0 to disable.

### Fixed
- **Session History harness chip.** Each row shows the agent in a muted chip; turn-end history writes always stamp the harness id, and agent-list rows without local data fall back to the current agent for display.

## 0.17.0

- Settings: reorganized into expandable sections (Getting started, Agents, Chat & input, Floating chat, Behavior, Export, Voice input, Developer) so common options are easier to find; agents sit near the top.
- Settings → Agents: enabled agents appear first; disabled agents stay at the bottom of their list and move up when you turn them on.
- Settings → Agents: optional Hide unused agents toggle to hide disabled agents from the preset/custom lists.
- Floating chat remembers its last window size and position across Obsidian restarts (including when you quit soon after dragging or resizing).
- Settings → Floating chat: configure default floating window width and height (used when no last size is saved). Position is always restored from the last drag.

## 0.16.2

- Voice input: fix dictated text duplicating or cutting off mid-sentence — transcript accumulation now happens in one place (the input field) instead of twice in the pipeline.
- Voice input: transcription mode and language codes from Settings are now sent to the Gemini Live API; server-side pause tolerance (2 s silence window) reduces lost speech after natural pauses.

## 0.16.1

- Tool calls from agents that send `rawInput` as a JSON string (e.g. anti-gravity) no longer crash the chat with `Cannot use 'in' operator`; tool names and subagent detection now parse correctly.
- Restoring a session after the agent process exits no longer fails with the cryptic "ACP connection closed" — you now get an actionable error (agent exited / not connected) instead.

## 0.16.0

- Floating chat close button now minimizes by default (quick click); long-press (~0.8s) turns red to close all sessions. Applies to both tabbed and standalone floating windows.

## 0.15.2

- Voice input: flat mic button in the chat toolbar (matches the send button, no background), and while recording the icon switches to audio-lines in yellow with a soft pulse. Removed the duplicate status-bar mic — the toolbar button is now the single indicator.
- Voice input: dictated speech now appends to the prompt (and to earlier dictated segments) instead of overwriting it, with a space inserted between segments; stopping or an error keeps everything finalized so far and clears only the live preview.
- Voice input: consecutive spoken chunks are now joined with a space in the input box, so words from separate chunks are no longer glued together.

## 0.15.1

- Voice input: fix "Live API setup timed out" — setup messages from the Gemini Live server can arrive as a Blob, which was being dropped, so the handshake never completed.

## 0.15.0

- Voice input: transcribe your voice into the chat input via the Gemini Live API. Add your Gemini API key under Settings → Voice Input, then use the mic button in the chat input toolbar. Note: this version had a setup handshake bug (fixed in 0.15.1).

## 0.14.2

- Floating chat tabs show the same session status icons as Session Manager (ready, busy, permission, error, disconnected).

## 0.14.1

- Session mode selector: Plan mode shows a soft yellow pill, Ask mode a soft green pill (Agent unchanged). Colors apply to the toolbar control and the mode picker menu.

## 0.14.0

- Subagent / Agent / Task work shows in chat (title, status, output, nested tools) instead of disappearing.
- Commands: **Cycle session mode** and **Switch session mode** (command palette / hotkeys). Uses whatever modes the connected agent advertises (for Cursor ACP that is Agent / Plan / Ask). No-ops with a notice if the session has no modes.
- Limitation: ACP still allows only one prompt in flight per session. A subagent can run inside that turn (and no longer freezes the chat UI), but you cannot send another message until the agent finishes.

## 0.13.4

- Floating chat entry modes: Off / Floating button / Status bar / Commands only (replaces the Enable floating chat toggle). Status-bar mode adds a click-to-toggle icon and hover Session Manager popover.
- Tabbed floating chat: new-tab (+) sits to the right of the last tab in the strip.

## 0.13.3

- Cursor Plan mode: show the full plan document in chat (not only the short todo checklist).

## 0.13.2

- Tabbed floating chat: move the new-tab (+) control beside the tab strip.

## 0.13.1

- Tabbed floating chat: More, new tab, minimize, and close session controls live in the tab bar; close session uses a light red outline.

## 0.13.0

- Optional **floating chat tabs**: multiple independent chats in one floating window (Settings → Floating chat → Enable floating chat tabs). Focus next/previous still cycles each chat.