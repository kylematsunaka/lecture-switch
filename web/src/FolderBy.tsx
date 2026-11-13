import { choiceLabels, choiceReason, optionText } from './filing'
import type { GroupingsData } from './types'

/**
 * How one deck is filed into folders: every way that deck offers, the one in
 * use chosen, and why it fits in a line underneath. The option marked "best
 * fit" is the one picked when the student hasn't chosen.
 */
export function FolderBy({
  id,
  label,
  data,
  value,
  onChange,
}: {
  id: string
  label: string
  data: GroupingsData
  /** The id of the grouping in use. */
  value: string
  onChange: (grouping: string) => void
}) {
  const labels = choiceLabels(data.choices)
  const current = data.choices.find((choice) => choice.id === value)
  return (
    <div className="ls-field ls-folder-by">
      <label className="ls-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="ls-input"
        value={value}
        aria-describedby={current === undefined ? undefined : `${id}-why`}
        onChange={(event) => onChange(event.target.value)}
      >
        {data.choices.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {optionText(choice, labels.get(choice.id) ?? '', choice.id === data.auto)}
          </option>
        ))}
      </select>
      {current !== undefined && (
        <span id={`${id}-why`} className="ls-hint">
          {choiceReason(current)}
        </span>
      )}
    </div>
  )
}
