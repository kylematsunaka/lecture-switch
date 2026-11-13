import { useId, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

export interface Choice<T extends string> {
  value: T
  label: string
  icon?: IconName
}

/** 2–4 named options, one chosen. Native radios, so arrow keys work for free. */
export function Segmented<T extends string>({
  legend,
  options,
  value,
  onChange,
  hideLegend = false,
}: {
  legend: string
  options: readonly Choice<T>[]
  value: T
  onChange: (value: T) => void
  /** Keep the legend for screen readers only, where the options explain themselves. */
  hideLegend?: boolean
}) {
  const name = useId()
  return (
    <fieldset className="ls-segmented">
      <legend className={hideLegend ? 'ls-visually-hidden' : 'ls-label'}>{legend}</legend>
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
            <span>
              {option.icon !== undefined && <Icon name={option.icon} />}
              {option.label}
            </span>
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

/**
 * A deck's on/off switch. "mixed" (some lessons on) shows the thumb in the
 * middle; pressing it turns everything on. `detail` says what the state means
 * in numbers ("8 of 12 on") and is read after the name.
 */
export function DeckSwitch({
  name,
  state,
  detail,
  busy,
  onChange,
}: {
  name: string
  state: 'on' | 'off' | 'mixed'
  detail: string
  busy: boolean
  onChange: (on: boolean) => void
}) {
  const detailId = useId()
  return (
    <span className="ls-deck-switch" data-state={state}>
      <button
        type="button"
        role="switch"
        aria-checked={state === 'on'}
        aria-label={name}
        aria-describedby={detailId}
        disabled={busy}
        className="ls-switch-button"
        onClick={() => onChange(state !== 'on')}
      >
        <span className="ls-switch-track" aria-hidden="true">
          <span className="ls-switch-thumb" />
        </span>
      </button>
      <span id={detailId} className="ls-switch-detail">
        {detail}
      </span>
    </span>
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
