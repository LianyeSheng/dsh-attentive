/** Client-only constants shared by the core and UI modules. */

/** Package name the panel answers to; also the client module id. */
export const PACKAGE = 'dsh-attentive'

/** Field name of the panel's own developer switch. */
export const DEBUG_FIELD = 'debugPresence'

/** Heartbeat interval the Host's `presenceWindowMs` default is tuned against. */
export const BEAT_MS = 1000

/** Config field of the optional Feishu reminder switch. */
export const FEISHU_SEND = 'feishuSend'

/** Config field of the optional Feishu receiver; empty sends to the signed-in user. */
export const FEISHU_TARGET = 'feishuTarget'

/** Package name of the official Feishu connector bundle. */
export const FEISHU_PACKAGE = '@deepseek-ai/dsh-feishu'

/** How long the account stream may stay silent before the row reads as disconnected. */
export const CONNECTOR_FIRST_FRAME_MS = 5000
