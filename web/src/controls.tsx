import { useId, type ReactNode } from 'react'
import { Icon } from './Icon'

export interface Choice<T extends string> {
  value: T
  label: string
}

/** 2–4 named options, one chosen. Native radios, so arrow keys work for free. */
export function Segmented<T extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string
  options: readonly Choice<T>[]
  value: T
  onChange: (value: T) => void
}) {
  const name = useId()
  return (
    <fieldset className="ls-segmented">
      <legend className="ls-label">{legend}</legend>
      <div className="ls-segmented-options">
        {options.map((option) => (
          <label key={option.value} className="ls-segment">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** A boolean setting. */
export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="ls-switch"
      onClick={() => onChange(!checked)}
    >
      <span className="ls-switch-track" aria-hidden="true">
        <span className="ls-switch-thumb" />
      </span>
      <span>{label}</span>
    </button>
  )
}

export function Message({ tone, children }: { tone: 'error' | 'success'; children: ReactNode }) {
  return (
    <div className={`ls-message ls-message-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon name={tone === 'error' ? 'error' : 'check'} />
      <div>{children}</div>
    </div>
  )
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Message tone="error">
      <p>{message}</p>
      <button type="button" className="ls-btn ls-btn-ghost" onClick={onRetry}>
        Try again
      </button>
    </Message>
  )
}

/** Grey blocks shaped like the rows they stand in for. */
export function SkeletonRows({ rows, label }: { rows: number; label: string }) {
  return (
    <div className="ls-skeleton" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="ls-skeleton-row" />
      ))}
    </div>
  )
}
