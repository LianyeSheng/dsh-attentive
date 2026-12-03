/**
 * The detail-page panel copy in both languages.
 *
 * localizeText is injected by scripts/build-client-bundle.mjs; it is a global
 * in the built classic script, not an import at runtime.
 */

import type { Locale, LocalizedText } from '../../i18n.types.js'

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

/** Every string the detail-page panel renders. */
export interface UiCopy {
  /** Also the slot entry's label and the reuse of it as the first section title. */
  readonly settingsTitle: string
  readonly notificationsTitle: string
  readonly dndTitle: string
  readonly developerTitle: string
  readonly languageLabel: string
  readonly languageDescription: string
  readonly languageAuto: string
  readonly connectorsTitle: string
  readonly feishuLabel: string
  readonly feishuDescription: string
  readonly feishuNoConnectors: string
  readonly feishuNotInstalled: string
  readonly feishuChecking: string
  readonly feishuDisconnected: string
  readonly feishuUnsupported: string
  readonly receiverLabel: string
  /** Template with `{name}`. */
  readonly receiverPlaceholder: string
  readonly receiverSelf: string
  readonly activityHoldLabel: string
  readonly activityHoldDescription: string
  readonly presenceWindowLabel: string
  readonly presenceWindowDescription: string
  readonly volumeLabel: string
  readonly volumeDescription: string
  readonly soundLabel: string
  readonly muteSound: string
  readonly unmuteSound: string
  readonly notifyOnCompleted: string
  readonly notifyOnError: string
  readonly notifyOnAttention: string
  readonly notifyOnAborted: string
  readonly dndNotifyCompleted: string
  readonly dndNotifyBlocked: string
  readonly dndNotifyError: string
  readonly suppressWhileChildrenRun: string
  readonly debugPresence: string
  readonly debugPresenceDescription: string
  readonly watching: string
  readonly away: string
  readonly hiddenDetail: string
  /** Template with `{seconds}`. */
  readonly watchingDetail: string
  /** Template with `{seconds}`. */
  readonly idleDetail: string
  /** Template with `{count}`. */
  readonly beatsDetail: string
  /** Template with `{amount}`. */
  readonly seconds: string
  /** Template with `{amount}`. */
  readonly percent: string
  readonly loading: string
  readonly unavailable: string
  readonly notWritable: string
  /** Template with `{reason}`. */
  readonly writeFailed: string
}

/** The panel copy in both languages. */
export const UI_TEXT: LocalizedText<UiCopy> = {
  settingsTitle: { zh: "设置", en: "Settings" },
  notificationsTitle: { zh: "通知", en: "Notifications" },
  dndTitle: { zh: "勿扰时通知", en: "During Do Not Disturb" },
  developerTitle: { zh: "开发者", en: "Developer" },
  languageLabel: { zh: "语言", en: "Language" },
  languageDescription: { zh: "插件自己写的文字语言；自动跟随 DSH 界面", en: "Language of the text this plugin writes; Auto follows the DSH interface" },
  languageAuto: { zh: "自动", en: "Auto" },
  connectorsTitle: { zh: "连接器", en: "Connectors" },
  feishuLabel: { zh: "飞书提醒", en: "Feishu reminders" },
  feishuDescription: { zh: "通过已授权的飞书连接器再发一份提醒，离开电脑也能收到。", en: "Also send every reminder through the authorized Feishu connector, so it reaches you while you are away." },
  feishuNoConnectors: { zh: "这个 DSH 版本没有连接器，暂时用不了。", en: "This DSH version has no connectors, so this stays off." },
  feishuNotInstalled: { zh: "先去「连接器」安装飞书连接器。", en: "Install the Feishu connector in Connectors first." },
  feishuChecking: { zh: "正在检查飞书连接…", en: "Checking the Feishu connection…" },
  feishuDisconnected: { zh: "先去「连接器 → 飞书」完成授权。", en: "Authorize Feishu in Connectors first." },
  feishuUnsupported: { zh: "当前版本不支持", en: "This version does not support it." },
  receiverLabel: { zh: "接收者（可选）", en: "Receiver (optional)" },
  receiverPlaceholder: { zh: "留空 = 发给我自己（{name}）", en: "Empty = send to me ({name})" },
  receiverSelf: { zh: "当前登录账号", en: "the signed-in account" },
  activityHoldLabel: { zh: "离开间隔", en: "Idle hold" },
  activityHoldDescription: { zh: "最后一次交互之后多久仍算正在看", en: "How long after the last interaction the page still counts as watching" },
  presenceWindowLabel: { zh: "静音窗口", en: "Presence window" },
  presenceWindowDescription: { zh: "心跳的有效期，过期就当作你已经离开", en: "How long a heartbeat stays valid before you count as away" },
  volumeLabel: { zh: "音量", en: "Volume" },
  volumeDescription: { zh: "提醒音的音量", en: "Volume of the reminder sound" },
  soundLabel: { zh: "声音", en: "Sound" },
  muteSound: { zh: "静音", en: "Mute" },
  unmuteSound: { zh: "开启声音", en: "Turn sound on" },
  notifyOnCompleted: { zh: "完成时提醒", en: "Notify when a turn completes" },
  notifyOnError: { zh: "出错时提醒", en: "Notify when a turn fails" },
  notifyOnAttention: { zh: "需要你时提醒", en: "Notify when a turn needs you" },
  notifyOnAborted: { zh: "中断时提醒", en: "Notify when a turn is interrupted" },
  dndNotifyCompleted: { zh: "勿扰时仍提醒任务完成", en: "Still notify completed turns during Do Not Disturb" },
  dndNotifyBlocked: { zh: "勿扰时仍提醒阻塞", en: "Still notify blocked turns during Do Not Disturb" },
  dndNotifyError: { zh: "勿扰时仍提醒出错", en: "Still notify errors during Do Not Disturb" },
  suppressWhileChildrenRun: { zh: "等子代理时静音", en: "Stay silent while child agents run" },
  debugPresence: { zh: "调试模式", en: "Debug mode" },
  debugPresenceDescription: { zh: "在这个页面显示实时的心跳判定", en: "Show the live heartbeat decision on this page" },
  watching: { zh: "正在看", en: "Watching" },
  away: { zh: "没在看", en: "Not watching" },
  hiddenDetail: { zh: "页面不可见或未聚焦", en: "Page hidden or unfocused" },
  watchingDetail: { zh: "心跳正常 · 最近一次交互 {seconds} 秒前", en: "Heartbeat healthy · last interaction {seconds}s ago" },
  idleDetail: { zh: "超过 {seconds} 秒没有交互", en: "No interaction for over {seconds}s" },
  beatsDetail: { zh: "已上报心跳 {count} 次", en: "Heartbeats reported: {count}" },
  seconds: { zh: "{amount} 秒", en: "{amount} s" },
  percent: { zh: "{amount}%", en: "{amount}%" },
  loading: { zh: "正在读取设置…", en: "Reading settings…" },
  unavailable: { zh: "这个 profile 没有启用设置服务，改不了", en: "This profile runs no settings service, so these controls cannot change" },
  notWritable: { zh: "这个 profile 里改不了这个字段", en: "This profile cannot change this field live" },
  writeFailed: { zh: "没保存成功：{reason}", en: "Could not save: {reason}" },
}

/** The panel copy for one language. */
export function uiText(locale: Locale): UiCopy {
  return localizeText(UI_TEXT, locale)
}

/** Fill one `{key}` template from the panel copy. */
export function format(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''))
}
