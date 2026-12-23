# Antigravity Setup

[Antigravity](https://antigravity.google/) is Google's AI coding agent. Agent Client connects directly to the unified Antigravity CLI (`agy`) via its built-in ACP server: `agy acp --process-per-session` (matching the official [ACP Registry](https://agentclientprotocol.com/) manifest for `antigravity-acp`).

::: tip Migrating from a custom agent
If you previously configured Antigravity as a custom agent with id `antigravity`, your settings migrate to this preset automatically — saved sessions keep working.
:::

## Install or update the Antigravity CLI

On macOS / Linux:

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

If `agy` is already installed, update it to a version that includes the `acp` subcommand:

```bash
agy update
agy acp --help
```

Default paths probed on each platform:

| Platform | Default paths |
|----------|---------------|
| macOS / Linux | `~/.local/bin/agy`, `/opt/homebrew/bin/agy`, `/usr/local/bin/agy` |
| Windows | `%LOCALAPPDATA%\antigravity\bin\agy.exe`, `%USERPROFILE%\.local\bin\agy.exe` |

You can override the CLI location with the `AGY_ACP_BIN` environment variable.

## Configure Agent Client

1. Open **Settings → Agent Client → Antigravity**
2. Leave **Path** as `agy` (or empty), or click **Auto-detect**. The path stays on **this computer** (not synced). Other devices probe their own install.
3. Leave **Args** as `acp --process-per-session` (the default).
4. Click **Run** under **Health check** — it verifies:
   - the `agy` CLI binary exists and is executable
   - Antigravity auth (`~/.gemini/antigravity-acp/`, `~/.gemini/antigravity-cli/`, or `GEMINI_API_KEY`)
   - the resolved ACP spawn endpoint (`agy acp --process-per-session`)

## Authentication

Choose one:

### Option A — Google account (recommended)

```bash
agy acp --login
```

### Option B — Gemini API key (headless / CI)

1. Create a key in [Google AI Studio](https://aistudio.google.com/apikey)
2. Export `GEMINI_API_KEY` in your environment (Obsidian inherits shell env on macOS/Linux; on Windows set user env vars and restart Obsidian), or put `GEMINI_API_KEY=…` in **Environment variables**.

First chat can sit on **Starting Antigravity ACP…** for about 30 seconds while a cold `agy acp` finishes `initialize`. That is not an auth failure.

## Empty MCP config (intentional)

Antigravity uses a standalone MCP profile at `~/.gemini/config/mcp_config.json`. An **empty** file (or `{"mcpServers":{}}`) is normal — it does not mean the agent is misconfigured.

## Verify Setup

1. Run the **Health check** in Settings
2. Open chat (**robot icon** or command palette → **Open chat view**)
3. Select **Antigravity** from the agent menu and send a test message

### Chat error messages

| Banner | Meaning | Next step |
|--------|---------|-----------|
| **Antigravity authentication failed** | CLI could not authenticate | Run `agy acp --login` or set `GEMINI_API_KEY` |
| **Antigravity CLI not found** | `agy` binary missing | Install/update `agy`, Auto-detect, run health check |
| **Antigravity ACP endpoint unreachable** | Binary exists but connection failed | Run `agy acp --help` in Terminal, check quarantine (macOS) |
| **Antigravity connection timed out** | Slow first init | Wait and retry |
| **Antigravity ACP server exited** | Process crashed | Run `agy acp --process-per-session` in Terminal to inspect stderr |

Having issues? See [Troubleshooting](/help/troubleshooting#antigravity).
