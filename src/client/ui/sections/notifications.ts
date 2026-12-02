/** The Notifications section: the outcome, silence and Do Not Disturb exception switches. */

import type { UiCopy } from '../copy.js'
import type { SectionContext } from '../controls.js'
import { NOTIFICATION_FIELDS } from '../../core/panel-model.js'
import { STYLES } from '../styles.js'

export function renderNotificationsSection(ctx: SectionContext): unknown {
  const { h, text, controls } = ctx
  const { switchRow } = controls
          const notificationsSection = h('section', {
            key: 'notifications',
            'data-notify-section': 'notifications',
            style: STYLES.section,
          },
          h('h4', { style: STYLES.title }, text.notificationsTitle),
          ...NOTIFICATION_FIELDS.map((field, index) => switchRow(
            field,
            text[field as keyof UiCopy] as string,
            index === NOTIFICATION_FIELDS.length - 1,
          )))
  return notificationsSection
}
