/** The Developer section: the debug switch and the live presence indicator. */

import type { SectionContext } from '../controls.js'
import { DEBUG_FIELD } from '../../core/constants.js'
import { asChecked } from '../../core/helpers.js'
import { format } from '../copy.js'
import { EYE_PATH, STYLES } from '../styles.js'

export function renderDeveloperSection(ctx: SectionContext): unknown {
  const { h, panel, state, text, controls } = ctx
  const { row, switchControl } = controls
          const watching = state.presence.watching
          const seconds = Math.max(0, Math.floor((state.presence.now - state.presence.lastActivityAt) / 1000))
          const detail = watching
            ? format(text.watchingDetail, { seconds })
            : state.presence.visible && state.presence.focused
              ? format(text.idleDetail, { seconds })
              : text.hiddenDetail
          const stateColor = watching
            ? 'var(--dsw-alias-state-success-primary)'
            : 'var(--dsw-alias-state-idle-primary)'
          const indicator = h('div', {
            'data-notify-presence': watching ? 'watching' : 'away',
            style: STYLES.presence,
          },
          h('div', { style: STYLES.presenceLine },
            h('svg', {
              viewBox: '0 0 24 24',
              width: 16,
              height: 16,
              'aria-hidden': true,
              style: { display: 'block', flex: '0 0 auto', color: stateColor },
            },
            h('path', {
              d: EYE_PATH,
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }),
            h('circle', {
              cx: 12,
              cy: 12,
              r: 3,
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
            }),
            watching ? null : h('path', {
              d: 'M3 3l18 18',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
              strokeLinecap: 'round',
            })),
            h('span', { style: { ...STYLES.presenceState, color: stateColor } }, watching ? text.watching : text.away),
            h('span', { style: STYLES.presenceDetail }, detail)),
          h('div', { style: STYLES.presenceNote }, format(text.beatsDetail, { count: state.presence.beats })))

          const debugOn = asChecked(panel.display(DEBUG_FIELD))
          const developerRows: unknown[] = [
            row(
              DEBUG_FIELD,
              text.debugPresence,
              text.debugPresenceDescription,
              switchControl(DEBUG_FIELD, text.debugPresence),
              !debugOn,
            ),
          ]
          if (debugOn) developerRows.push(indicator)

          const developerSection = h('section', {
            key: 'developer',
            'data-notify-section': 'developer',
            style: STYLES.section,
          },
          h('h4', { style: STYLES.title }, text.developerTitle),
          ...developerRows)
  return developerSection
}
