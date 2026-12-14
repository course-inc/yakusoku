import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ConfirmButton, ErrorText, Field, LoadError, MessageBox, PageHeader, Panel, PanelTitle, Problems, SuccessText } from '@/components/page'
import { cn } from '@/lib/utils'
import { ApiError } from '../api'
import { navigate } from '../navigate'
import {
  CHANNEL_NAMES,
  deleteTemplate,
  isBuiltin,
  listSavedTemplates,
  mergeTemplates,
  PLACEHOLDERS,
  renderSubject,
  renderTemplate,
  saveTemplate,
  smsCharacterCount,
  smsPartCount,
  templateProblems,
  type NotificationChannel,
  type NotificationTemplate,
  type TemplateDraft,
} from './templates'

function message(error: unknown) {
  if (error instanceof ApiError && error.status === 403) {
    return 'このアカウントには雛形を保存する権限がありません。Field で請求書を作れる権限（accounting:CreateInvoice）が必要です。'
  }
  if (error instanceof ApiError && error.status === 409) return '同じ名前の雛形がもうあります。別の名前にしてください。'
  return error instanceof Error ? error.message : String(error)
}

const SAMPLE = {
  company: 'サンプルゴルフ場',
  amount: '5,000',
  dueDate: '2026-12-31',
  customerName: '山田 太郎',
  reservation: '12/20 8:00 スタート 4名',
}
const STAND_INS = { invoiceNumber: 'INV-000123', contact: 'サンプルゴルフ場（0120-000-000）' }

type Editing = { id: string | null; draft: TemplateDraft }

function emptyDraft(channel: NotificationChannel): TemplateDraft {
  return { channel, name: '', subject: channel === 'email' ? '【{company}】キャンセル料のご案内' : '', body: '', isDefault: false }
}

/** Add, change and remove the SMS and email wording the fee screens offer. Field keeps them. */
export function TemplatesPage() {
  const [channel, setChannel] = useState<NotificationChannel>('sms')
  const [saved, setSaved] = useState<NotificationTemplate[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoadError(null)
    Promise.all([listSavedTemplates('sms'), listSavedTemplates('email')])
      .then(([sms, email]) => { if (!cancelled) setSaved([...sms, ...email]) })
      .catch(reason => { if (!cancelled) setLoadError(message(reason)) })
    return () => { cancelled = true }
  }, [reload])

  const templates = useMemo(
    () => mergeTemplates(channel, (saved ?? []).filter(item => item.channel === channel)),
    [channel, saved],
  )

  function edit(template: NotificationTemplate) {
    setNotice(null)
    setEditing({
      // A built-in one is saved as a new template of the same name, which takes its place.
      id: isBuiltin(template) ? null : template.id,
      draft: { channel: template.channel, name: template.name, subject: template.subject, body: template.body, isDefault: template.isDefault === true },
    })
  }

  function switchChannel(next: NotificationChannel) {
    setChannel(next)
    setEditing(null)
    setNotice(null)
  }

  return (
    <section className="grid gap-4">
      <PageHeader
        title="文面の雛形"
        description="請求を送るときの SMS とメールの文面を、雛形として追加・変更できます。雛形は Field に保存され、請求を作る画面で選べます。"
        actions={<Button variant="outline" onClick={() => navigate('')}>キャンセル料に戻る</Button>}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={channel} onValueChange={value => switchChannel(value as NotificationChannel)}>
          <TabsList>
            {(['sms', 'email'] as const).map(value => (
              <TabsTrigger key={value} value={value} className="px-4">{CHANNEL_NAMES[value]}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Button onClick={() => { setNotice(null); setEditing({ id: null, draft: emptyDraft(channel) }) }}>雛形を追加</Button>
      </div>
      {notice ? <SuccessText>{notice}</SuccessText> : null}
      {loadError ? (
        <LoadError message={loadError} onRetry={() => setReload(n => n + 1)} />
      ) : saved === null ? <p>読み込んでいます…</p> : (
        <div className="grid items-start gap-4 md:grid-cols-[minmax(200px,260px)_1fr]">
          <ul className="grid gap-1.5">
            {templates.map(template => {
              const active = editing !== null && editing.draft.name === template.name && editing.draft.channel === template.channel
              return (
                <li key={template.id}>
                  <button
                    type="button"
                    aria-current={active || undefined}
                    className={cn(
                      'grid w-full gap-0.5 rounded-lg border bg-card px-3 py-2.5 text-left text-sm transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                      active && 'border-primary bg-accent',
                    )}
                    onClick={() => edit(template)}
                  >
                    <strong className="font-semibold">{template.name}</strong>
                    <span className="text-xs text-muted-foreground">
                      {isBuiltin(template) ? '標準' : '保存ずみ'}
                      {template.isDefault ? '・最初に選ばれる' : ''}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {editing ? (
            <TemplateEditor
              key={`${editing.id ?? 'new'}:${editing.draft.channel}:${editing.draft.name}`}
              editing={editing}
              onCancel={() => setEditing(null)}
              onSaved={(template, replacedId) => {
                setSaved(previous => [
                  ...(previous ?? [])
                    .filter(item => item.id !== template.id && item.id !== replacedId)
                    // Only one default per channel, as Field keeps it.
                    .map(item => template.isDefault && item.channel === template.channel ? { ...item, isDefault: false } : item),
                  template,
                ])
                setEditing({ id: template.id, draft: { ...editing.draft, name: template.name, subject: template.subject, body: template.body, isDefault: template.isDefault === true } })
                setNotice(`「${template.name}」を保存しました。請求を作る画面で選べます。`)
              }}
              onDeleted={template => {
                setSaved(previous => (previous ?? []).filter(item => item.id !== template.id))
                setEditing(null)
                setNotice(`「${template.name}」を削除しました。`)
              }}
            />
          ) : (
            <Panel><p className="text-sm text-muted-foreground">左の雛形を選ぶと、文面を直せます。新しく作るときは「雛形を追加」を押してください。</p></Panel>
          )}
        </div>
      )}
    </section>
  )
}

function TemplateEditor({ editing, onCancel, onSaved, onDeleted }: {
  editing: Editing
  onCancel: () => void
  onSaved: (template: NotificationTemplate, replacedId: string | null) => void
  onDeleted: (template: NotificationTemplate) => void
}) {
  const [draft, setDraft] = useState(editing.draft)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const sms = draft.channel === 'sms'
  const problems = templateProblems(draft)
  const preview = renderTemplate(draft, SAMPLE, STAND_INS)

  function update(patch: Partial<TemplateDraft>) {
    setDraft(current => ({ ...current, ...patch }))
  }

  function insert(key: string) {
    const text = `{${key}}`
    const element = bodyRef.current
    const start = element?.selectionStart ?? draft.body.length
    const end = element?.selectionEnd ?? draft.body.length
    update({ body: draft.body.slice(0, start) + text + draft.body.slice(end) })
    requestAnimationFrame(() => {
      element?.focus()
      element?.setSelectionRange(start + text.length, start + text.length)
    })
  }

  async function save() {
    setTouched(true)
    if (problems.length > 0) return
    setBusy(true)
    setError(null)
    try {
      onSaved(await saveTemplate(editing.id, draft), editing.id)
    } catch (reason) {
      setError(message(reason))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!editing.id) return
    setBusy(true)
    setError(null)
    try {
      await deleteTemplate({ id: editing.id, channel: draft.channel })
      onDeleted({ id: editing.id, channel: draft.channel, name: editing.draft.name, subject: '', body: '' })
    } catch (reason) {
      setError(message(reason))
      setBusy(false)
    }
  }

  return (
    <Panel>
      <PanelTitle>{editing.id ? '雛形を直す' : '雛形を追加する'}（{CHANNEL_NAMES[draft.channel]}）</PanelTitle>
      <Field label="雛形の名前" htmlFor="template-name" hint="標準の雛形と同じ名前で保存すると、その標準の雛形の代わりに使われます。">
        <Input id="template-name" value={draft.name} onChange={e => update({ name: e.target.value })} placeholder="例: 雨天中止のご案内" />
      </Field>
      {sms ? null : (
        <Field label="件名" htmlFor="template-subject">
          <Input id="template-subject" value={draft.subject} onChange={e => update({ subject: e.target.value })} />
        </Field>
      )}
      <Field label="本文" htmlFor="template-body">
        <Textarea id="template-body" ref={bodyRef} rows={sms ? 5 : 14} value={draft.body} onChange={e => update({ body: e.target.value })} />
      </Field>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm text-muted-foreground">差し込み:</span>
        {PLACEHOLDERS.filter(item => !(sms && item.emailOnly)).map(item => (
          <Button key={item.key} type="button" variant="outline" size="xs" className="rounded-full" onClick={() => insert(item.key)}>{item.label}</Button>
        ))}
      </div>
      {sms ? (
        <p className="text-sm text-muted-foreground">
          見本の長さ {smsCharacterCount(preview)} 文字・{smsPartCount(preview)} 通分。支払いリンクを入れないと、最後に自動で付きます。
        </p>
      ) : <p className="text-sm text-muted-foreground">支払いリンクを入れないと、最後に自動で付きます。</p>}
      <div className="flex items-start gap-3">
        <Checkbox id="template-default" checked={draft.isDefault} onCheckedChange={value => update({ isDefault: value === true })} />
        <Label htmlFor="template-default" className="font-normal">請求を作る画面で、最初からこの雛形を選んでおく</Label>
      </div>
      <MessageBox
        aria-label="送られる文面の見本"
        label={<span className="font-normal text-muted-foreground">送られる文面の見本</span>}
        subject={sms ? undefined : renderSubject(draft.subject, SAMPLE)}
        text={preview}
      />
      {touched && problems.length > 0 ? <Problems problems={problems} /> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void save()}>{busy ? '保存しています…' : '保存する'}</Button>
        <Button variant="outline" disabled={busy} onClick={onCancel}>閉じる</Button>
        {editing.id ? (
          <ConfirmButton
            label="削除する"
            disabled={busy}
            title="雛形を削除します"
            description={`「${draft.name}」を削除します。元に戻せません。よろしいですか？`}
            confirmLabel="削除する"
            onConfirm={() => void remove()}
          />
        ) : null}
      </div>
    </Panel>
  )
}
