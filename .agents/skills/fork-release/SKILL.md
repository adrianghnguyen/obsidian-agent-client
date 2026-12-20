---
name: fork-release
description: >-
  Use this skill when the user asks to cut, tag, push, or mark a release as
  latest on the adrianghnguyen/obsidian-agent-client fork.
---

# Fork Release Runbook (`obsidian-agent-client`)

Cut a versioned release on `main`, push the tag, and promote the published
GitHub release to `--latest` when requested.

## Steps

1. **Confirm clean, up-to-date `main`**
   - Run `git status -sb` and `git fetch origin`.
   - Ensure you are on `main` and fast-forwarded to `origin/main` before bumping.
   - Check the latest release commit for formatting conventions (`git show origin/main --stat`).

2. **Bump the 5 release files**
   - `CHANGELOG.md`: add `## <version>` under `## [Unreleased]` with concise user-facing bullets.
   - `manifest.json`: update `"version"` to `<version>`.
   - `package.json`: update `"version"` to `<version>`.
   - `package-lock.json`: update both top-level `"version"` fields (root and `packages[""]`).
   - `versions.json`: append `"<version>": "<minAppVersion>"`.

3. **Commit, tag, and push**
   - Stage those 5 files and commit:
     `git commit -m "chore(release): bump version to <version>"`
   - Create a lightweight tag:
     `git tag <version>`
   - Push both `main` and the tag to `origin` (never `upstream`):
     `git push origin main <version>`

4. **Wait for `.github/workflows/release.yaml`**
   - Check whether the GitHub release exists:
     `gh release view <version> --repo adrianghnguyen/obsidian-agent-client`
   - If not yet published, inspect/watch the workflow run:
     `gh run list --workflow=release.yaml --limit 1 --repo adrianghnguyen/obsidian-agent-client`
     `gh run watch <run-id> --repo adrianghnguyen/obsidian-agent-client`

5. **Mark as `--latest` (when requested, especially for `*-beta.*` / `*-rc.*`)**
   - `.github/workflows/release.yaml` passes `--prerelease` for `*-beta.*`, `*-rc.*`, and `*-alpha.*` tags, and GitHub requires a non-prerelease for `--latest`.
   - Promote with:
     `gh release edit <version> --prerelease=false --latest --repo adrianghnguyen/obsidian-agent-client`

6. **Verify**
   - Confirm git state: `git status -sb` and `git log -n 2 --oneline --decorate`.
   - Confirm release fields:
     `gh release view <version> --repo adrianghnguyen/obsidian-agent-client --json tagName,isPrerelease,url`
   - Confirm latest status via GitHub API / `get_latest_release` MCP tool (note: `gh release view --json` does not have an `isLatest` field).
