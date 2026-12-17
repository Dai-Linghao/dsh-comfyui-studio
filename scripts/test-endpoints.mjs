/** Endpoint addresses are visible in UI, tool output, and error reports. */
import assert from 'node:assert/strict'
import { resolveConfig, validateEndpoint } from '../lib/config.js'

assert.equal(validateEndpoint(' https://test.invalid/comfy/ '), 'https://test.invalid/comfy')
assert.equal(validateEndpoint('', true), '')
assert.equal(resolveConfig({}, '.').baseUrl, 'http://127.0.0.1:8188')
for (const unsafe of ['https://user:example@test.invalid', 'https://test.invalid/?key=example', 'https://test.invalid/#example', 'file:///example']) {
  for (const key of ['baseUrl', 'mediaHost']) {
    assert.throws(() => resolveConfig({ [key]: unsafe }, '.'), err => !err.message.includes('example'))
  }
}
console.log('PASS: endpoint validation and error redaction')
