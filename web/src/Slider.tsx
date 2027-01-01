import type { CSSProperties } from 'react'

interface Props {
  label: string
  value: number
  shown: string
  min: number
  max: number
  step: number
  onChange: (value: number) => void
}

export function Slider({ label, shown, onChange, ...range }: Props) {
  const filled = ((range.value - range.min) / (range.max - range.min)) * 100
  return (
    <label className="slider">
      <span>
        {label} <strong>{shown}</strong>
      </span>
      <input
        type="range"
        {...range}
        aria-valuetext={shown}
        style={{ '--filled': `${filled}%` } as CSSProperties}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    </label>
  )
}
