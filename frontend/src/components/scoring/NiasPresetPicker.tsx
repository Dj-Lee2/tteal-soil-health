import { useState } from 'react'
import { DisclosureChevron } from '../DisclosureChevron'
import { BUILTIN_FRAMEWORKS, PRESET_IDS, isFrameworkAvailable, presetChoiceValue, presetChoicesDiffer, presetSettings, updatePresetChoice } from '../../observed/preset-registry'
import type { ShiFields, ShiSettings } from '../../observed/shi-recompute'

/**
 * 평가체계 고르기(현행 방식 · 내장 후보). 내장 체계는 지표·점수·가중·통합을 한 번에 정하므로
 * 단계 화면이 아니라 프로젝트 개요에 둔다(2026-11-27 연구자 결정).
 */
export function NiasPresetPicker({ data, settings, landUse, onChange, onCurrent, id, panelClassName = 'content-panel' }: {
  data: ShiFields; settings: ShiSettings; landUse: string; onChange: (settings: ShiSettings) => void; onCurrent: () => void
  id?: string; panelClassName?: string
}) {
  const previous = settings.preset ? settings.previousSettings : settings
  const active = settings.preset ? BUILTIN_FRAMEWORKS[settings.preset] : null
  const choices = active?.choices
  // 세부 선택은 접어 둔다(개요가 길어지지 않게). 기본과 다른 선택이 있으면 펼친 채로 연다.
  const [open, setOpen] = useState(() => presetChoicesDiffer(settings))
  return <section id={id} className={`${panelClassName} nias-preset`} aria-label="평가체계 선택">
    <h2>평가체계</h2>
    <div className="seg" role="group" aria-label="평가체계">
      <button type="button" className={`seg__btn ${!settings.preset ? 'seg__btn--active' : ''}`} aria-pressed={!settings.preset} onClick={onCurrent}>{BUILTIN_FRAMEWORKS.current.name}</button>
      {PRESET_IDS.map((id) => {
        const framework = BUILTIN_FRAMEWORKS[id]
        const selected = settings.preset === id
        return isFrameworkAvailable(id, data, landUse)
          ? <button key={id} type="button" className={`seg__btn ${selected ? 'seg__btn--active' : ''}`} aria-pressed={selected} onClick={() => onChange(presetSettings(id, data, settings, previous))}>{framework.name}</button>
          : <button key={id} type="button" className="seg__btn" disabled title={framework.availability.description}>{framework.name} · {framework.availability.unavailableSuffix}</button>
      })}
    </div>
    {settings.preset && choices && <details className="nias-preset__details disc" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><span className="disc__label">{choices.groupLabel}</span><span className="disc__value">{presetChoicesDiffer(settings) ? '기본과 다른 선택' : '기본값'}</span><DisclosureChevron /></summary>
      <div className="nias-preset__choices" role="group" aria-label={choices.groupLabel}>
        {presetChoicesDiffer(settings) && <p className="shi-config__hint" role="status">{choices.differsHint}</p>}
        {choices.note && <p className="shi-config__hint">{choices.note}</p>}
        {Object.entries(choices.groups).map(([key, group]) => <fieldset key={key} className="nias-preset__group"><legend>{group.title}</legend>
          {group.options.map(([value, label, description]) => <label key={value} className="nias-preset__option">
            <input type="radio" name={`${choices.radioPrefix}-${key}`} checked={presetChoiceValue(settings.preset!, settings, key) === value}
              onChange={() => onChange(updatePresetChoice(settings.preset!, data, settings, key, value))} />
            <span><strong>{label}</strong><small>{description}</small></span>
          </label>)}
        </fieldset>)}
      </div>
    </details>}
  </section>
}
