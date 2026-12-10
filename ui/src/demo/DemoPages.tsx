import { useState } from 'react'
import { logoDataUrl } from '../fees/logo'
import { statusLabel, yen } from '../fees/models'
import { navigate } from '../navigate'
import { weeklyDigestPreview, type DemoMessage } from './field'
import { demoState, isDemo, payInDemo } from './mode'

function dateTime(iso: string) {
  return new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' })
}

/** The bar under the header while the demo runs. */
export function DemoBanner({ onReset, onExit }: { onReset: () => void; onExit: () => void }) {
  return (
    <div className="demo-banner">
      <span>
        <strong>デモです。</strong>
        SMS・メールは実際には送らず「送ったSMS・メール」に残ります。支払いページではカードを使わずに入金ずみにできます。
      </span>
      <span className="demo-banner-actions">
        <button className="link" onClick={() => navigate('demo/outbox')}>送ったSMS・メール</button>
        <button className="link" onClick={onReset}>最初の状態に戻す</button>
        <button className="link" onClick={onExit}>デモを終わる</button>
      </span>
    </div>
  )
}

/** The demo against the real demo tenant: what really goes out, and what does not. */
export function LiveDemoBanner({ onExit }: { onExit: () => void }) {
  return (
    <div className="demo-banner">
      <span>
        <strong>デモ用のテナントです。</strong>
        SMSは本当に届きます（1日20件まで、同じ番号へは1日1件まで）。メールは example.com 宛てだけ受け付け、実際には届きません。支払いは Stripe のテスト用カードで試せます。
      </span>
      <span className="demo-banner-actions">
        <button className="link" onClick={onExit}>デモを終わる</button>
      </span>
    </div>
  )
}

/** What would have gone out: every SMS and email, and this week's weekly email. */
export function DemoOutboxPage() {
  const state = demoState()
  const digest = weeklyDigestPreview(state)
  const [filter, setFilter] = useState<'all' | 'sms' | 'email'>('all')
  const messages = state.outbox.filter(message => filter === 'all' || message.channel === filter)
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">デモ</p>
          <h1>送ったSMS・メール</h1>
          <p className="muted">本番ではこの内容が TACHYON Field から送られます。デモでは送っていません。</p>
        </div>
        <div className="actions tight">
          <button className="secondary" onClick={() => navigate('')}>一覧へ</button>
        </div>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>今週の週次メール（見本）</h2>
          <span className="muted">
            {state.digest.enabled ? `送り先: ${state.digest.recipients.join(', ') || 'なし'}` : '週次メールは止めています'}
          </span>
        </div>
        <div className="message-preview">
          <p className="message-preview-subject">{digest.subject}</p>
          <pre>{digest.body}</pre>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>請求ごとの案内</h2>
          <label className="filter">
            表示
            <select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
              <option value="all">すべて</option>
              <option value="sms">SMS</option>
              <option value="email">メール</option>
            </select>
          </label>
        </div>
        {messages.length === 0 ? <p className="muted">まだありません。</p> : (
          <div className="stack">
            {messages.map(message => <OutboxMessage key={message.id} message={message} />)}
          </div>
        )}
      </section>
    </div>
  )
}

function OutboxMessage({ message }: { message: DemoMessage }) {
  return (
    <article className="message-preview">
      <div className="panel-head">
        <strong>
          {message.channel === 'sms' ? 'SMS' : 'メール'} → {message.to}
          {message.failed ? <span className="status status-sendfailed">送れませんでした</span> : null}
        </strong>
        <span className="muted">
          {dateTime(message.sentAt)} ·{' '}
          <a
            href={`/fees/${encodeURIComponent(message.feeId)}`}
            onClick={event => {
              event.preventDefault()
              navigate(`fees/${encodeURIComponent(message.feeId)}`)
            }}
          >
            {message.invoiceNumber}
          </a>
        </span>
      </div>
      {message.subject ? <p className="message-preview-subject">{message.subject}</p> : null}
      <pre>{message.body}</pre>
    </article>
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
      <main className="centered">
        <section className="card">
          <h1>お支払いページが見つかりません</h1>
          <p className="muted">デモを最初の状態に戻したか、別のブラウザで開いています。</p>
        </section>
      </main>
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
    <main className="centered pay-page">
      <section className="card stack">
        <div className="pay-head">
          <div>
            <p className="eyebrow">{state.profile.displayName}</p>
            <h1>キャンセル料のお支払い</h1>
          </div>
          {logo ? <img className="pay-logo" src={logoDataUrl(logo)} alt={state.profile.displayName} /> : null}
        </div>
        <p className="demo-note">デモの支払いページです。カードは使わず、ボタンで入金ずみになります。</p>
        <dl className="details">
          <dt>お名前</dt><dd>{fee.clientName} 様</dd>
          <dt>請求書番号</dt><dd>{fee.invoiceNumber}</dd>
          <dt>内容</dt><dd>{fee.lineItems[0]?.description}</dd>
          <dt>お支払い期限</dt><dd>{fee.dueDate}</dd>
          <dt>ご請求額</dt><dd><strong>{yen(fee.totalAmount, fee.currency)}</strong></dd>
        </dl>
        {fee.status === 'Paid' ? (
          <div className="alert success">
            <strong>お支払いが完了しました</strong>
            <p>{fee.paidAt ? dateTime(fee.paidAt) : null} にお支払いを受け付けました。</p>
          </div>
        ) : fee.status === 'Void' ? (
          <div className="alert warning"><strong>この請求は取り消されています</strong></div>
        ) : (
          <button className="wide pay-button" onClick={pay}>カードで支払う（デモ）</button>
        )}
        {error ? <p className="error">{error}</p> : null}
        {isDemo() ? (
          <button className="link" onClick={() => navigate(`fees/${encodeURIComponent(fee.id)}`)}>
            管理画面でこの請求を見る（{statusLabel(fee.status)}）
          </button>
        ) : null}
      </section>
    </main>
  )
}
