import { useEffect, useMemo, useRef, useState } from 'react'

import { ApiError } from '../api.js'
import { ErrorLine, Spinner, UpdatedNotice } from '../components.jsx'
import { useApp, useLoad } from '../hooks.js'
import { browserSpeechAvailable, listVoices, onVoicesChanged, pickVoice } from '../speech.js'
import { BOARD_FONT } from '../styles.js'
import { TeachingStyle } from '../TeachingStyle.jsx'

const PROVIDERS = [['deepseek', 'providerDeepseek'], ['openai', 'providerOpenai'], ['volcengine', 'providerVolcengine'], ['minimax', 'providerMinimax'], ['azure', 'providerAzure'], ['aliyun-tokenplan', 'providerAliyunTokenPlan']]
const TEXT_SIZES = [['standard', 'textStandard'], ['large', 'textLarge'], ['larger', 'textLarger']]

export function SettingsScreen() {
  const { api, t, settings, settingsSaved, setVoiceId, speech, language } = useApp()
  const models = useLoad(() => api.call('models/list'), [])
  // An error shows under the control that failed ({ area, failure }): at the
  // top of the page it would be out of sight on a narrow window.
  const [error, setError] = useState(null)
  const errorIn = area => (error?.area === area ? error.failure : null)
  const [voices, setVoices] = useState(() => listVoices())
  const [keyDraft, setKeyDraft] = useState('')
  const [testing, setTesting] = useState(false)
  useEffect(() => onVoicesChanged(setVoices), [])

  async function attempt(area, action) {
    setError(null)
    try {
      await action()
    } catch (failure) {
      setError({ area, failure })
    }
  }

  // Saves still on their way: a field saves when it is left, and leaving it
  // by clicking Test must not test the old voice.
  const saving = useRef(Promise.resolve())
  const save = (area, patch) => {
    const run = attempt(area, async () => {
      await api.call('settings/save', { settings: patch })
      await settingsSaved()
    })
    saving.current = saving.current.then(() => run)
    return run
  }

  const routeValue = (provider, model) => (provider && model ? `${provider}::${model}` : '')
  const setRoute = (prefix, value) => {
    const [provider = '', model = ''] = value ? value.split('::') : []
    save('models', { [`${prefix}Provider`]: provider, [`${prefix}Model`]: model })
  }
  const modelOptions = useMemo(() => (models.value ?? []).map(row => ({ value: `${row.provider}::${row.model}`, label: `${row.providerName} · ${row.name}${row.images ? ' 🖼' : ''}` })), [models.value])

  const lang = language === 'zh' ? 'zh-CN' : 'en'
  const matchingVoices = voices.filter(voice => voice.lang.toLowerCase().startsWith(lang.split('-')[0]))
  const otherVoices = voices.filter(voice => !matchingVoices.includes(voice))
  const voiceOption = voice => <option key={voice.id} value={voice.id}>{voice.name} · {voice.lang}{voice.local ? '' : ' ☁'}</option>
  const provider = settings.ttsProvider ?? 'openai'
  const fields = (settings.fields?.[provider] ?? []).filter(field => !field.secret)
  const providerConfig = settings.tts?.[provider] ?? {}
  // A field that lists its values (DeepSeek's two voices) shows a list; the
  // rest are free text, saved when left. A saved value outside the list falls
  // back to the default, which is what the host speaks with anyway.
  const fieldValue = field => (field.options.some(option => option.value === providerConfig[field.key])
    ? providerConfig[field.key]
    : (field.default ?? field.options[0].value))

  async function test() {
    setError(null)
    setTesting(true)
    try {
      await saving.current
      speech.configure({ engine: settings.voiceEngine ?? 'browser', voiceId: settings.voiceId || undefined, language: lang, rate: settings.voiceRate ?? 1 })
      const spoken = speech.speak(t('testSentence'), { rate: settings.voiceRate ?? 1 })
      const result = await spoken.done
      // Cloud voices say what went wrong; the system voice only names the engine's error.
      if (result?.error) setError({ area: 'test', failure: new ApiError(result.code ?? 'speech', result.error) })
    } finally {
      setTesting(false)
    }
  }

  if (!settings.voiceEngine) return <div className="aha-page"><Spinner label={t('loading')} /></div>
  return <div className="aha-page" style={{ maxWidth: 820 }}>
    <h2 className="aha-title">{t('settingsTitle')}</h2>

    <TeachingStyle />

    <section className="aha-card">
      <b>{t('textSize')}</b>
      <div className="aha-row" style={{ gap: 6 }}>{TEXT_SIZES.map(([value, label]) => <button key={value} type="button" className="aha-chip" data-active={(settings.textSize ?? 'standard') === value} onClick={() => save('text', { textSize: value })}>{t(label)}</button>)}</div>
      <p className="aha-hint">{t('textSizeHint')}</p>
      <ErrorLine error={errorIn('text')} reveal />
    </section>

    <section className="aha-card">
      <b>{t('modelsTitle')}</b>
      <p className="aha-hint">{t('modelsHint')}</p>
      {[['teach', 'teachModel'], ['quick', 'quickModel']].map(([prefix, label]) => <label key={prefix} className="aha-label">{t(label)}
        <select className="aha-select" value={routeValue(settings[`${prefix}Provider`], settings[`${prefix}Model`])} onChange={event => setRoute(prefix, event.currentTarget.value)}>
          {/* Grading left empty uses the teaching model, which may itself follow DSH's default. */}
          <option value="">{t(prefix === 'quick' ? 'followTeach' : 'followDefault')}</option>
          {modelOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>)}
      {models.loading ? <Spinner /> : null}
      <ErrorLine error={errorIn('models')} reveal />
    </section>

    <section className="aha-card">
      <b>{t('voiceTitle')}</b>
      <div className="aha-row" style={{ gap: 6 }}>
        {[['browser', 'engineBrowser'], ['cloud', 'engineCloud'], ['off', 'engineOff']].map(([value, label]) => <button key={value} type="button" className="aha-chip" data-active={settings.voiceEngine === value} onClick={() => save('engine', { voiceEngine: value })}>{t(label)}</button>)}
      </div>
      <label className="aha-label">{t('voiceRate')} · {settings.voiceRate ?? 1}×
        <input type="range" min="0.5" max="2" step="0.05" value={settings.voiceRate ?? 1} onChange={event => save('engine', { voiceRate: Number(event.currentTarget.value) })} />
      </label>
      <ErrorLine error={errorIn('engine')} reveal />
      {settings.voiceEngine === 'browser' ? <>
        <label className="aha-label">{t('browserVoice')}
          <select className="aha-select" value={settings.voiceId ?? ''} onChange={event => setVoiceId(event.currentTarget.value)}>
            <option value="">{t('autoVoice')}{pickVoice(lang) ? ` (${pickVoice(lang).name})` : ''}</option>
            {(matchingVoices.length ? matchingVoices : voices).map(voiceOption)}
            {/* Voices of other languages (a Vietnamese voice for Vietnamese courses) stay reachable; Auto already picks one by each course's language. */}
            {matchingVoices.length && otherVoices.length ? <optgroup label={t('otherLanguageVoices')}>{otherVoices.map(voiceOption)}</optgroup> : null}
          </select>
        </label>
        {browserSpeechAvailable() && !matchingVoices.length ? <p className="aha-hint">{t('noVoiceForLanguage')}</p> : null}
      </> : null}
      {settings.voiceEngine === 'cloud' ? <div className="aha-col">
        <label className="aha-label">{t('cloudProvider')}
          <select className="aha-select" value={provider} onChange={event => save('cloud', { ttsProvider: event.currentTarget.value })}>
            {PROVIDERS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select>
        </label>
        {fields.map(field => <label key={field.key} className="aha-label">{t(`field_${field.key}`)}
          {field.options
            ? <select className="aha-select" value={fieldValue(field)} onChange={event => {
              const value = event.currentTarget.value
              if (value !== (providerConfig[field.key] ?? '')) save('cloud', { tts: { [provider]: { [field.key]: value } } })
            }}>{field.options.map(option => <option key={option.value} value={option.value}>{t(option.label)}</option>)}</select>
            : <input className="aha-input" defaultValue={providerConfig[field.key] ?? ''} key={`${provider}:${field.key}:${providerConfig[field.key] ?? ''}`} onBlur={event => {
              const value = event.currentTarget.value.trim()
              if (value !== (providerConfig[field.key] ?? '')) save('cloud', { tts: { [provider]: { [field.key]: value } } })
            }} />}
        </label>)}
        <ErrorLine error={errorIn('cloud')} reveal />
        <label className="aha-label">{t('field_apiKey')} · <span className={settings.keys?.[provider] ? 'aha-ok' : 'aha-hint'}>{settings.keys?.[provider] ? t('keySaved') : t('keyMissing')}</span>
          <div className="aha-row">
            <input className="aha-input" style={{ flex: 1 }} type="password" autoComplete="off" spellCheck={false} value={keyDraft} onChange={event => setKeyDraft(event.currentTarget.value)} />
            <button type="button" className="aha-btn" disabled={!keyDraft.trim()} onClick={() => attempt('key', async () => {
              await api.call('settings/set-key', { provider, key: keyDraft.trim() })
              setKeyDraft('')
              await settingsSaved()
            })}>{t('saveKey')}</button>
            {settings.keys?.[provider] ? <button type="button" className="aha-btn" data-kind="ghost" onClick={() => attempt('key', async () => {
              await api.call('settings/clear-key', { provider })
              await settingsSaved()
            })}>{t('clearKey')}</button> : null}
          </div>
        </label>
        <ErrorLine error={errorIn('key')} reveal />
      </div> : null}
      <div><button type="button" className="aha-btn" disabled={testing || settings.voiceEngine === 'off'} onClick={test}>{testing ? <span className="aha-spinner" /> : '🔊'} {t('testVoice')}</button></div>
      <ErrorLine error={errorIn('test')} reveal />
    </section>

    <section className="aha-card">
      <b>{t('boardTheme')}</b>
      <div className="aha-row" style={{ gap: 6 }}>{[['auto', 'themeAuto'], ['light', 'themeLight'], ['dark', 'themeDark']].map(([value, label]) => <button key={value} type="button" className="aha-chip" data-active={(settings.boardTheme ?? 'auto') === value} onClick={() => save('board', { boardTheme: value })}>{t(label)}</button>)}</div>
      <b>{t('boardFont')}</b>
      <div className="aha-row" style={{ gap: 6 }}>{[['hand', 'fontHand'], ['standard', 'fontStandard']].map(([value, label]) => <button key={value} type="button" className="aha-chip" data-active={(settings.boardFont ?? 'hand') === value} onClick={() => save('board', { boardFont: value })} style={value === 'hand' ? { fontFamily: BOARD_FONT } : undefined}>{t(label)}</button>)}</div>
      <b>{t('boardView')}</b>
      <div className="aha-row" style={{ gap: 6 }}>{[['canvas', 'viewCanvas'], ['pages', 'viewPages']].map(([value, label]) => <button key={value} type="button" className="aha-chip" data-active={(settings.boardView ?? 'canvas') === value} onClick={() => save('board', { boardView: value })}>{t(label)}</button>)}</div>
      <p className="aha-hint">{t('boardViewHint')}</p>
      <ErrorLine error={errorIn('board')} reveal />
    </section>

    <VersionCard />
    <p className="aha-hint">{t('privacyNote')}</p>
  </div>
}

function VersionCard() {
  const { api, t, updatedTo, setUpdatedTo } = useApp()
  const [info, setInfo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [held, setHeld] = useState(null)
  const [updateFailed, setUpdateFailed] = useState(false)

  const load = force => {
    setLoading(true)
    setFailed(false)
    api.call('plugin/version', { force }).then(setInfo).catch(() => setFailed(true)).finally(() => setLoading(false))
  }
  useEffect(() => { load(false) }, [])

  async function update() {
    setUpdating(true)
    setUpdateFailed(false)
    try {
      const result = await api.call('plugin/update')
      if (result.pending) setHeld(result)
      else setUpdatedTo(result.version)
    } catch {
      setUpdateFailed(true)
    } finally {
      setUpdating(false)
    }
  }

  const kind = info?.install?.kind
  // What was just installed is not offered again, nor called up to date while
  // DSH runs the code from before it.
  const newer = info?.updateAvailable === true && info.latest !== updatedTo
  return <section className="aha-card">
    <div className="aha-spread"><b>{t('versionTitle')}</b><button type="button" className="aha-btn" data-size="sm" disabled={loading || updating} onClick={() => load(true)}>{loading ? t('versionChecking') : t('versionCheck')}</button></div>
    {failed ? <p className="aha-error">{t('versionFailed')}</p> : null}
    {info ? <>
      <div className="aha-spread"><span>{t('versionCurrent')}</span><span className="aha-hint">v{updatedTo ?? info.current}</span></div>
      <div className="aha-spread"><span>{t('versionLatest')}</span><span className="aha-hint">{info.latest ? `v${info.latest}` : '—'}</span></div>
      {info.latestUnknown ? <p className="aha-error">{t('versionFailed')}</p> : held ? null : newer ? <p className="aha-hint">{t('versionAvailable', { version: info.latest })}</p> : updatedTo ? null : <p className="aha-hint">{t('versionUpToDate')}</p>}
      {newer && !held && kind === 'npm' ? <div><button type="button" className="aha-btn" data-kind="primary" disabled={updating} onClick={update}>{updating ? t('versionUpdating') : t('versionUpdate')}</button></div> : null}
      {kind === 'link' ? <p className="aha-hint">{t('versionLinked')}</p> : null}
      {newer && kind === 'unknown' ? <p className="aha-hint">{t('versionManual', { version: info.latest })}</p> : null}
    </> : null}
    {updateFailed ? <p className="aha-error">{t('versionUpdateFailed')}</p> : null}
    {held ? <p className="aha-hint">{typeof held.availableAt === 'number' ? t('versionPendingUntil', { version: held.version, time: new Date(held.availableAt).toLocaleString() }) : t('versionPending', { version: held.version })}</p> : null}
    {updatedTo ? <UpdatedNotice className="aha-feedback" version={updatedTo} /> : null}
  </section>
}
