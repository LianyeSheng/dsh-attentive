/**
 * Shared controls for the four Settings sections.
 *
 * Slider is its own factory because its component identity must stay stable
 * across panel renders; the row helpers are rebuilt whenever the panel snapshot
 * or the UI copy changes.
 */

import type { Locale } from '../../i18n.types.js'
import type { ClientReact } from '../core/types.js'
import type { Panel, PanelSnapshot, SliderSpec } from '../core/panel-model.js'
import { formatAmount, uiFromStored } from '../core/panel-model.js'
import { asChecked, asNumber } from '../core/helpers.js'
import type { UiCopy } from './copy.js'
import { format } from './copy.js'
import { STYLES } from './styles.js'

/** One range input: the display unit is already converted. */
export interface SliderProps {
  field: string
  label: string
  min: number
  max: number
  step: number
  value: number
  disabled: boolean
}

/** The row and control helpers one Section render shares. */
export interface Controls {
  Slider(props: SliderProps): unknown
  enabled(field: string): boolean
  failure(field: string): string | null
  switchControl(field: string, label: string, options?: { writable?: boolean; title?: string }): unknown
  row(field: string, label: string, description: unknown, control: unknown, last: boolean): unknown
  switchRow(field: string, label: string, last: boolean): unknown
  sliderRow(spec: SliderSpec, label: string, description: string, last: boolean): unknown
}

/** The panel state and copy a section renderer reads. */
export interface SectionContext {
  readonly h: ClientReact['createElement']
  readonly panel: Panel
  readonly state: PanelSnapshot
  readonly text: UiCopy
  readonly locale: Locale
  readonly controls: Controls
}

/** Build the one Slider component for this activation. */
export function createSlider(
  React: ClientReact,
  panel: Panel,
): (props: SliderProps) => unknown {
  const h = React.createElement
        function Slider(props: {
          field: string
          label: string
          min: number
          max: number
          step: number
          value: number
          disabled: boolean
        }): unknown {
          const node = React.useRef<HTMLElement | null>(null)
          React.useEffect(() => {
            const element = node.current
            if (element === null) return undefined
            const commit = () => { void panel.commit(props.field) }
            element.addEventListener('change', commit)
            return () => { element.removeEventListener('change', commit) }
          }, [props.field])
          return h('input', {
            ref: node,
            type: 'range',
            min: props.min,
            max: props.max,
            step: props.step,
            value: props.value,
            disabled: props.disabled,
            'aria-label': props.label,
            'data-notify-field': props.field,
            style: props.disabled ? { ...STYLES.slider, ...STYLES.disabled } : STYLES.slider,
            // Both streams only move the draft; the native `change` listener above
            // is the one writer, on release. React asks for the second handler so
            // the input is not mistaken for a read-only field.
            onInput: (event: { target: { value: string } }) => {
              panel.drag(props.field, Number(event.target.value))
            },
            onChange: (event: { target: { value: string } }) => {
              panel.drag(props.field, Number(event.target.value))
            },
          })
        }
  return Slider
}

/** Build the row helpers against the current panel snapshot and copy. */
export function createControls(
  React: ClientReact,
  panel: Panel,
  state: PanelSnapshot,
  text: UiCopy,
  Slider: (props: SliderProps) => unknown,
): Controls {
  const h = React.createElement
          const enabled = (field: string): boolean =>
            state.status === 'ready'
            && state.writable
            && state.fields !== null
            && Object.hasOwn(state.fields, field)

          /** The failure line under one row, or null. */
          const failure = (field: string): string | null => {
            const reason = state.errors[field]
            return reason === undefined ? null : format(text.writeFailed, { reason })
          }

          const switchControl = (
            field: string,
            label: string,
            options: { writable?: boolean; title?: string } = {},
          ): unknown => {
            const checked = asChecked(panel.display(field))
            const writable = options.writable ?? enabled(field)
            return h('button', {
              type: 'button',
              role: 'switch',
              'aria-checked': checked,
              'aria-label': label,
              title: writable ? undefined : options.title ?? text.notWritable,
              disabled: !writable,
              'data-notify-field': field,
              style: {
                ...(checked ? STYLES.switchTrackOn : STYLES.switchTrack),
                ...(writable ? {} : STYLES.disabled),
              },
              onClick: () => {
                // A disabled switch stays inert even when a caller invokes the
                // handler directly: the connector phase is decided here, not by
                // the Host refusing the write.
                if (!writable) return
                void panel.write(field, !checked)
              },
            }, h('span', {
              'aria-hidden': true,
              style: checked ? STYLES.switchThumbOn : STYLES.switchThumb,
            }))
          }

          const row = (
            field: string,
            label: string,
            description: unknown,
            control: unknown,
            last: boolean,
          ): unknown => {
            const error = failure(field)
            return h('div', {
              key: `row:${field}`,
              'data-notify-row': field,
              style: last ? STYLES.rowLast : STYLES.row,
            },
            h('div', { style: STYLES.rowText },
              h('span', { style: STYLES.rowLabel }, label),
              typeof description === 'string'
                ? h('span', { style: STYLES.rowDescription }, description)
                : description ?? null,
              error === null ? null : h('span', { style: STYLES.rowError }, error)),
            control)
          }

          const switchRow = (field: string, label: string, last: boolean): unknown =>
            row(field, label, null, switchControl(field, label), last)

          const sliderRow = (spec: SliderSpec, label: string, description: string, last: boolean): unknown => {
            const dragging = panel.dragOf(spec.field)
            const position = dragging ?? uiFromStored(spec, asNumber(panel.display(spec.field), 0))
            const readout = spec.unit === 'percent'
              ? format(text.percent, { amount: formatAmount(position) })
              : format(text.seconds, { amount: formatAmount(position) })
            return row(spec.field, label, description, h('div', { style: STYLES.control },
              h(Slider, {
                key: `slider:${spec.field}`,
                field: spec.field,
                label,
                min: spec.min,
                max: Math.max(spec.max, position),
                step: spec.step,
                value: position,
                disabled: !enabled(spec.field),
              }),
              h('span', { style: STYLES.readout }, readout)), last)
          }
  return { Slider, enabled, failure, switchControl, row, switchRow, sliderRow }
}
