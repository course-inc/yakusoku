import { useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Centered, Details, ErrorText, MessageBox, PageHeader, Panel, PanelTitle, StatusPill } from '@/components/page'
import { logoDataUrl } from '../fees/logo'
import { statusLabel, yen } from '../fees/models'
import { navigate, routePath } from '../navigate'
import { weeklyDigestPreview, type DemoMessage } from './field'
import { demoState, isDemo, payInDemo } from './mode'

function dateTime(iso: string) {
  return new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' })
}

function Banner({ children, actions }: { children: React.ReactNode; actions: React.ReactNode }) {
  return (
    <div className="screen-only flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-warning/60 bg-warning-muted px-4 py-2 text-sm">
      <span>{children}</span>
      <span className="inline-flex flex-wrap gap-1">{actions}</span>
    </div>
  )
}

function BannerButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <Button variant="link" size="sm" className="h-auto px-1.5 py-1" onClick={onClick}>{children}</Button>
}

/** The bar under the header while the demo runs. */
export function DemoBanner({ onReset, onExit }: { onReset: () => void; onExit: () => void }) {
  return (
    <Banner
      actions={(
        <>
          <BannerButton onClick={() => navigate('demo/outbox')}>送ったSMS・メール</BannerButton>
          <BannerButton onClick={onReset}>最初の状態に戻す</BannerButton>
          <BannerButton onClick={onExit}>デモを終わる</BannerButton>
        </>
      )}
    >
      <strong>デモです。</strong>
      SMS・メールは実際には送らず「送ったSMS・メール」に残ります。支払いページではカードを使わずに入金済にできます。
    </Banner>
  )
}

/** The demo against the real demo tenant: what really goes out, and what does not. */
export function LiveDemoBanner({ onExit }: { onExit: () => void }) {
  return (
    <Banner actions={<BannerButton onClick={onExit}>デモを終わる</BannerButton>}>
      <strong>デモ用のテナントです。</strong>
      SMSは本当に届きます（1日20件まで、同じ番号へは1日1件まで）。メールは example.com 宛てだけ受け付け、実際には届きません。支払いは Stripe のテスト用カードで試せます。
    </Banner>
  )
}

/** What would have gone out: every SMS and email, and this week's weekly email. */
export function DemoOutboxPage() {
  const state = demoState()
  const digest = weeklyDigestPreview(state)
  const [filter, setFilter] = useState<'all' | 'sms' | 'email'>('all')
  const messages = state.outbox.filter(message => filter === 'all' || message.channel === filter)
  return (
    <div className="grid gap-4">
      <PageHeader
        eyebrow="デモ"
        title="送ったSMS・メール"
        description="本番ではこの内容が TACHYON Field から送られます。デモでは送っていません。"
        actions={<Button variant="outline" onClick={() => navigate('')}>一覧へ</Button>}
      />

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <PanelTitle>今週の週次メール（見本）</PanelTitle>
          <span className="text-sm text-muted-foreground">
            {state.digest.enabled ? `送り先: ${state.digest.recipients.join(', ') || 'なし'}` : '週次メールは止めています'}
          </span>
        </div>
        <MessageBox subject={digest.subject} text={digest.body} />
      </Panel>

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <PanelTitle>請求ごとの案内</PanelTitle>
          <div className="flex items-center gap-2 text-sm">
            <span id="outbox-filter">表示</span>
            <Select
              items={[{ label: 'すべて', value: 'all' }, { label: 'SMS', value: 'sms' }, { label: 'メール', value: 'email' }]}
              value={filter}
              onValueChange={value => setFilter(value as typeof filter)}
            >
              <SelectTrigger size="sm" aria-labelledby="outbox-filter" className="min-w-28"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">すべて</SelectItem>
                <SelectItem value="sms">SMS</SelectItem>
                <SelectItem value="email">メール</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        {messages.length === 0 ? <p className="text-sm text-muted-foreground">まだありません。</p> : (
          <div className="grid gap-3">
            {messages.map(message => <OutboxMessage key={message.id} message={message} />)}
          </div>
        )}
      </Panel>
    </div>
  )
}

function OutboxMessage({ message }: { message: DemoMessage }) {
  return (
    <MessageBox
      text={message.body}
      subject={message.subject || undefined}
      label={(
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <strong className="flex flex-wrap items-center gap-2">
            {message.channel === 'sms' ? 'SMS' : 'メール'} → {message.to}
            {message.failed ? <StatusPill status="SendFailed" label="送れませんでした" /> : null}
          </strong>
          <span className="font-normal text-muted-foreground">
            {dateTime(message.sentAt)} ·{' '}
            {message.feeId ? <a
              className="text-primary underline-offset-4 hover:underline"
              href={routePath(`fees/${encodeURIComponent(message.feeId)}`)}
              onClick={event => {
                event.preventDefault()
                navigate(`fees/${encodeURIComponent(message.feeId)}`)
              }}
            >
              {message.invoiceNumber}
            </a> : message.invoiceNumber}
          </span>
        </div>
      )}
    />
  )
}

/**
 * The payment page the demo's SMS and email link to. It looks like the page a
 * payer opens; the button marks the fee paid without a card or Stripe.
 */
export function DemoPaymentPage({ id }: { id: string }) {
  const [, rerender] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const state = demoState()
  const fee = state.fees.find(item => item.id === id)
  const logo = state.profile.logo

  if (!fee) {
    return (
      <Centered>
        <h1 className="text-xl font-bold">お支払いページが見つかりません</h1>
        <p className="text-sm text-muted-foreground">デモを最初の状態に戻したか、別のブラウザで開いています。</p>
      </Centered>
    )
  }

  function pay() {
    try {
      payInDemo(id)
      setError(null)
      rerender(count => count + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <Centered className="max-w-[480px]">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm text-muted-foreground">{state.profile.displayName}</p>
          <h1 className="text-xl font-bold">キャンセル料のお支払い</h1>
        </div>
        {logo ? <img className="max-h-14 max-w-40 object-contain" src={logoDataUrl(logo)} alt={state.profile.displayName} /> : null}
      </div>
      <Alert variant="warning">
        <AlertDescription>デモの支払いページです。カードは使わず、ボタンで入金済になります。</AlertDescription>
      </Alert>
      <Details
        className="py-2"
        items={[
          ['お名前', `${fee.clientName} 様`],
          ['請求書番号', fee.invoiceNumber],
          ['内容', fee.lineItems[0]?.description],
          ['お支払い期限', fee.dueDate],
          ['ご請求額', <strong>{yen(fee.totalAmount, fee.currency)}</strong>],
        ]}
      />
      {fee.status === 'Paid' ? (
        <Alert variant="success">
          <AlertTitle>お支払いが完了しました</AlertTitle>
          <AlertDescription>{fee.paidAt ? dateTime(fee.paidAt) : null} にお支払いを受け付けました。</AlertDescription>
        </Alert>
      ) : fee.status === 'Void' ? (
        <Alert variant="warning"><AlertTitle>この請求は取り消されています</AlertTitle></Alert>
      ) : (
        <Button size="lg" className="w-full" onClick={pay}>カードで支払う（デモ）</Button>
      )}
      {error ? <ErrorText>{error}</ErrorText> : null}
      {isDemo() ? (
        <Button variant="link" onClick={() => navigate(`fees/${encodeURIComponent(fee.id)}`)}>
          管理画面でこの請求を見る（{statusLabel(fee.status)}）
        </Button>
      ) : null}
    </Centered>
  )
}
