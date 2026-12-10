import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api'
import { customerDistinguisher, customerSearchPath, searchCustomers, type Customer } from './customers'

/** Long enough that typing a full name is one request, not six. */
const DEBOUNCE_MS = 250

type SearchState = {
  candidates: Customer[]
  searching: boolean
  /** The trimmed query `candidates` answers. */
  completedQuery: string | null
  error: string | null
}

const IDLE: SearchState = { candidates: [], searching: false, completedQuery: null, error: null }

function useCustomerSearch(query: string) {
  const [state, setState] = useState<SearchState>(IDLE)
  // Answers can arrive out of order; only the newest query may set state.
  const latest = useRef(0)

  useEffect(() => {
    const trimmed = query.trim()
    const generation = ++latest.current
    if (!customerSearchPath(trimmed)) {
      setState(IDLE)
      return
    }
    setState(current => ({ ...current, searching: true, error: null }))
    const timer = setTimeout(() => {
      searchCustomers(trimmed)
        .then(candidates => {
          if (latest.current === generation) setState({ candidates, searching: false, completedQuery: trimmed, error: null })
        })
        .catch(reason => {
          if (latest.current !== generation) return
          const error = reason instanceof ApiError && reason.status === 403
            ? '顧客台帳を見る権限がないため、候補は出せません。名前と連絡先をそのまま入れてください。'
            : '顧客台帳を検索できませんでした。名前と連絡先をそのまま入れても請求できます。'
          setState({ candidates: [], searching: false, completedQuery: trimmed, error })
        })
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query])

  return state
}

/**
 * A name box that offers matching customers from the ledger underneath.
 *
 * Picking none is a normal outcome: a fee is often owed by somebody known only
 * by the name and number taken over the phone. A lone match is never picked
 * automatically — two people share a name often enough.
 */
export function CustomerPicker({ name, customer, disabled, onNameChange, onSelect }: {
  name: string
  customer: Customer | null
  disabled?: boolean
  onNameChange: (name: string) => void
  /** `null` unlinks while keeping the typed name. */
  onSelect: (customer: Customer | null) => void
}) {
  const [open, setOpen] = useState(false)
  const search = useCustomerSearch(open && !customer ? name : '')
  const trimmed = name.trim()

  return (
    <div
      className="customer-picker"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false)
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          setOpen(false)
        }
      }}
    >
      <input
        required
        value={name}
        disabled={disabled}
        aria-autocomplete="list"
        aria-expanded={open && !customer && trimmed.length > 0}
        placeholder="名前・電話番号・メールで顧客台帳を検索"
        onChange={event => {
          onNameChange(event.target.value)
          setOpen(true)
          // The link was for the name that was there; an edited name is someone else.
          if (customer) onSelect(null)
        }}
        onFocus={() => { if (trimmed) setOpen(true) }}
      />
      {customer ? (
        <p className="customer-picker-linked">
          <span>顧客台帳の {customer.name}{customerDistinguisher(customer) ? `（${customerDistinguisher(customer)}）` : ''} を選んでいます</span>
          <button type="button" className="link" disabled={disabled} onClick={() => { onSelect(null); setOpen(true) }}>選び直す</button>
        </p>
      ) : null}
      {open && !customer && trimmed.length > 0 ? (
        <div className="customer-picker-candidates" role="listbox">
          {search.searching ? <p className="hint">検索しています…</p> : null}
          {search.error ? <p className="hint">{search.error}</p> : null}
          {search.candidates.map(candidate => {
            const detail = customerDistinguisher(candidate)
            return (
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="customer-picker-candidate"
                key={candidate.id}
                disabled={disabled}
                onClick={() => {
                  setOpen(false)
                  onSelect(candidate)
                }}
              >
                <span>{candidate.name}</span>
                {detail ? <small>{detail}</small> : null}
              </button>
            )
          })}
          {!search.searching && !search.error && search.completedQuery === trimmed && search.candidates.length === 0 ? (
            <p className="hint">顧客台帳に候補はありません。このまま入力して請求できます。</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
