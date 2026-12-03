/** The "During Do Not Disturb" section: the three outcome exceptions. */

import type { UiCopy } from '../copy.js'
import type { SectionContext } from '../controls.js'
import { DND_FIELDS } from '../../core/panel-model.js'
import { STYLES } from '../styles.js'

export function renderDndSection(ctx: SectionContext): unknown {
  const { h, text, controls } = ctx
  const { switchRow } = controls
  const dndSection = h('section', {
    key: 'dnd',
    'data-notify-section': 'dnd',
    style: STYLES.section,
  },
  h('h4', { style: STYLES.title }, text.dndTitle),
  ...DND_FIELDS.map((field, index) => switchRow(
    field,
    text[field as keyof UiCopy] as string,
    index === DND_FIELDS.length - 1,
  )))
  return dndSection
}
