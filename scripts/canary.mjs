// dsh-ponytail canary — packs the plugin, extracts the tarball, loads the
// packed artifact into a mock Cordis context, and asserts:
//   1. bundle completeness (cordis.patch.yml present, skills shipped),
//   2. the plugin registers 1 tool + 6 skills,
//   3. systemPrompt.section() receives a per-turn provider whose output
//      contains the ladder and respects the mode (off => empty),
//   4. the ponytail tool switches levels and reports the current one,
//   5. intensity filtering keeps only the active level's table row.
//
// Run: node scripts/canary.mjs   (requires npm + deps resolvable)

import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// Isolate ponytail persistence: the tool writes config.json on level switches.
// Point XDG_CONFIG_HOME at a scratch dir so the canary never touches the real
// ~/.config/ponytail (or %APPDATA%) on the machine running it.
const scratchConfig = join(process.cwd(), '.canary-config')
rmSync(scratchConfig, { recursive: true, force: true })
mkdirSync(scratchConfig, { recursive: true })
process.env.XDG_CONFIG_HOME = scratchConfig
delete process.env.PONYTAIL_DEFAULT_MODE
process.on('exit', () => {
  try { rmSync(scratchConfig, { recursive: true, force: true }) } catch {}
})
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const root = dirname(dirname(fileURLToPath(import.meta.url)))
const { Context } = require('@deepseek-ai/cordis')

let failures = 0
function check(name, cond, detail = '') {
  if (cond) console.log(`  ✅ ${name}`)
  else { failures++; console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`) }
}

// ---------------------------------------------------------------------------
// 1. bundle completeness
// ---------------------------------------------------------------------------
console.log('1. bundle completeness (npm pack)')
const packOut = execSync('npm pack --dry-run --json', { cwd: root, encoding: 'utf8' })
const packInfo = JSON.parse(packOut)
const packedFiles = packInfo.map((p) => p.files.map((f) => f.path)).flat()
check('cordis.patch.yml packed', packedFiles.includes('cordis.patch.yml'))
check('src/index.js packed', packedFiles.some((f) => f === 'src/index.js' || f.endsWith('/src/index.js')))
check('6 skills packed', ['ponytail','ponytail-review','ponytail-audit','ponytail-debt','ponytail-gain','ponytail-help']
  .every((n) => packedFiles.includes(`skills/${n}/SKILL.md`)))

// ---------------------------------------------------------------------------
// 2. load the packed artifact and assert registration
// ---------------------------------------------------------------------------
console.log('2. real pack + extract + load')
const tarball = JSON.parse(execSync('npm pack --json', { cwd: root, encoding: 'utf8' }))[0].filename
check('tarball produced', !!tarball && existsSync(join(root, tarball)), tarball || 'no tarball')
const scratch = join(root, '.canary-pack')
rmSync(scratch, { recursive: true, force: true })
mkdirSync(scratch, { recursive: true })
execSync(`tar -xzf "${tarball}" -C "${scratch}"`, { cwd: root, encoding: 'utf8' })
const packedRoot = join(scratch, 'package')
check('extracted package/ has src/index.js', existsSync(join(packedRoot, 'src/index.js')))
process.on('exit', () => {
  try { rmSync(join(root, tarball), { force: true }) } catch {}
  try { rmSync(scratch, { recursive: true, force: true }) } catch {}
})

const ctx = new Context()
const tools = {}
const skills = []
let sectionReg = null
ctx.tools = { register(d) { tools[d.name] = d; return () => {} } }
ctx.skills = { register(s) { skills.push(s); return () => {} } }
ctx.systemPrompt = { section(s) { sectionReg = s; return () => {} } }
ctx.logger = { info: () => {} }

const { apply } = await import(pathToFileURL(join(packedRoot, 'src/index.js')).href)
apply(ctx, { mode: 'full' })

check('1 tool registered (ponytail)', !!tools['ponytail'])
check('6 skills registered', skills.length === 6, `got ${skills.length}`)
check('skill names match', skills.map((s) => s.name).sort().join(',') === 'ponytail,ponytail-audit,ponytail-debt,ponytail-gain,ponytail-help,ponytail-review')
check('skill content has no frontmatter', skills.every((s) => !/^---/.test(s.content || '')), 'frontmatter leaked into skill content')
check('skill content non-empty', skills.every((s) => (s.content || '').trim().length > 0))
check('skill descriptions match upstream (first line)', skills.find((s) => s.name === 'ponytail')?.description?.startsWith('Forces the laziest solution'))
check('systemPrompt.section registered', !!sectionReg, 'no section registration')
check('section name=ponytail', sectionReg?.name === 'ponytail')

// ---------------------------------------------------------------------------
// 3. per-turn provider: full mode injects the ladder; off injects nothing
// ---------------------------------------------------------------------------
console.log('3. per-turn injection respects mode')
const fullText = sectionReg.text({})
check('full mode injects ladder', fullText.includes('The ladder') || fullText.includes('the ladder'), fullText.slice(0, 100))
check('full mode carries mode marker', fullText.includes('PONYTAIL MODE ACTIVE — level: full'))
check('full mode keeps lite row? no (filtered)', !/\|\s*\*\*lite\*\*\s*\|/.test(fullText), 'lite row should be filtered at full')

const ctx2 = new Context()
const tools2 = {}
const skills2 = []
let sectionReg2 = null
ctx2.tools = { register(d) { tools2[d.name] = d; return () => {} } }
ctx2.skills = { register(s) { skills2.push(s); return () => {} } }
ctx2.systemPrompt = { section(s) { sectionReg2 = s; return () => {} } }
ctx2.logger = { info: () => {} }
apply(ctx2, { mode: 'off' })
check('off mode injects nothing', sectionReg2.text({}) === '', (sectionReg2.text({}) || '').slice(0, 60))

// ---------------------------------------------------------------------------
// 4. ponytail tool: report / switch / reject
// ---------------------------------------------------------------------------
console.log('4. ponytail level tool')
const report = await tools['ponytail'].execute({}, {})
check('reports current level', report.includes('full'), report)
const switched = await tools['ponytail'].execute({ mode: 'ultra' }, {})
check('switches to ultra', switched.includes('ultra'), switched)
const bad = await tools['ponytail'].execute({ mode: 'extreme' }, {})
check('rejects unknown level', bad.includes('unknown level'), bad.slice(0, 100))
const rev = await tools['ponytail'].execute({ mode: 'review' }, {})
check('switches to review (session mode)', rev.includes('review'), rev)
const off = await tools['ponytail'].execute({ mode: 'off' }, {})
check('switches to off', off.includes('off'), off)

// ---------------------------------------------------------------------------
// 5. intensity filtering: ultra keeps its row, review example filtered
// ---------------------------------------------------------------------------
console.log('5. intensity filtering')
const ctx3 = new Context()
let sectionReg3 = null
ctx3.tools = { register: () => () => {} }
ctx3.skills = { register: () => () => {} }
ctx3.systemPrompt = { section(s) { sectionReg3 = s; return () => {} } }
ctx3.logger = { info: () => {} }
apply(ctx3, { mode: 'ultra' })
const ultraText = sectionReg3.text({})
check('ultra mode keeps ultra row', /\|\s*\*\*ultra\*\*\s*\|/.test(ultraText), 'ultra row missing')
// "full"/"lite" appear in the rules prose (e.g. "Default: **full**") and must
// survive; the INTENSITY TABLE rows are what get filtered per mode.
check('ultra mode drops lite table row', !/\|\s*\*\*lite\*\*\s*\|/.test(ultraText), 'lite row leaked into ultra')
check('ultra mode drops full table row', !/\|\s*\*\*full\*\*\s*\|/.test(ultraText), 'full row leaked into ultra')

// ---------------------------------------------------------------------------
// 5b. review mode: independent marker, no skill-body injection
// ---------------------------------------------------------------------------
console.log('5b. review mode')
const ctx4 = new Context()
let sectionReg4 = null
ctx4.tools = { register: () => () => {} }
ctx4.skills = { register: () => () => {} }
ctx4.systemPrompt = { section(s) { sectionReg4 = s; return () => {} } }
ctx4.logger = { info: () => {} }
apply(ctx4, { mode: 'review' })
const reviewText = sectionReg4.text({})
check('review mode injects marker', reviewText.includes('PONYTAIL MODE ACTIVE — level: review'), reviewText.slice(0, 80))
check('review mode references the skill', reviewText.includes('ponytail-review skill'), reviewText.slice(0, 120))

// ---------------------------------------------------------------------------
// 6. persistence: switch writes config.json (isolated via XDG_CONFIG_HOME);
//    review is session-only and is NOT persisted; env overrides file.
// ---------------------------------------------------------------------------
console.log('6. persistence (isolated XDG_CONFIG_HOME)')
const cfgPath = join(scratchConfig, 'ponytail', 'config.json')
await tools['ponytail'].execute({ mode: 'ultra' }, {})
check('switch to ultra persisted defaultMode', existsSync(cfgPath) && JSON.parse(readFileSync(cfgPath, 'utf8')).defaultMode === 'ultra')
await tools['ponytail'].execute({ mode: 'review' }, {})
check('review not persisted (stays ultra)', existsSync(cfgPath) && JSON.parse(readFileSync(cfgPath, 'utf8')).defaultMode === 'ultra')

// env beats file: with PONYTAIL_DEFAULT_MODE=lite and file=ultra, a fresh
// apply without explicit config.mode starts at lite.
process.env.PONYTAIL_DEFAULT_MODE = 'lite'
const ctx5 = new Context()
let sectionReg5 = null
ctx5.tools = { register: () => () => {} }
ctx5.skills = { register: () => () => {} }
ctx5.systemPrompt = { section(s) { sectionReg5 = s; return () => {} } }
ctx5.logger = { info: () => {} }
apply(ctx5, {})
check('env PONYTAIL_DEFAULT_MODE wins over file', sectionReg5.text({}).includes('level: lite'), sectionReg5.text({}).slice(0, 60))

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`)
process.exit(failures === 0 ? 0 : 1)
