/** Run each suite separately: fixtures replace global transports, and some tests call process.exit. */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const scripts = new URL('./', import.meta.url)
const suites = readdirSync(scripts).filter(file => /^test-[a-z0-9-]+\.mjs$/.test(file)).sort()
if (!suites.length) throw new Error('No test suites found')
for (const name of suites) {
  console.log(`\n${name}`)
  const result = spawnSync(process.execPath, [fileURLToPath(new URL(name, scripts))], {
    cwd: new URL('../', scripts), stdio: 'inherit', timeout: 60_000,
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
console.log(`All ${suites.length} suites passed`)
