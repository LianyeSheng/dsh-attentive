/**
 * The detail-page panel: one Section component assembled from five renderers.
 *
 * Each renderer owns one group and receives the same SectionContext; the
 * component itself only subscribes to the panel, decides ownership and draws
 * the unavailable notice.
 */

import type { Locale } from '../../i18n.types.js'
import type { ClientReact, SectionProps } from '../core/types.js'
import type { Panel, PanelSnapshot } from '../core/panel-model.js'
import { PACKAGE } from '../core/constants.js'
import { createControls, createSlider, type SectionContext } from './controls.js'
import { uiText } from './copy.js'
import { renderConnectorsSection } from './sections/connectors.js'
import { renderDeveloperSection } from './sections/developer.js'
import { renderDndSection } from './sections/dnd.js'
import { renderNotificationsSection } from './sections/notifications.js'
import { renderSettingsSection } from './sections/settings.js'
import { STYLES } from './styles.js'

export function createSection(
  React: ClientReact,
  panel: Panel,
  uiLocale: () => Locale,
): (props: SectionProps) => unknown {
  const h = React.createElement
  const Slider = createSlider(React, panel)

  /**
   * The panel itself: five sections under the detail page's own content.
   *
   * Rendered for this bundle's page (and this bundle's row page) and for
   * nothing else; another plugin's page gets `null`.
   */
  function Section(props: SectionProps): unknown {
    const state = React.useSyncExternalStore(panel.subscribe, panel.getSnapshot) as PanelSnapshot
    const subject = props.subject
    const ours = subject !== undefined && subject.pkg !== undefined && subject.pkg.name === PACKAGE
    React.useEffect(() => {
      if (!ours) return undefined
      panel.begin()
      // The account stream belongs to this mount: leaving the page releases it,
      // and the next mount probes again, which is the retry after a failed or
      // silent stream.
      return () => { panel.end() }
    }, [ours])
    if (!ours) return null
    const locale = uiLocale()
    const text = uiText(locale)
    const controls = createControls(React, panel, state, text, Slider)
    const ctx: SectionContext = { h, panel, state, text, locale, controls }

    const settingsSection = renderSettingsSection(ctx)
    const connectorsSection = renderConnectorsSection(ctx)
    const notificationsSection = renderNotificationsSection(ctx)
    const dndSection = renderDndSection(ctx)
    const developerSection = renderDeveloperSection(ctx)

    // No hint while the first read is in flight: a flash of "cannot change"
    // before the answer arrives would be a lie.
    const blocked = state.status === 'unavailable' || (state.status === 'ready' && !state.writable)
    const notice = blocked
      ? h('p', { role: 'status', 'data-notify-notice': 'unavailable', style: STYLES.notice }, text.unavailable)
      : null

    return notice === null
      ? [settingsSection, connectorsSection, notificationsSection, dndSection, developerSection]
      : [notice, settingsSection, connectorsSection, notificationsSection, dndSection, developerSection]
  }

  return Section
}
