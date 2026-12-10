import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { ApiError } from '../api'
import { navigate } from '../navigate'
import {
  getStorefrontProfile,
  logoDataUrl,
  logoFileError,
  readLogoFile,
  saveLogo,
  type LogoFileError,
  type StorefrontLogo,
  type StorefrontProfile,
} from './logo'

const FILE_ERRORS: Record<LogoFileError, string> = {
  type: 'PNG・JPEG・WebP の画像を選んでください。',
  size: '画像が 512KB をこえています。小さくしてから選んでください。',
  empty: '画像が空です。別のファイルを選んでください。',
}

/** The facility logo Field shows at the top right of the fee payment page. */
export function LogoPage({ tenantName }: { tenantName: string }) {
  const [profile, setProfile] = useState<StorefrontProfile | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    getStorefrontProfile()
      .then(value => { if (!cancelled) setProfile(value) })
      .catch(err => { if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err)) })
    return () => { cancelled = true }
  }, [reload])

  return (
    <section className="stack narrow">
      <div className="page-head">
        <div>
          <h1>支払いページのロゴ</h1>
          <p className="muted">キャンセル料の支払いページの右上に出す、施設のロゴです。お客様がどこからの請求かをひと目でわかるようにします。</p>
        </div>
        <button className="secondary" onClick={() => navigate('')}>キャンセル料に戻る</button>
      </div>
      <div className="panel">
        {loadError ? (
          <div className="error">{loadError} <button className="link" onClick={() => setReload(n => n + 1)}>もう一度</button></div>
        ) : profile ? (
          <LogoEditor key={profile.updatedAt ?? 'none'} profile={profile} tenantName={tenantName} onSaved={setProfile} />
        ) : <p>読み込んでいます…</p>}
      </div>
    </section>
  )
}

function LogoEditor({ profile, tenantName, onSaved }: {
  profile: StorefrontProfile
  tenantName: string
  onSaved: (profile: StorefrontProfile) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<StorefrontLogo | null>(profile.logo ?? null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const changed = (draft?.dataBase64 ?? null) !== (profile.logo?.dataBase64 ?? null)

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const problem = logoFileError(file)
    setDone(null)
    if (problem) {
      setError(FILE_ERRORS[problem])
      return
    }
    setError(null)
    setDraft(await readLogoFile(file))
  }

  async function save() {
    setSaving(true)
    setError(null)
    try {
      const next = await saveLogo(profile, draft, tenantName)
      onSaved(next)
      setDone(draft ? 'ロゴを保存しました。' : 'ロゴを外しました。')
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 403
        ? 'このアカウントにはロゴを変える権限がありません。管理者に頼んでください。'
        : 'ロゴを保存できませんでした。しばらくしてからもう一度試してください。')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="stack">
      <div className="logo-preview" aria-live="polite">
        {draft ? <img src={logoDataUrl(draft)} alt="登録するロゴ" /> : <span className="muted">ロゴはまだ登録されていません。</span>}
      </div>
      <p className="hint">PNG・JPEG・WebP の画像で、512KB までです。保存すると、これから開かれる支払いページに出ます。</p>
      {error ? <p className="error">{error}</p> : null}
      {done ? <p className="notice">{done}</p> : null}
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => void pick(event)} />
      <div className="actions tight">
        <button className="secondary" disabled={saving} onClick={() => input.current?.click()}>
          {draft ? '別の画像にする' : '画像を選ぶ'}
        </button>
        {draft ? <button className="secondary" disabled={saving} onClick={() => { setDraft(null); setDone(null) }}>ロゴを外す</button> : null}
        <button disabled={saving || !changed} onClick={() => void save()}>{saving ? '保存しています…' : '保存する'}</button>
      </div>
    </div>
  )
}
