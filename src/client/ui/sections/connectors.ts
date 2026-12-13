/** The Connectors section: the Feishu reminder switch and receiver. */

import type { SectionContext } from '../controls.js'
import { FEISHU_SEND, FEISHU_TARGET } from '../../core/constants.js'
import { asChecked } from '../../core/helpers.js'
import { feishuHint, feishuNameOf } from '../../core/connectors.js'
import type { FeishuUiState } from '../../core/connectors.js'
import { format } from '../copy.js'
import { STYLES } from '../styles.js'

export function renderConnectorsSection(ctx: SectionContext): unknown {
  const { h, panel, state, text, locale, controls } = ctx
  const { row, switchControl, enabled, failure } = controls
          // The schema decides whether this plugin version can store the two
          // fields at all; only then does the account's phase decide whether the
          // switch may move.
          const connectorSchemaGap = state.status === 'ready'
            && (state.fields === null
              || !Object.hasOwn(state.fields, FEISHU_SEND)
              || !Object.hasOwn(state.fields, FEISHU_TARGET))
          const connectorState: FeishuUiState = connectorSchemaGap ? 'unsupported' : state.connectors.state
          const connectorUsable = !connectorSchemaGap
            && enabled(FEISHU_SEND)
            && enabled(FEISHU_TARGET)
            && state.connectors.state === 'connected'
          const connectorHint = feishuHint(connectorState, text)
          const receiverVisible = connectorUsable && asChecked(panel.display(FEISHU_SEND))
          const receiverName = feishuNameOf(state.connectors.account, locale) ?? text.receiverSelf
          const feishuDescription = connectorHint === null
            ? text.feishuDescription
            : [
              h('span', { key: 'description', style: STYLES.rowDescription }, text.feishuDescription),
              h('span', { key: 'hint', style: STYLES.rowHint }, connectorHint),
            ]
          const feishuRow = row(
            FEISHU_SEND,
            text.feishuLabel,
            feishuDescription,
            switchControl(FEISHU_SEND, text.feishuLabel, {
              writable: connectorUsable,
              title: connectorHint ?? text.notWritable,
            }),
            !receiverVisible,
          )
          const receiverValue = panel.typedOf(FEISHU_TARGET) ?? String(panel.display(FEISHU_TARGET) ?? '')
          const receiverError = failure(FEISHU_TARGET)
          const receiverRow = h('div', {
            key: `row:${FEISHU_TARGET}`,
            'data-notify-row': FEISHU_TARGET,
            style: STYLES.rowLast,
          },
          h('div', { style: STYLES.rowText },
            h('span', { style: STYLES.rowLabel }, text.receiverLabel),
            receiverError === null ? null : h('span', { style: STYLES.rowError }, receiverError)),
          h('div', { style: STYLES.control },
            h('input', {
              type: 'text',
              value: receiverValue,
              placeholder: format(text.receiverPlaceholder, { name: receiverName }),
              'aria-label': text.receiverLabel,
              'data-notify-field': FEISHU_TARGET,
              disabled: !enabled(FEISHU_TARGET),
              style: enabled(FEISHU_TARGET) ? STYLES.input : { ...STYLES.input, ...STYLES.disabled },
              // Typing only moves the draft; blur or Enter is the one writer.
              onChange: (event: { target?: { value?: unknown } }) => {
                panel.type(FEISHU_TARGET, String(event?.target?.value ?? ''))
              },
              onBlur: () => { void panel.commitText(FEISHU_TARGET) },
              onKeyDown: (event: { key?: string }) => {
                if (event?.key === 'Enter') void panel.commitText(FEISHU_TARGET)
              },
            })))
          const connectorsSection = h('section', {
            key: 'connectors',
            'data-notify-section': 'connectors',
            style: STYLES.section,
          },
          h('h4', { style: STYLES.title }, text.connectorsTitle),
          feishuRow,
          receiverVisible ? receiverRow : null)
  return connectorsSection
}
