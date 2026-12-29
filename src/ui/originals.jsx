// Giving a PDF its file back: materials read before 1.27.0 kept only their
// text, so the learner picks the same file again. The host checks that it
// is the same book (host/originals.js); no model reads anything.

import { useRef, useState } from 'react'

import { ApiError, fileToBase64 } from './api.js'
import { useApp } from './hooks.js'

// The file over the plugin's upload route, or as base64 over RPC on hosts
// without it; resolves to the material once the host has checked it.
async function giveBack(api, id, file) {
  let response = null
  try {
    response = await fetch(new URL(`api/aha-tutor/upload?${new URLSearchParams({ for: 'original', material: id })}`, document.baseURI), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/pdf' },
      body: file,
    })
  } catch (error) {
    if (error?.message !== 'Failed to fetch') throw error
  }
  if (response && response.status !== 404) {
    const body = await response.json()
    if (!body?.ok) throw new ApiError(body?.error?.code ?? 'failed', body?.error?.message ?? 'Upload failed')
    return (await api.follow(body.value)).material
  }
  return (await api.follow(await api.call('material/attach-original', { id, base64: await fileToBase64(file) }))).material
}

// A button that asks for the file. onDone(material): it is there now;
// onError(error): the file was not taken (null when a new one is tried).
export function AttachOriginal({ id, onDone, onError, size = 'sm', kind }) {
  const { api, t, toast } = useApp()
  const input = useRef(null)
  const [busy, setBusy] = useState(false)
  async function take(event) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    setBusy(true)
    onError?.(null)
    try {
      const material = await giveBack(api, id, file)
      toast(t('originalAdded'))
      onDone?.(material)
    } catch (failure) {
      onError?.(failure)
    } finally {
      setBusy(false)
    }
  }
  return <>
    <button type="button" className="aha-btn" data-size={size} data-kind={kind} disabled={busy} title={t('originalAttachHint')} onClick={() => input.current?.click()}>{busy ? <span className="aha-spinner" /> : null}{t(busy ? 'originalChecking' : 'originalAttach')}</button>
    <input ref={input} type="file" accept="application/pdf,.pdf" hidden aria-hidden="true" tabIndex={-1} onChange={take} />
  </>
}

// "16 MB", "0.4 MB": how much room a file takes, counted as the Finder does.
export function fileSize(bytes) {
  const size = (Number(bytes) || 0) / 1_000_000
  return `${size >= 10 ? Math.round(size) : Math.max(0.1, Math.round(size * 10) / 10)} MB`
}
