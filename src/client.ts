/**
 * dsh-attentive browser half: the module-loader entry and activation wiring.
 *
 * Source is split into core (stores and helpers) and ui (panel copy and
 * components) modules under src/client. The build concatenates the compiled
 * modules into the single classic dist/client.js that DSH loads; this file only
 * owns activation, the heartbeat listeners, panel subscriptions and the slot.
 */

import type { Locale } from './i18n.types.js'
import type { ClientConfig, ClientContext, ClientReact } from './client/core/types.js'
import { BEAT_MS } from './client/core/constants.js'
import { asNumber, asRecord } from './client/core/helpers.js'
import { createPresenceStore } from './client/core/presence.js'
import { createPanel } from './client/core/panel.js'
import { createSection } from './client/ui/section.js'
import { UI_TEXT, uiText } from './client/ui/copy.js'

window.__ModuleLoader__.load({
  id: 'dsh-attentive',
  factory(require: (specifier: string) => unknown) {
    const React = require('react') as ClientReact

    return {
      inject: ['remote', 'remote.sessionStatus', 'sessions', 'slots', 'locale'],

      apply(ctx: ClientContext, config?: ClientConfig): void {
        /**
         * Id of the Session the main view retains, if any.
         *
         * @returns the Session id, or `undefined` when the main view holds none.
         */
        const mainViewSessionId = (): string | number | undefined => {
          const byId = ctx.sessions.list.getSnapshot()?.byId
          if (byId === undefined || byId === null) return undefined
          for (const row of Object.values(byId)) {
            if ((row.retainedBy?.mainView ?? 0) > 0) return row.id
          }
          return undefined
        }

        // Every beat that counts as watching reports the main-view Session as
        // read; the Host clamps the turn and never clears a manual unread mark.
        const presence = createPresenceStore({
          holdMs: () => {
            const configured = config === undefined ? undefined : config.activityHoldMs
            const record = asRecord(configured)
            const read = record === undefined ? undefined : record.get
            const value = typeof read === 'function' ? (read as () => unknown)() : configured
            return asNumber(value, 6000)
          },
          report: () => {
            const id = mainViewSessionId()
            if (id === undefined) return
            ctx.remote.sessionStatus
              .mark(id, { type: 'acknowledge', throughTurn: 2147483647 })
              .catch(() => {})
          },
        })

        const panel = createPanel(ctx, config, presence)

        /**
         * The language the panel renders in right now.
         *
         * @returns the resolved UI language.
         */
        const uiLocale = (): Locale => {
          const snapshot = ctx.locale.getLocale()
          const forced = panel.display('language')
          return resolveLocale({
            override: typeof forced === 'string' ? forced : undefined,
            preference: snapshot?.active,
          })
        }

        // ---- the heartbeat ------------------------------------------------

        type Listener = readonly [
          target: EventTarget,
          type: string,
          listener: EventListener,
          options?: AddEventListenerOptions,
        ]
        ctx.effect(() => {
          const touch = () => { presence.touch() }
          const wake = () => { presence.wake() }
          const listeners: readonly Listener[] = [
            [window, 'pointermove', touch, { passive: true }],
            [window, 'pointerdown', touch, { passive: true }],
            [window, 'wheel', touch, { passive: true }],
            [window, 'keydown', touch, { passive: true }],
            [window, 'touchstart', touch, { passive: true }],
            [window, 'scroll', touch, { passive: true, capture: true }],
            [window, 'focus', wake],
            [document, 'visibilitychange', wake],
          ]
          for (const [target, type, listener, options] of listeners) {
            target.addEventListener(type, listener, options)
          }

          const timer = setInterval(() => { presence.beat() }, BEAT_MS)
          return () => {
            clearInterval(timer)
            for (const [target, type, listener, options] of listeners) {
              target.removeEventListener(type, listener, options)
            }
            presence.dispose()
          }
        }, 'dsh-attentive presence heartbeat')

        // ---- the panel's subscriptions ------------------------------------

        ctx.effect(() => {
          const disposers: Array<() => void> = [
            presence.subscribe(() => { panel.syncPresence() }),
            ctx.locale.subscribe(() => { panel.bump() }),
          ]
          // Every synced field can be written from the panel, and a write comes
          // back as a pushed value: follow them all rather than a fixed list.
          const holder = config as Record<string, unknown> | undefined
          for (const field of holder === undefined ? [] : Object.keys(holder)) {
            const record = asRecord(holder?.[field])
            const subscribe = record === undefined ? undefined : record.subscribe
            if (typeof subscribe === 'function') {
              disposers.push((subscribe as (listener: () => void) => () => void)(() => { panel.bump() }))
            }
          }
          return () => {
            for (const dispose of disposers) dispose()
            panel.dispose()
          }
        }, 'dsh-attentive settings panel')


        // ---- the components -----------------------------------------------

        const Section = createSection(React, panel, uiLocale)

        ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
          name: 'plugins.detail.section',
          id: 'dsh-attentive:settings',
          order: 40,
          label: () => uiText(uiLocale()).settingsTitle,
        }, Section))
      },

      /**
       * Pure pieces the browser-less unit tests drive directly: a static client
       * module has no exports, so this is the only way to reach them without
       * going through the rendered tree.
       */
      internals: { resolveLocale, createPresenceStore, UI_TEXT, uiText },
    }
  },
})
