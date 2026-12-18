/** Build a self-contained plugin. Only explicitly enumerated files enter either archive. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync, zipSync } from 'fflate'

const root = fileURLToPath(new URL('../', import.meta.url))
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const pkg = json(join(root, 'package.json'))
const distribution = 'dsh-comfyui-studio'
assert.equal(pkg.name, `@dai-linghao/${distribution}`)
assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
if (process.env.GITHUB_REF_TYPE === 'tag') assert.equal(process.env.GITHUB_REF_NAME, `v${pkg.version}`)
const base = `${distribution}-${pkg.version}`
const output = join(root, 'release', `v${pkg.version}`)
const tmp = mkdtempSync(join(tmpdir(), 'studio-release-'))
const stage = join(tmp, 'stage')
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')
function run(bin, args, cwd = root) {
  const r = spawnSync(bin, args, { cwd, stdio: 'inherit', timeout: 90000 })
  if (r.error) throw r.error
  assert.equal(r.status, 0, `${bin} ${args[0]} failed`)
}

try {
  const files = ['LICENSE', 'README.md', 'README.en.md', 'CHANGELOG.md', 'RELEASING.md', 'icon.svg', 'locale/zh.json', 'locale/en.json', 'cordis.patch.yml', 'client/client.js']
  for (const f of files) {
    mkdirSync(dirname(join(stage, f)), { recursive: true })
    copyFileSync(join(root, f), join(stage, f))
  }
  const host = join(stage, 'lib/index.js')
  const meta = join(tmp, 'esbuild.json')
  const cli = resolve(root, 'node_modules/esbuild/bin/esbuild')
  const args = ['lib/index.js', '--bundle', '--platform=node', '--format=esm', '--target=node22', '--legal-comments=inline',
    `--outfile=${host}`, `--metafile=${meta}`]
  // With npm --ignore-scripts esbuild's launcher is a JS shim on all platforms.
  if (process.platform === 'win32') run(process.execPath, [cli, ...args])
  else run(cli, args)
  const metadata = json(meta)
  for (const out of Object.values(metadata.outputs)) {
    for (const imp of out.imports) assert(isBuiltin(imp.path), `External runtime dependency: ${imp.path}`)
  }
  const allowed = new Set(['@deepseek-ai/schemastery', '@deepseek-ai/cosmokit', '@standard-schema/spec', 'fflate'])
  const licenses = new Map()
  for (const path of Object.keys(metadata.inputs).sort()) {
    if (!path.startsWith('node_modules/')) { assert(path.startsWith('lib/'), path); continue }
    const match = /^(.*node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(path)
    assert(match && allowed.has(match[2]), `Review bundled dependency: ${path}`)
    const folder = join(root, match[1])
    const dep = json(join(folder, 'package.json'))
    assert.equal(dep.license, 'MIT')
    licenses.set(`${dep.name}@${dep.version}`, readFileSync(join(folder, 'LICENSE'), 'utf8').trim())
  }
  assert(licenses.size > 0)
  writeFileSync(join(stage, 'THIRD-PARTY-NOTICES.txt'), [...licenses].map(([id, text]) => `${id}\n\n${text}\n`).join('\n---\n\n'))
  const manifest = { ...pkg, exports: { ...pkg.exports, '.': './lib/index.js' },
    peerDependenciesMeta: Object.fromEntries(Object.keys(pkg.peerDependencies).map(id => [id, { optional: true }])) }
  for (const key of ['scripts', 'dependencies', 'devDependencies', 'types', 'files']) delete manifest[key]
  writeFileSync(join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  files.push('lib/index.js', 'package.json', 'THIRD-PARTY-NOTICES.txt')
  const zip = `${base}.zip`, tgz = `${base}.tgz`
  const contents = Object.fromEntries(files.sort().map(file => [`${distribution}/${file}`, readFileSync(join(stage, file))]))
  writeFileSync(join(tmp, zip), zipSync(contents, { level: 9, mtime: new Date(2026, 0, 1) }))
  assert(process.env.npm_execpath, 'Use npm run release')
  run(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts', '--offline', '--cache', join(tmp, 'npm-cache'), '--pack-destination', tmp], stage)
  // npm prefixes a scoped tarball with the owner. Keep the existing GitHub asset names stable.
  copyFileSync(join(tmp, `dai-linghao-${tgz}`), join(tmp, tgz))
  // Verify both real archives outside the checkout, without relying on its node_modules.
  for (const [file, folder] of [[zip, distribution], [tgz, 'package']]) {
    const check = join(tmp, `test-${folder}`)
    mkdirSync(check)
    if (file === zip) {
      const unpacked = unzipSync(readFileSync(join(tmp, file)))
      assert.deepEqual(Object.keys(unpacked).sort(), Object.keys(contents).sort())
      for (const [key, bytes] of Object.entries(unpacked)) {
        mkdirSync(dirname(join(check, key)), { recursive: true })
        writeFileSync(join(check, key), bytes)
      }
    } else run('tar', ['-xzf', join(tmp, file), '-C', check])
    const dir = join(check, folder)
    const actual = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => !f.isDirectory())
    assert.equal(actual.length, files.length)
    assert(actual.every(f => f.isFile()))
    for (const f of files) assert.equal(digest(join(dir, f)), digest(join(stage, f)), f)
    for (const entry of ['lib/index.js', 'client/client.js']) run(process.execPath, ['--check', entry], dir)
    mkdirSync(join(dir, 'scripts'))
    copyFileSync(join(root, 'scripts/test-host-compat.mjs'), join(dir, 'scripts/test-host-compat.mjs'))
    run(process.execPath, ['scripts/test-host-compat.mjs'], dir)
    console.log(`Verified ${file}: ${files.length} files, no dependency installation`)
  }
  mkdirSync(output, { recursive: true })
  for (const f of [zip, tgz]) copyFileSync(join(tmp, f), join(output, f))
  writeFileSync(join(output, 'SHA256SUMS.txt'), [zip, tgz].map(f => `${digest(join(output, f))}  ${f}\n`).join(''))
  console.log(`Release ready: ${output}`)
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
}
