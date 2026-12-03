/** The Settings section: language, presence windows and the volume control. */

import type { SectionContext } from '../controls.js'
import { SLIDERS, formatAmount, uiFromStored } from '../../core/panel-model.js'
import { asChecked, asNumber } from '../../core/helpers.js'
import { format } from '../copy.js'
import { STYLES } from '../styles.js'

export function renderSettingsSection(ctx: SectionContext): unknown {
  const { h, panel, text, controls } = ctx
  const { row, sliderRow, enabled, Slider } = controls
          // The volume row carries a second control on its right: a speaker
          // button that mutes every cue without losing the chosen level. While
          // muted the slider is disabled, so the level cannot be changed by
          // accident.
          const soundOn = asChecked(panel.display('soundEnabled'))
          const soundWritable = enabled('soundEnabled')
          const speakerWaves = soundOn
            ? [
              h('path', {
                key: 'wave-1',
                d: 'M15.2 9.3a4 4 0 0 1 0 5.4',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.6,
                strokeLinecap: 'round',
              }),
              h('path', {
                key: 'wave-2',
                d: 'M17.7 6.8a7.6 7.6 0 0 1 0 10.4',
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.6,
                strokeLinecap: 'round',
              }),
            ]
            : h('path', {
              key: 'slash',
              d: 'M4.5 4.5l15 15',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.8,
              strokeLinecap: 'round',
            })
          const soundIcon = h('svg', {
            viewBox: '0 0 24 24',
            width: 16,
            height: 16,
            'aria-hidden': true,
            style: { display: 'block' },
          },
          h('path', {
            d: 'M4 9.5h3.2L12 5.7v12.6L7.2 14.5H4z',
            fill: 'currentColor',
          }),
          speakerWaves)
          const soundButton = h('button', {
            key: 'sound',
            type: 'button',
            'aria-pressed': soundOn,
            'aria-label': text.soundLabel,
            title: soundWritable
              ? (soundOn ? text.muteSound : text.unmuteSound)
              : text.notWritable,
            'data-notify-field': 'soundEnabled',
            disabled: !soundWritable,
            style: {
              ...(soundOn ? STYLES.iconButtonOn : STYLES.iconButton),
              ...(soundWritable ? {} : STYLES.disabled),
            },
            onClick: () => {
              if (!soundWritable) return
              void panel.write('soundEnabled', !soundOn)
            },
          }, soundIcon)

          const volumeSpec = SLIDERS[2]
          const volumePosition = panel.dragOf('volume')
            ?? uiFromStored(volumeSpec, asNumber(panel.display('volume'), 0))
          const volumeRow = row('volume', text.volumeLabel, text.volumeDescription, h('div', { style: STYLES.control },
            h(Slider, {
              key: 'slider:volume',
              field: 'volume',
              label: text.volumeLabel,
              min: volumeSpec.min,
              max: Math.max(volumeSpec.max, volumePosition),
              step: volumeSpec.step,
              value: volumePosition,
              disabled: !enabled('volume') || !soundOn,
            }),
            h('span', { style: STYLES.readout }, format(text.percent, { amount: formatAmount(volumePosition) })),
            soundButton), true)
          const languageValue = String(panel.display('language') ?? 'auto')
          const languageControl = h('div', {
            role: 'radiogroup',
            'aria-label': text.languageLabel,
            'data-notify-field': 'language',
            style: enabled('language') ? STYLES.segments : { ...STYLES.segments, ...STYLES.disabled },
          }, ([
            ['auto', text.languageAuto],
            ['zh', '中文'],
            ['en', 'English'],
          ] as const).map(([choice, label]) => h('button', {
            key: `language:${choice}`,
            type: 'button',
            role: 'radio',
            'aria-checked': languageValue === choice,
            'data-notify-choice': choice,
            disabled: !enabled('language'),
            style: languageValue === choice ? STYLES.segmentOn : STYLES.segment,
            onClick: () => { void panel.write('language', choice) },
          }, label)))

          const settingsSection = h('section', {
            key: 'settings',
            'data-notify-section': 'settings',
            style: STYLES.section,
          },
          h('h4', { style: STYLES.title }, text.settingsTitle),
          row('language', text.languageLabel, text.languageDescription, languageControl, false),
          sliderRow(SLIDERS[0], text.activityHoldLabel, text.activityHoldDescription, false),
          sliderRow(SLIDERS[1], text.presenceWindowLabel, text.presenceWindowDescription, false),
          volumeRow)
  return settingsSection
}
