/** The Settings section: language, presence windows and the sound switch. */

import type { SectionContext } from '../controls.js'
import { SLIDERS } from '../../core/panel-model.js'
import { asChecked } from '../../core/helpers.js'
import { STYLES } from '../styles.js'

export function renderSettingsSection(ctx: SectionContext): unknown {
  const { h, panel, text, controls } = ctx
  const { row, sliderRow, enabled } = controls
  // The speaker button mutes every cue without losing the popup or the Feishu
  // copy. The cue itself belongs to the platform: whether it is silent, and at
  // which volume, is the notification service's decision.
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
  row('soundEnabled', text.soundLabel, text.soundDescription, h('div', { style: STYLES.control }, soundButton), true))
  return settingsSection
}
