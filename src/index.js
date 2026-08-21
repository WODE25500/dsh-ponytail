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
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'ponytail'

// Plugin directory (absolute) — resolves the bundled skill files.
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url)) + '/..'

export const inject = ['tools', 'systemPrompt', 'skills']

// ---------------------------------------------------------------------------
// Config (Schemastery)
// ---------------------------------------------------------------------------

export const Config = Schema.object({
  mode: Schema.union(['off', 'lite', 'full', 'ultra'])
    .default('full')
    .description('Ponytail intensity: lite (name the lazier option), full (ladder enforced, default), ultra (YAGNI extremist), off (inject nothing)'),
  order: Schema.number()
    .default(120)
    .description('System-prompt section order; tool guidance lives at 100-199, keep this inside that band'),
})

// ---------------------------------------------------------------------------
// Intensity filtering (mirrors upstream hooks/ponytail-instructions.js)
// ---------------------------------------------------------------------------

const RUNTIME_MODES = ['off', 'lite', 'full', 'ultra']

function normalizeMode(mode) {
  if (typeof mode !== 'string') return null
  const normalized = mode.trim().toLowerCase()
  return RUNTIME_MODES.includes(normalized) ? normalized : null
}

function filterSkillBodyForMode(body, mode) {
  const effectiveMode = normalizeMode(mode) || 'full'
  const withoutFrontmatter = String(body || '').replace(/^---[\s\S]*?---\s*/, '')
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
  const effectiveMode = normalizeMode(mode) || 'full'
  const body = readSkillBody('ponytail')
  if (!body) {
    return `PONYTAIL MODE ACTIVE — level: ${effectiveMode}. Apply the ponytail ladder: YAGNI first, reuse what exists, stdlib/native before custom code, one line before fifty; ship the minimum that works.`
  }
  return `PONYTAIL MODE ACTIVE — level: ${effectiveMode}\n\n` + filterSkillBodyForMode(body, effectiveMode)
}

// ---------------------------------------------------------------------------
// Skill catalog (frontmatter descriptions, one line each)
// ---------------------------------------------------------------------------

const SKILLS = [
  { name: 'ponytail', desc: 'Forces the laziest solution that actually works: YAGNI, stdlib first, one line before fifty. Intensity lite/full/ultra. Use on any coding task.' },
  { name: 'ponytail-review', desc: 'Review the current diff for over-engineering; hand back a delete-list.' },
  { name: 'ponytail-audit', desc: 'Audit the whole repo for over-engineering, not just the diff.' },
  { name: 'ponytail-debt', desc: 'Harvest deferred `ponytail:` shortcut comments into a ledger.' },
  { name: 'ponytail-gain', desc: 'Show the measured impact scoreboard (less code, less cost, more speed).' },
  { name: 'ponytail-help', desc: 'Quick reference for the ponytail commands and levels.' },
]

// ---------------------------------------------------------------------------
// Plugin entry
// ---------------------------------------------------------------------------

export function apply(ctx, config = {}) {
  // 1. Always-on per-turn injection of the active level's ruleset.
  ctx.systemPrompt.section({
    name: 'ponytail',
    order: config.order ?? 120,
    text: () => {
      const mode = normalizeMode(config.mode) || 'full'
      return mode === 'off' ? '' : getPonytailInstructions(mode)
    },
  })

  // 2. Level-switch tool (dsh's stand-in for the /ponytail slash command).
  ctx.tools.register(
    defineTool({
      name: 'ponytail',
      description:
        'Set Ponytail intensity for this session: lite (build what is asked, name the lazier alternative), full (ladder enforced, default), ultra (YAGNI extremist), off (disable). No argument reports the current level.',
      parameters: {
        mode: { type: 'string', description: 'lite | full | ultra | off (optional; omit to report current)' },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      async execute(args) {
        const requested = args?.mode
        if (requested === undefined || requested === null || requested === '') {
          return `ponytail: ${normalizeMode(config.mode) || 'full'}`
        }
        const next = normalizeMode(requested)
        if (!next) {
          return `ponytail: unknown level "${requested}" — use lite, full, ultra, or off. Current: ${normalizeMode(config.mode) || 'full'}`
        }
        config.mode = next
        return `ponytail: ${next}`
      },
    }),
  )

  // 3. Six skills (bodies read from the bundled SKILL.md files).
  for (const s of SKILLS) {
    ctx.skills.register({
      name: s.name,
      description: s.desc,
      content: readSkillBody(s.name),
    })
  }

  ctx.logger?.info?.('[dsh-ponytail] registered 1 tool + 6 skills; mode=' + (normalizeMode(config.mode) || 'full'))
}
