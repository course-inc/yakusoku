import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/** Title, explanation and the page's own buttons. */
export function PageHeader({ eyebrow, title, description, actions, className }: {
  eyebrow?: ReactNode
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        {eyebrow ? <p className="text-sm text-muted-foreground">{eyebrow}</p> : null}
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  )
}

/** A white block of the page; the old `.panel`. */
export function Panel({ className, children, ...props }: React.ComponentProps<'div'>) {
  return (
    <Card className={cn('gap-0 py-0 shadow-none', className)} {...props}>
      <CardContent className="grid gap-4 p-5">{children}</CardContent>
    </Card>
  )
}

export function PanelTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h2 className={cn('text-base font-semibold', className)}>{children}</h2>
}

type Tone = 'warning' | 'danger' | 'success'

const TONE_TEXT: Record<Tone, string> = {
  warning: 'text-warning',
  danger: 'text-destructive',
  success: 'text-primary',
}

export function Metric({ label, value, tone }: { label: string; value: ReactNode; tone?: Tone }) {
  return (
    <Card className="gap-1 px-4 py-3 shadow-none">
      <span className="text-sm text-muted-foreground">{label}</span>
      <strong className={cn('text-xl font-semibold tabular-nums', tone && TONE_TEXT[tone])}>{value}</strong>
    </Card>
  )
}

export function Metrics({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2.5">{children}</div>
}

/** A label above its control, with an optional hint under it. */
export function Field({ label, htmlFor, hint, children, className }: {
  label: ReactNode
  htmlFor?: string
  hint?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('grid content-start gap-2', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

export function Hint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-xs text-muted-foreground', className)}>{children}</p>
}

/** Term and value pairs, two columns. */
export function Details({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[8em_1fr] gap-x-4 gap-y-2.5 text-sm', className)}>
      {items.map(([term, value], index) => (
        <div key={index} className="contents">
          <dt className="text-muted-foreground">{term}</dt>
          <dd className="break-words [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Wording as it will be sent. */
export function MessageBox({ label, subject, text, children, className, ...props }: Omit<React.ComponentProps<'div'>, 'children'> & {
  label?: ReactNode
  subject?: ReactNode
  text: string
  children?: ReactNode
}) {
  return (
    <div className={cn('grid gap-1.5 rounded-lg border bg-background p-3', className)} {...props}>
      {label ? <div className="text-sm font-semibold">{label}</div> : null}
      {subject ? <p className="text-sm font-semibold">{subject}</p> : null}
      <pre className="font-sans text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
      {children}
    </div>
  )
}

/** An inline error with a retry, for a load that failed. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex flex-wrap items-center gap-2">
        <span>{message}</span>
        <Button variant="link" size="sm" className="h-auto p-0" onClick={onRetry}>もう一度</Button>
      </AlertDescription>
    </Alert>
  )
}

export function ErrorText({ children }: { children: ReactNode }) {
  return <p className="text-sm text-destructive">{children}</p>
}

export function SuccessText({ children }: { children: ReactNode }) {
  return (
    <Alert variant="success">
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  )
}

export function Problems({ problems }: { problems: string[] }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>
        <ul className="list-disc space-y-1 pl-5">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
      </AlertDescription>
    </Alert>
  )
}

const STATUS_CLASS: Record<string, string> = {
  paid: 'border-primary bg-success-muted text-primary',
  sendfailed: 'border-destructive text-destructive',
  overdue: 'border-destructive text-destructive',
  void: 'text-muted-foreground line-through',
}

/** A fee's state as a pill. `label` is the Japanese wording. */
export function StatusPill({ status, label }: { status: string; label: string }) {
  return <Badge variant="outline" className={STATUS_CLASS[status.toLowerCase()]}>{label}</Badge>
}

/** One card in the middle of the screen: login, errors, the payer's page. */
export function Centered({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <main className="grid min-h-screen place-items-center p-4">
      <Card className={cn('w-full max-w-[420px]', className)}>
        <CardContent className="grid gap-4">{children}</CardContent>
      </Card>
    </main>
  )
}

/** A destructive button that asks first, in place of `window.confirm`. */
export function ConfirmButton({ label, busyLabel, busy, disabled, title, description, confirmLabel, onConfirm }: {
  label: string
  busyLabel?: string
  busy?: boolean
  disabled?: boolean
  title: string
  description: string
  confirmLabel: string
  onConfirm: () => void
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" className="border-destructive text-destructive hover:bg-destructive-muted hover:text-destructive" disabled={disabled}>
          {busy && busyLabel ? busyLabel : label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>やめる</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
