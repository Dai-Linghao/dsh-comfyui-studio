/**
 * The ComfyUI settings page (settings.section, id 'comfyui'). Reads the
 * redacted host config over /comfyui/config, persists edits through the same
 * route, and probes the server over /comfyui/test.
 */
import { createElement as h, useEffect, useRef, useState } from 'react'
import { getJson, postJson } from './api.ts'
import { connectionDetail } from './connection.tsx'
import { getLang, setLang, type Lang } from './i18n.ts'

export interface ComfyUISettingsProps {
  t: (key: string, ...rest: unknown[]) => string
  close: () => void
}

interface ConfigView {
  baseUrl: string
  apiKeyEnv: string
  hasApiKey: boolean
  timeoutMs: number
  pollIntervalMs: number
  maxMediaItems: number
  mediaHost: string
  comfyuiDirs: string[]
  skillsDir: string
  outputDir: string
  /** The path packs actually use, including the `<dataDir>/skills` default. */
  skillsRoot: string
  writable: boolean
}

interface TestResult {
  ok: boolean
  text: string
}

/** The ComfyUI settings page component. */
export function ComfyUISettings({ t }: ComfyUISettingsProps): ReturnType<typeof h> {
  const [config, setConfig] = useState<ConfigView | null>(null)
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKeyEnv, setApiKeyEnv] = useState('')
  const [mediaHost, setMediaHost] = useState('')
  const [comfyuiDirs, setComfyuiDirs] = useState<string[]>([])
  const [skillsDir, setSkillsDir] = useState('')
  const [outputDir, setOutputDir] = useState('')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'failed'>('idle')
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<TestResult | null>(null)
  const probe = useRef<AbortController | null>(null)
  const unsavedConnection = config !== null && (baseUrl !== config.baseUrl || apiKeyEnv !== config.apiKeyEnv)
  const [lang, setLangState] = useState<Lang>(getLang())

  useEffect(() => {
    let cancelled = false
    getJson<ConfigView>('/comfyui/config').then((view) => {
      if (cancelled) return
      setConfig(view)
      setBaseUrl(view.baseUrl)
      setApiKeyEnv(view.apiKeyEnv)
      setMediaHost(view.mediaHost ?? '')
      setComfyuiDirs(Array.isArray(view.comfyuiDirs) ? view.comfyuiDirs : [])
      setSkillsDir(view.skillsDir ?? '')
      setOutputDir(view.outputDir ?? '')
    }).catch((error: unknown) => {
      if (cancelled) return
      setLoadError(error instanceof Error ? error.message : String(error))
    })
    return () => {
      cancelled = true
      probe.current?.abort()
    }
  }, [])

  // Invalidate even when the user edits A → B → A before the old probe settles.
  const clearProbe = (): void => {
    probe.current?.abort()
    probe.current = null
    setTesting(false)
    setTestResult(null)
    setSaveState('idle')
  }

  const save = async (): Promise<void> => {
    clearProbe()
    setSaving(true)
    try {
      // Trim blanks and drop empty rows before persisting.
      const dirs = comfyuiDirs.map((dir) => dir.trim()).filter((dir) => dir !== '')
      const payload = (await postJson('/comfyui/config', { patch: { baseUrl, apiKeyEnv, mediaHost, comfyuiDirs: dirs, skillsDir: skillsDir.trim(), outputDir: outputDir.trim() } })) as { config?: ConfigView }
      if (payload.config !== undefined) {
        setConfig(payload.config)
        setBaseUrl(payload.config.baseUrl)
        setApiKeyEnv(payload.config.apiKeyEnv)
        setMediaHost(payload.config.mediaHost ?? '')
        setComfyuiDirs(payload.config.comfyuiDirs ?? [])
        setSkillsDir(payload.config.skillsDir ?? '')
        setOutputDir(payload.config.outputDir ?? '')
      }
      setSaveState('saved')
    } catch (error) {
      setSaveState('failed')
      const detail = connectionDetail(error instanceof Error ? error.message : String(error), '')
      if (detail) setTestResult({ ok: false, text: detail })
    } finally {
      setSaving(false)
    }
  }

  const test = async (): Promise<void> => {
    if (saving || unsavedConnection || probe.current !== null) return
    const controller = new AbortController()
    probe.current = controller
    setTesting(true)
    setTestResult(null)
    try {
      const payload = (await postJson('/comfyui/test', {}, controller.signal)) as { ok: boolean; version?: string; latencyMs?: number; error?: string }
      if (controller.signal.aborted) return
      if (payload.ok === true) {
        setTestResult({ ok: true, text: t('testOk', { version: payload.version ?? 'unknown', ms: payload.latencyMs ?? 0 }) })
      } else {
        setTestResult({ ok: false, text: t('testFail', { message: connectionDetail(payload.error ?? '', t('connOffline')) }) })
      }
    } catch (error) {
      if (controller.signal.aborted) return
      const reason = error instanceof Error ? error.message : String(error)
      setTestResult({ ok: false, text: t('testFail', { message: connectionDetail(reason, t('connOffline')) }) })
    } finally {
      if (probe.current === controller) {
        probe.current = null
        setTesting(false)
      }
    }
  }

  if (loadError !== null) {
    return h('div', { className: 'dsc-card' },
      h('div', { className: 'dsc-meta' }, `${t('saveFailed')}: ${loadError}`),
    )
  }
  if (config === null) {
    return h('div', { className: 'dsc-card' }, h('div', { className: 'dsc-meta' }, '…'))
  }

  return h('div', { className: 'dsc-form' },
    h('div', { className: 'dsc-meta' }, t('settingsDesc')),
    h('div', { className: 'dsc-field' },
      h('label', null, t('language')),
      h('select', {
        className: 'dsc-input',
        value: lang,
        onChange: (event: { target: { value: string } }) => {
          const next: Lang = event.target.value === 'en' ? 'en' : 'zh'
          setLangState(next)
          setLang(next)
          window.location.reload()
        },
      },
        h('option', { value: 'zh' }, '中文'),
        h('option', { value: 'en' }, 'English'),
      ),
      h('div', { className: 'dsc-hint' }, t('languageHint')),
    ),
    h('div', { className: 'dsc-field' },
      h('label', null, t('baseUrl')),
      h('input', {
        className: 'dsc-input', disabled: saving || !config.writable,
        value: baseUrl,
        placeholder: 'http://127.0.0.1:8188',
        onChange: (event: { target: { value: string } }) => { clearProbe(); setBaseUrl(event.target.value) },
      }),
      h('div', { className: 'dsc-hint' }, t('baseUrlHint')),
    ),
    h('div', { className: 'dsc-field' },
      h('label', null, t('apiKeyEnv')),
      h('input', {
        className: 'dsc-input', disabled: saving || !config.writable,
        value: apiKeyEnv,
        placeholder: 'COMFYUI_API_KEY',
        onChange: (event: { target: { value: string } }) => { clearProbe(); setApiKeyEnv(event.target.value) },
      }),
      h('div', { className: 'dsc-hint' }, `${t('apiKeyEnvHint')} — ${config.hasApiKey ? t('hasApiKey') : t('noApiKey')}`),
    ),
    h('div', { className: 'dsc-field' },
      h('label', null, t('mediaHost')),
      h('input', {
        value: mediaHost,
        placeholder: 'http://192.168.1.5:3080',
        onChange: (event: { target: { value: string } }) => { setMediaHost(event.target.value); setSaveState('idle') },
      }),
      h('div', { className: 'dsc-hint' }, t('mediaHostHint')),
    ),
    h('div', { className: 'dsc-field' },
      h('label', null, t('comfyuiDirs')),
      comfyuiDirs.map((dir, index) => h('div', {
        key: `dsc-dir-${index}`,
        style: { display: 'flex', gap: '8px', marginBottom: '8px', alignItems: 'center' },
      },
        h('input', {
          className: 'dsc-input',
          value: dir,
          placeholder: t('comfyuiDirPlaceholder'),
          style: { flex: '1' },
          onChange: (event: { target: { value: string } }) => {
            const next = comfyuiDirs.slice()
            next[index] = event.target.value
            setComfyuiDirs(next)
            setSaveState('idle')
          },
        }),
        h('button', {
          className: 'dsc-btn',
          title: t('comfyuiDirRemove'),
          disabled: !config.writable,
          onClick: () => {
            const next = comfyuiDirs.slice()
            next.splice(index, 1)
            setComfyuiDirs(next)
            setSaveState('idle')
          },
        }, '×'),
      )),
      h('button', {
        className: 'dsc-btn',
        disabled: !config.writable,
        onClick: () => {
          setComfyuiDirs([...comfyuiDirs, ''])
          setSaveState('idle')
        },
      }, t('comfyuiDirAdd')),
      h('div', { className: 'dsc-hint' }, t('comfyuiDirsHint')),
    ),
    h('div', { className: 'dsc-field' },
      h('label', null, t('outputDir')),
      h('input', {
        className: 'dsc-input',
        value: outputDir,
        disabled: !config.writable,
        placeholder: t('outputDirPlaceholder'),
        onChange: (event: { target: { value: string } }) => { setOutputDir(event.target.value); setSaveState('idle') },
      }),
      h('div', { className: 'dsc-hint' }, t('outputDirHint')),
    ),
    h('div', { className: 'dsc-field' },
      h('label', null, t('skillsDir')),
      h('input', {
        className: 'dsc-input',
        value: skillsDir,
        placeholder: config.skillsRoot,
        onChange: (event: { target: { value: string } }) => { setSkillsDir(event.target.value); setSaveState('idle') },
      }),
      h('div', { className: 'dsc-hint' }, t('skillsDirHint', { current: config.skillsRoot })),
    ),
    h('div', { className: 'dsc-row' },
      h('button', { className: 'dsc-btn', disabled: saving || !config.writable, onClick: () => void save() }, t('save')),
      h('button', { className: 'dsc-btn', disabled: testing || saving || unsavedConnection, onClick: () => void test() }, testing ? t('testing') : t('testSavedAddress')),
      saveState === 'saved' ? h('span', { className: 'dsc-note' }, t('saved')) : null,
      saveState === 'failed' ? h('span', { className: 'dsc-note' }, t('saveFailed')) : null,
    ),
    unsavedConnection ? h('div', { className: 'dsc-hint', role: 'status' }, t('saveBeforeTest')) : null,
    testResult !== null
      ? h('div', { className: testResult.ok ? 'dsc-ok' : 'dsc-err', role: 'status' }, testResult.text)
      : null,
    config.writable ? null : h('div', { className: 'dsc-hint' }, t('configNotWritable')),
  )
}
