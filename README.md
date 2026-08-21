# Ponytail for DeepSeek Harness (dsh-ponytail)

[Ponytail](https://github.com/DietrichGebert/ponytail) — lazy senior dev mode —
for DeepSeek Harness. The best code is the code you never wrote.

He says nothing. He writes one line. It works.

## What this adds

| Component | Purpose |
|---|---|
| `src/index.js` | dsh plugin: per-turn ruleset injection + level tool + skill registration |
| `skills/ponytail/SKILL.md` etc. | the six ponytail skills (same files as upstream) |
| `cordis.patch.yml` | bundle patch layer — drop `dsh-ponytail` into any profile's bundles |

## How it maps to dsh

- **Per-turn injection** — the active intensity level's ruleset is appended to
  the system prompt on every turn via `ctx.systemPrompt.section()` (the dsh
  equivalent of the upstream hosts' always-on injection).
- **Level switching** — the `ponytail` tool sets `lite` / `full` / `ultra` /
  `off` (dsh's stand-in for the `/ponytail` slash command). Ask the agent to
  "set ponytail to ultra".
- **Six skills** — `ponytail`, `ponytail-review`, `ponytail-audit`,
  `ponytail-debt`, `ponytail-gain`, `ponytail-help` are registered as dsh
  skills; the model can load them when a task matches.
- **AGENTS.md** — dsh auto-loads a project's `AGENTS.md` (like CodeWhale/Amp/
  Jules), so running from a ponytail checkout already applies the rules with
  zero setup; this plugin adds the always-on injection on top.

## Install

As a bundle in a profile:

```yaml
- insert:
    - id: ponytail
      name: './src/index.js'
      config:
        mode: full      # lite | full (default) | ultra | off
```

Or from a DeepSeek Harness source checkout / global dsh:

```bash
pnpm dsh web --patch ./cordis.patch.yml      # source checkout
dsh web --patch ./cordis.patch.yml           # global install
```

Then ask: "Use ponytail on this task" or "set ponytail to ultra".

## Levels

| Level | What change |
|-------|------------|
| `lite` | Build what's asked, but name the lazier alternative in one line. |
| `full` | The ladder enforced. Stdlib and native first. Shortest diff. Default. |
| `ultra` | YAGNI extremist. Deletion before addition. Ship the one-liner. |
| `off` | Inject nothing. |

## Validate

```bash
node scripts/canary.mjs
```

Packs the bundle, loads the packed artifact, asserts registration, per-turn
injection (full/off), level switching, and intensity filtering.

## License

MIT. Skills are copied verbatim from
[DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) (MIT).
