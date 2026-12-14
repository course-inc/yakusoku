import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox'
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
export function CustomerPicker({ id, name, customer, disabled, onNameChange, onSelect }: {
  id?: string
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
  const showing = open && !customer && trimmed.length > 0

  return (
    <div className="grid gap-1.5">
      <Combobox<Customer>
        items={search.candidates}
        // The ledger search filters; the list shows what it answered.
        filter={null}
        value={customer}
        inputValue={name}
        disabled={disabled}
        open={showing}
        itemToStringLabel={item => item.name}
        isItemEqualToValue={(item, value) => item.id === value.id}
        onOpenChange={next => setOpen(next)}
        onInputValueChange={(text, details) => {
          // Only typing changes the name. Base UI also resets the text to the
          // selection on blur (a synthetic event): the typed name must survive that.
          if (details.event?.type !== 'input') return
          onNameChange(text)
          setOpen(true)
          // The link was for the name that was there; an edited name is someone else.
          if (customer) onSelect(null)
        }}
        onValueChange={picked => {
          setOpen(false)
          // A lone match is never picked for the user: only a press or Enter lands here.
          if (picked) onSelect(picked)
        }}
      >
        <ComboboxInput
          id={id}
          required
          disabled={disabled}
          showTrigger={false}
          className="w-full"
          placeholder="名前・電話番号・メールで顧客台帳を検索"
          onFocus={() => { if (trimmed) setOpen(true) }}
        />
        <ComboboxContent>
          {search.searching ? <p className="px-3 py-2 text-xs text-muted-foreground">検索しています…</p> : null}
          {search.error ? <p className="px-3 py-2 text-xs text-muted-foreground">{search.error}</p> : null}
          <ComboboxList>
            {(candidate: Customer) => {
              const detail = customerDistinguisher(candidate)
              return (
                <ComboboxItem key={candidate.id} value={candidate} className="grid gap-0.5 py-1.5">
                  <span>{candidate.name}</span>
                  {detail ? <small className="text-muted-foreground">{detail}</small> : null}
                </ComboboxItem>
              )
            }}
          </ComboboxList>
          {!search.searching && !search.error && search.completedQuery === trimmed && search.candidates.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">顧客台帳に候補はありません。このまま入力して請求できます。</p>
          ) : null}
        </ComboboxContent>
      </Combobox>
      {customer ? (
        <p className="flex flex-wrap items-center gap-1.5 text-sm text-primary">
          <span>顧客台帳の {customer.name}{customerDistinguisher(customer) ? `（${customerDistinguisher(customer)}）` : ''} を選んでいます</span>
          <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={disabled} onClick={() => { onSelect(null); setOpen(true) }}>選び直す</Button>
        </p>
      ) : null}
    </div>
  )
}
