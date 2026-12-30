# Development

[Back to the README](../README.md)

## Project structure

```
skill-land.mjs              the CLI: resolve, scan, copy, read back, discover
agents.json                 every agent's skill directories
test.mjs                    test suite (node test.mjs)
check-agents.mjs            asks real agents which directories they read, against agents.json
CHANGELOG.md                release notes, one section per version
docs/                       the detail behind the README
.github/workflows/
  check.yml                 runs the tests on every push and pull request
  agents.yml                runs check-agents.mjs every week with the latest Codex and Gemini CLI
  publish.yml               publishes to npm on a v* tag
```

## Adding an agent

Edit `agents.json`. `global` and `alsoWrite` are the directories installs go to. `alsoReads` lists
others the agent loads from, which only `--verify` checks. Confirm each one against the real agent
or its documentation, and note the version and date. `detect` is how a missing `--for` finds the
agent: a command on `PATH`, or a directory holding more than `skills`, which an install creates.

`node check-agents.mjs` checks the table against the Codex and Gemini CLI on your machine. It plants
a test skill in every directory in the table, inside a temporary home, and compares what each agent
lists. No login is needed. It runs weekly in CI; the other agents are not covered and still need
checking by hand.

## Where agents read skills

Which directories an agent reads also changes. Earlier versions of the README said
`npx skills add -g` wrote to a directory, `~/.agents/skills`, that Codex, Gemini CLI, Cursor and
others never read. **That is no longer true.** Checked on 2026-12-29:

| Agent | Reads `~/.agents/skills` | How it was checked |
|---|---|---|
| Codex 0.172.0 | yes | a skill present only there was listed by `codex app-server` (`skills/list`) |
| Gemini CLI 0.64.0 | yes | a skill present only there was listed by `gemini skills list` |
| Antigravity (`agy` 1.4.0) | yes | a skill present only there was listed by `agy -p /skills` |
| Cursor, GitHub Copilot, opencode, Amp | yes | their documentation; not tested live |

So a global install made by the `skills` CLI is in a place these agents look, and `--verify` counts it.

## Releasing

Published from CI by [trusted publishing](https://docs.npmjs.com/trusted-publishers), so there is
no `NPM_TOKEN` in this repo and the npm account keeps 2FA on write actions. npm mints a
short-lived token from the GitHub identity of `.github/workflows/publish.yml`.

```bash
# bump version in package.json, add a CHANGELOG section, commit, then:
git tag vX.Y.Z
git push origin vX.Y.Z
```

CI runs the tests, refuses to publish a version that already exists, checks the tag matches
`package.json`, publishes, and creates the GitHub release from that version's CHANGELOG section.

Releases up to 1.7.0 were made from [Magithar/skills](https://github.com/Magithar/skills), where
skill-land used to live under `tools/skill-land/`.
