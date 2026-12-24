# ACP Protocol Support

This page documents which Agent Client Protocol (ACP) features are supported by this plugin.

## What is ACP?

The [Agent Client Protocol (ACP)](https://agentclientprotocol.com/) is an open standard for communication between AI agents and client applications. It defines how clients send prompts, receive responses, handle permissions, and manage sessions.

Agent Client implements ACP as a **client**, communicating with ACP-compatible agents like Claude Code, Codex, Cursor, Antigravity, and custom-configured CLIs.

## Methods

### Client → Agent

Methods the plugin can call on agents.

| Method | Status | Notes |
|--------|--------|-------|
| `initialize` | ✅ Supported | |
| `authenticate` | ✅ Supported | |
| `session/new` | ✅ Supported | |
| `session/prompt` | ✅ Supported | |
| `session/cancel` | ✅ Supported | |
| `session/set_mode` | ✅ Supported | |
| `session/load` | ✅ Supported | |
| `session/set_model` | ✅ Supported | Unstable API |
| `session/list` | ✅ Supported | Unstable API |
| `session/resume` | ✅ Supported | Unstable API |
| `session/fork` | ✅ Supported | Unstable API |
| `session/set_config_option` | ✅ Supported | |

::: tip
Methods marked "Unstable API" may change in future ACP versions. They are prefixed with `unstable_` in the SDK.
:::

### Agent → Client (Notifications)

Session updates the plugin can receive from agents via `session/update`.

| Update Type | Status | Notes |
|-------------|--------|-------|
| `agent_message_chunk` | ✅ Supported | Text only |
| `agent_thought_chunk` | ✅ Supported | Text only |
| `user_message_chunk` | ✅ Supported | Text only; used for session history replay |
| `tool_call` | ✅ Supported | |
| `tool_call_update` | ✅ Supported | |
| `plan` | ✅ Supported | Legacy task-list plan entries |
| `plan_update` | ✅ Supported | Structured `items`, inline `markdown`, or `file` URI plans |
| `plan_removed` | ✅ Supported | Removes a `plan_update` by `planId` |
| `available_commands_update` | ✅ Supported | |
| `current_mode_update` | ✅ Supported | |
| `session_info_update` | ✅ Supported | |
| `usage_update` | ✅ Supported | Context window usage |
| `config_option_update` | ✅ Supported | |

### Agent → Client (Requests)

Requests agents can make to the plugin.

| Method | Status | Notes |
|--------|--------|-------|
| `session/request_permission` | ✅ Supported | |
| `elicitation/create` | ✅ Supported | `form` mode (single/multi-select, string, number, boolean, `*_other`/`*_custom`); `url` mode declined |
| `terminal/create` | ✅ Supported | |
| `terminal/output` | ✅ Supported | |
| `terminal/wait_for_exit` | ✅ Supported | |
| `terminal/kill` | ✅ Supported | |
| `terminal/release` | ✅ Supported | |
| `fs/read_text_file` | — | Agents use their own Read tools |
| `fs/write_text_file` | — | Agents use their own Write tools |

## Content Types

### Prompt Content (Client → Agent)

Content types the plugin can send in `session/prompt`.

| Type | Status | Notes |
|------|--------|-------|
| `text` | ✅ Supported | |
| `image` | ✅ Supported | Requires agent support |
| `audio` | ❌ Not supported | |
| `resource_link` | ✅ Supported | File attachments |
| `resource` | ✅ Supported | Embedded context; requires agent support |

### Tool Call Content (Agent → Client)

Content types the plugin can display in tool calls.

| Type | Status | Notes |
|------|--------|-------|
| `diff` | ✅ Supported | |
| `terminal` | ✅ Supported | |
| `content` | ✅ Supported | Text and image blocks (subagent / tool output) |

## Client Capabilities

Capabilities advertised to agents during initialization.

| Capability | Value |
|------------|-------|
| `fs.readTextFile` | `false` |
| `fs.writeTextFile` | `false` |
| `terminal` | `true` |
| `_meta["subagent-transcript"]` | `true` (Claude Code nested Agent/Task transcripts) |

::: info
The plugin does not implement filesystem operations (`fs/read_text_file`, `fs/write_text_file`). Agents handle file operations through their own tools.
:::

ACP `session/prompt` is sequential: one prompt per session at a time. Nested/subagent work is shown in the current turn; it does not let you send a second prompt while the first is still running. Cursor `cursor/task` notifications are displayed as subagent tool calls.

## See Also

- [ACP Protocol Behavior Tree](./acp-behavior-tree.md)
- [Agent Client Protocol Specification](https://agentclientprotocol.com/)
- [ACP Schema Reference](https://agentclientprotocol.com/protocol/schema)
