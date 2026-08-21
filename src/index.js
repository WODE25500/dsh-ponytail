// dsh-ponytail — Ponytail (lazy senior dev mode) for DeepSeek Harness.
//
// Ports https://github.com/DietrichGebert/ponytail to dsh:
//  - every-turn system-prompt injection of the active intensity level's
//    ruleset (via ctx.systemPrompt.section, like the other hosts' per-turn
//    injection),
//  - a `ponytail` tool to switch lite/full/ultra/off (dsh's stand-in for the
//    /ponytail slash command),
//  - the six ponytail skills (ponytail, -review, -audit, -debt, -gain, -help)
//    registered via ctx.skills.register().
//
// The ruleset text is the upstream `skills/ponytail/SKILL.md` body filtered
// per intensity level, mirroring hooks/ponytail-instructions.js. AGENTS.md is
// NOT bundled here: dsh's dsh-agent-instructions already auto-loads a
// project's AGENTS.md (as CodeWhale/Amp/Jules do), so a checkout of ponytail
// works in dsh with zero setup; this plugin adds the always-on injection,
// level switching, and the skill catalog.

import Schema from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import os from 'node:os'

export const name = 'ponytail'

// Plugin directory (absolute) — resolves the bundled skill files.
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url)) + '/..'

export const inject = ['tools', 'systemPrompt', 'skills']

// ---------------------------------------------------------------------------
// Config (Schemastery)
// ---------------------------------------------------------------------------

export const Config = Schema.object({
  mode: Schema.union(['off', 'lite', 'full', 'ultra', 'review'])
    .default('full')
    .description('Ponytail intensity: lite (name the lazier option), full (ladder enforced, default), ultra (YAGNI extremist), review (session-only, behavior from the ponytail-review skill), off (inject nothing)'),
  order: Schema.number()
    .default(120)
    .description('System-prompt section order; tool guidance lives at 100-199, keep this inside that band'),
})

// ---------------------------------------------------------------------------
// Intensity filtering (mirrors upstream hooks/ponytail-instructions.js)
// ---------------------------------------------------------------------------

// Runtime levels: off/lite/full/ultra. `review` is a session-only mode valid
// for switching but never a persisted default (upstream #377).
const RUNTIME_MODES = ['off', 'lite', 'full', 'ultra']
const VALID_MODES = ['off', 'lite', 'full', 'ultra', 'review']
const INDEPENDENT_MODES = new Set(['review'])

function normalizeMode(mode) {
  if (typeof mode !== 'string') return null
  const normalized = mode.trim().toLowerCase()
  return RUNTIME_MODES.includes(normalized) ? normalized : null
}

function normalizeSwitchMode(mode) {
  if (typeof mode !== 'string') return null
  const normalized = mode.trim().toLowerCase()
  return VALID_MODES.includes(normalized) ? normalized : null
}

// ---------------------------------------------------------------------------
// Persistence — shares state with every other ponytail host:
//   PONYTAIL_DEFAULT_MODE env (highest) > ~/.config/ponytail/config.json
//   defaultMode (XDG_CONFIG_HOME / %APPDATA% on Windows) > 'full'.
// The tool writes the switch back so a resumed dsh session (or another host)
// sees the same level, matching upstream writeDefaultMode.
// ---------------------------------------------------------------------------

function getConfigPath() {
  const base = process.env.XDG_CONFIG_HOME
    ? join(process.env.XDG_CONFIG_HOME, 'ponytail')
    : process.platform === 'win32'
      ? join(process.env.APPDATA || join(os.homedir(), 'AppData', 'Roaming'), 'ponytail')
      : join(os.homedir(), '.config', 'ponytail')
  return join(base, 'config.json')
}

function readDefaultMode() {
  const envMode = process.env.PONYTAIL_DEFAULT_MODE
  if (envMode && RUNTIME_MODES.includes(envMode.toLowerCase())) {
    return envMode.toLowerCase()
  }
  try {
    const config = JSON.parse(readFileSync(getConfigPath(), 'utf8').replace(/^\uFEFF/, ''))
    if (config.defaultMode && RUNTIME_MODES.includes(String(config.defaultMode).toLowerCase())) {
      return String(config.defaultMode).toLowerCase()
    }
  } catch {
    // no config file — fall through
  }
  return 'full'
}

function writeDefaultMode(mode) {
  const normalized = normalizeMode(mode)
  if (!normalized) return null
  const configPath = getConfigPath()
  try {
    mkdirSync(dirname(configPath), { recursive: true })
    let config = {}
    try { config = JSON.parse(readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '')) || {} } catch {}
    if (typeof config !== 'object' || Array.isArray(config)) config = {}
    config.defaultMode = normalized
    writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8')
    return normalized
  } catch {
    return null // read-only home etc. — mode still applies for this session
  }
}

// Strip YAML frontmatter (--- name/description ... ---) from a skill body:
// dsh's renderSkillContent embeds content verbatim and frontmatter removal is
// the provider's job, exactly like dsh-skill-filesystem does for disk skills.
function stripFrontmatter(text) {
  return String(text || '').replace(/^---[\s\S]*?---\s*/, '')
}

function filterSkillBodyForMode(body, mode) {
  const effectiveMode = normalizeMode(mode) || 'full'
  const withoutFrontmatter = stripFrontmatter(body)
  return withoutFrontmatter
    .split(/\r?\n/)
    .filter((line) => {
      const tableLabel = line.match(/^\|\s*\*\*(.+?)\*\*\s*\|/)
      if (tableLabel) {
        const labelMode = normalizeMode(tableLabel[1].trim())
        if (labelMode) return labelMode === effectiveMode
      }
      const exampleLabel = line.match(/^-\s*([^:]+):\s*"/)
      if (exampleLabel) {
        const labelMode = normalizeMode(exampleLabel[1].trim())
        if (labelMode) return labelMode === effectiveMode
      }
      return true
    })
    .join('\n')
}

function readSkillBody(name) {
  try {
    return readFileSync(join(PLUGIN_DIR, 'skills', name, 'SKILL.md'), 'utf8')
  } catch {
    return ''
  }
}

function getPonytailInstructions(mode) {
  const configuredMode = normalizeSwitchMode(mode) || 'full'
  if (INDEPENDENT_MODES.has(configuredMode)) {
    return `PONYTAIL MODE ACTIVE — level: review. Behavior defined by /ponytail-review skill.`
  }
  const effectiveMode = normalizeMode(configuredMode) || 'full'
  const body = readSkillBody('ponytail')
  if (!body) {
    return `PONYTAIL MODE ACTIVE — level: ${effectiveMode}. Apply the ponytail ladder: YAGNI first, reuse what exists, stdlib/native before custom code, one line before fifty; ship the minimum that works.`
  }
  return `PONYTAIL MODE ACTIVE — level: ${effectiveMode}\n\n` + filterSkillBodyForMode(body, effectiveMode)
}

// ---------------------------------------------------------------------------
// Skill catalog — descriptions are the upstream SKILL.md frontmatter
// description (first block); bodies are the SKILL.md files with frontmatter
// stripped (dsh renders content verbatim).
// ---------------------------------------------------------------------------

const SKILLS = [
  { name: 'ponytail', desc: 'Forces the laziest solution that actually works, simplest, shortest, most minimal. Channels a senior dev who has seen everything: question whether the task needs to exist at all (YAGNI), reach for the standard library before custom code, native platform features before dependencies, one line before fifty. Supports intensity levels: lite, full (default), ultra. Use on ANY coding task: writing, adding, refactoring, fixing, reviewing, or designing code, and choosing libraries or dependencies. Also use whenever the user says "ponytail", "be lazy", "lazy mode", "simplest solution", "minimal solution", "yagni", "do less", or "shortest path", or complains about over-engineering, bloat, boilerplate, or unnecessary dependencies. Do NOT use for non-coding requests (general knowledge, prose, translation, summaries, recipes).' },
  { name: 'ponytail-review', desc: 'Code review focused exclusively on over-engineering. Finds what to delete: reinvented standard library, unneeded dependencies, speculative abstractions, dead flexibility. One line per finding: location, what to cut, what replaces it. Use when the user says "review for over-engineering", "what can we delete", "is this over-engineered", "simplify review", or invokes /ponytail-review. Complements correctness-focused review, this one only hunts complexity.' },
  { name: 'ponytail-audit', desc: 'Whole-repo audit for over-engineering. Like ponytail-review, but scans the entire codebase instead of a diff: a ranked list of what to delete, simplify, or replace with stdlib/native equivalents. Use when the user says "audit this codebase", "audit for over-engineering", "what can I delete from this repo", "find bloat", "ponytail-audit", or "/ponytail-audit". One-shot report, does not apply fixes.' },
  { name: 'ponytail-debt', desc: 'Harvest every `ponytail:` comment in the codebase into a debt ledger, so the deliberate shortcuts and deferrals ponytail leaves behind get tracked instead of rotting into "later means never". Use when the user says "ponytail debt", "/ponytail-debt", "what did ponytail defer", "list the shortcuts", "ponytail ledger", or "what did we mark to do later". One-shot report, changes nothing.' },
  { name: 'ponytail-gain', desc: 'Show ponytail\'s measured impact as a compact scoreboard: less code, less cost, more speed, from the benchmark medians. One-shot display, not a persistent mode, and not a per-repo number. Trigger: /ponytail-gain, "ponytail gain", "what does ponytail save", "show ponytail impact", "ponytail scoreboard".' },
  { name: 'ponytail-help', desc: 'Quick-reference card for all ponytail modes, skills, and commands. One-shot display, not a persistent mode. Trigger: /ponytail-help, "ponytail help", "what ponytail commands", "how do I use ponytail".' },
]

// ---------------------------------------------------------------------------
// Plugin entry
// ---------------------------------------------------------------------------

export function apply(ctx, config = {}) {
  // Initial level: explicit plugin config wins; otherwise the shared ponytail
  // persistence (PONYTAIL_DEFAULT_MODE env > config.json defaultMode > 'full').
  const initialMode = normalizeSwitchMode(config.mode) || readDefaultMode()

  // 1. Always-on per-turn injection of the active level's ruleset.
  ctx.systemPrompt.section({
    name: 'ponytail',
    order: config.order ?? 120,
    text: () => {
      const mode = normalizeSwitchMode(config.mode) || initialMode
      return mode === 'off' ? '' : getPonytailInstructions(mode)
    },
  })

  // 2. Level-switch tool (dsh's stand-in for the /ponytail slash command).
  ctx.tools.register(
    defineTool({
      name: 'ponytail',
      description:
        'Set Ponytail intensity for this session: lite (build what is asked, name the lazier alternative), full (ladder enforced, default), ultra (YAGNI extremist), review (session-only, behavior from the ponytail-review skill), off (disable). No argument reports the current level.',
      parameters: {
        mode: { type: 'string', description: 'lite | full | ultra | review | off (optional; omit to report current)' },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      async execute(args) {
        const requested = args?.mode
        const current = () => normalizeSwitchMode(config.mode) || initialMode
        if (requested === undefined || requested === null || requested === '') {
          return `ponytail: ${current()}`
        }
        const next = normalizeSwitchMode(requested)
        if (!next) {
          return `ponytail: unknown level — use lite, full, ultra, review, or off. Current: ${current()}`
        }
        config.mode = next
        // Persist so a resumed session (or another ponytail host) sees the
        // same level; review is session-only and is NOT persisted (upstream #377).
        if (next !== 'review') writeDefaultMode(next)
        return `ponytail: ${next}`
      },
    }),
  )

  // 3. Six skills (frontmatter-stripped bodies, upstream descriptions).
  for (const s of SKILLS) {
    ctx.skills.register({
      name: s.name,
      description: s.desc,
      content: stripFrontmatter(readSkillBody(s.name)),
    })
  }

  ctx.logger?.info?.('[dsh-ponytail] registered 1 tool + 6 skills; mode=' + (normalizeSwitchMode(config.mode) || 'full'))
}
