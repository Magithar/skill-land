<h1 align="center">skill-land</h1>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License"/>
  <a href="https://github.com/Magithar/skill-land/releases"><img src="https://img.shields.io/github/v/release/Magithar/skill-land?label=release" alt="Release"/></a>
  <a href="https://www.npmjs.com/package/skill-land"><img src="https://img.shields.io/npm/v/skill-land" alt="npm version"/></a>
  <a href="https://www.npmjs.com/package/skill-land"><img src="https://img.shields.io/npm/dt/skill-land" alt="npm downloads"/></a>
  <a href="https://github.com/Magithar/skill-land/actions/workflows/check.yml"><img src="https://github.com/Magithar/skill-land/actions/workflows/check.yml/badge.svg" alt="CI"/></a>
</p>

<p align="center">
  See which skills your AI agents have, install new ones where each agent <b>actually reads</b> them, and check that they landed.
</p>

---

<p align="center">
  <a href="#install-a-skill">Install</a> • <a href="docs/usage.md">Usage</a> • <a href="#supported-agents">Agents</a> • <a href="docs/verify.md">Verified</a> • <a href="docs/usage.md#auditing-a-whole-directory">Auditing</a> • <a href="docs/verify.md#does-the-agent-actually-load-it---discover">Discover</a> • <a href="#security-scan">Security Scan</a> • <a href="#antigravity">Antigravity</a> • <a href="docs/development.md">Development</a> • <a href="CHANGELOG.md">Changelog</a>
</p>

---

```bash
npx skill-land
```

```
  Claude Code      81 skills
      autoplan, benchmark, benchmark-models, browse, canary, careful, codex, +74 more
  Gemini CLI       25 skills
      archify, company-values, find-community, first-customers, +21 more

  WARN  impeccable: 2 different versions
          A  148 files  ~/.agents/skills/impeccable
          B  143 files  ~/.gemini/skills/impeccable
        Gemini CLI reads more than one of these and may load either.
```

That example is shortened. It only reads folders and changes nothing. Node 18 or later, no dependencies.

## Install a skill

```bash
npx skill-land Magithar/SKILLmama             # asks which of your agents to use
npx skill-land Magithar/SKILLmama --verify    # check it later
```

Every file is copied, then read back. If anything is missing, different or in the wrong place,
`skill-land` says so and exits non-zero.

The source can be `owner/repo`, a local folder, a raw `.md` URL, or a GitHub link to one skill's
folder. In a script or CI, name the agent with `--for`. [Every option and more examples](docs/usage.md).

| Option | Effect |
|---|---|
| `--for <agent>` | name the agent instead of being asked; repeatable or comma-separated |
| `--verify` | check an existing install, write nothing |
| `--all` | every skill in the source, not just one |
| `--dry-run` | show what would happen, write nothing |
| `--verbose` | full detail, including everything a skill contains |

## Supported agents

| Agent | `--for` | Installs to | Also reads |
|-------|---------|-------------|------------|
| Claude Code | `claude-code` | `~/.claude/skills` | |
| OpenAI Codex | `codex` | `~/.codex/skills` | `~/.agents/skills` |
| Antigravity | `antigravity` | three directories ([details](docs/antigravity.md)) | `~/.agents/skills` |
| Antigravity CLI | `antigravity-cli` | `~/.gemini/antigravity-cli/skills` | `~/.agents/skills` |
| Gemini CLI | `gemini-cli` | `~/.gemini/skills` | `~/.agents/skills` |
| Cursor | `cursor` | `~/.cursor/skills` | `~/.agents/skills` |
| GitHub Copilot | `github-copilot` | `~/.copilot/skills` | `~/.agents/skills` |
| opencode | `opencode` | `~/.config/opencode/skills` | `~/.agents/skills` |
| Amp | `amp` | `~/.config/agents/skills` | `~/.agents/skills` |

`--verify` needs one complete copy in any directory the agent reads, and no copy that differs.
`skill-land --list` prints every directory, including all three for Antigravity.

## Security scan

A skill is instructions your agent runs with full permissions. Before writing, `skill-land` names the
credentials and destructive commands it mentions, and runs
[SkillSpector](https://github.com/NVIDIA/SkillSpector) if you have it. It reports and does not block,
unless you pass `--strict`. [Why, with the numbers](docs/security.md).

## Antigravity

Installs go to three directories, and Antigravity needs a full restart to load them.
[What was tested](docs/antigravity.md).

## More

- [What "verified" means](docs/verify.md), what it cannot tell you, and asking the agent itself with `--discover`
- [Development](docs/development.md): project structure, adding an agent, releasing
- [Changelog](CHANGELOG.md)
- [SKILLmama](https://github.com/Magithar/SKILLmama), the skill used above, finds and ranks libraries and tools for your stack
- [Magithar/skills](https://github.com/Magithar/skills), more agent skills, including `dep-egress` and `evidence-loop`

`skill-land` is not a registry, a package manager or a publisher, and it never rewrites a skill.

Made by [@magithar](https://x.com/magithar). Follow along for new skills and tools.
