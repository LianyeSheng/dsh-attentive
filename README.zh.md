# dsh-attentive

[English](/README.md) | 中文

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
[![npm](https://img.shields.io/npm/v/dsh-attentive?style=flat-square&color=4D6BFE)](https://www.npmjs.com/package/dsh-attentive)
[![platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows-4D6BFE?style=flat-square)](#平台依赖)
[![license](https://img.shields.io/badge/license-MIT-4D6BFE?style=flat-square)](/LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/LianyeSheng/dsh-attentive?style=flat-square&color=4D6BFE)](https://github.com/LianyeSheng/dsh-attentive/stargazers)

> **为 DeepSeek Harness（DSH）提供“知道你还在不在看”的桌面消息提醒：回合结束时弹一次，你正在看时保持安静，离开电脑时可选再发一份到飞书。失败、被阻断或被截断的回合仍会提醒。**

## 1. 介绍

**dsh-attentive 是一款能判断你是否还在看页面的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（下称 DSH）消息提醒插件。** 它把一次漫长的 Agent 运行收束成回合结束时的一张小弹窗，而在会话可见、聚焦且活跃时保持安静——除非回合失败、被阻断或被截断。

它解决的是“Agent 要跑几分钟，你切去干别的”这个场景：不用反复回来查看对话，不会收到重复提醒，也不会被一组子 Agent 的完成事件轮番轰炸。离开电脑时，可选的飞书通道会通过已授权的 `lark-cli` 再发一份，让完成或卡住等待你的回合依然能送达。

**亮点**

- **感知在场** —— 你正在看这个会话时，桌面弹窗、提示音和飞书副本都会保持安静；失败、被阻断或被截断的回合是例外，仍会提醒。
- **每回合只提醒一次** —— `notify` 工具决定文案；模型忘记调用时由回合结束兜底，同一回合不会重复打扰。
- **感知审批与提问** —— 回合因等待你的决定而卡住时，用“需要注意”的提示音和图标提醒，而不是静默结束。
- **可选飞书 / Lark 通道** —— 通过 DSH 连接器插件和已登录的 `lark-cli` 工作，与桌面弹窗遵循同一道门禁。
- **Linux、macOS、Windows** —— Linux（X11 或 Wayland）用 `notify-send` 与通知守护进程，macOS 用随包附带的通知 helper（自定义图标与具名提示音；Focus 由系统应用），Windows 用原生 Toast。
- **团队安全** —— 只有 Agent 树的 lead 能发提醒，被委派的子 Agent 不会自己弹通知。

如果你以 headless、SSH 或远程机器的方式运行 DSH，飞书通道往往就是唯一能触达你的提醒。

## 2. 核心功能

### `notify` Agent 工具

“智能体团队协作”中的 lead 角色或默认的模型都可以调用 `notify` Agent 工具并选择提醒内容和提醒类型，例如 `{ "title": "重建索引已完成", "body": "4210 个文件共 38 秒。", "level": "success", "sound": true }`。

> 由于是工具调用类型，所以会遇见 LLM 忘记使用该工具的情况，此时由 `turn/end` 自动触发提醒：标题为当前轮次简介，正文为 LLM 的首句回复。

### 适时提醒

该消息提醒插件通过内置的策略，自动判断用户是否在主动观看正在工作的会话。如果判断为正在观看，正常回合不会触发提醒；失败、被阻断或被截断的回合仍会提醒。

### IM 通知（可选）

IM 通知的规则与上述一致。使用该功能需要启用 DSH 的“连接器”插件，并且“连接器”需要具有发送消息的能力，目前仅支持“飞书”。

## 3. 安装

### 让 DSH 安装

把下面的文本发送给 DSH：

> 请把 dsh-attentive 装进当前 profile：从 npm 安装 `dsh-attentive`，装好后重启 DSH 并刷新页面。如果所在地区访问 npm 官方源较慢或无法直连，先配置当地镜像（例如 `https://registry.npmmirror.com`）。

### 用 dsh 指令安装

直接安装已发布包：

```sh
dsh plugin --profile web add dsh-attentive
```

把 `web` 换成你实际使用的 profile 名。如果官方源较慢或无法直连，可以只为这次安装指定镜像：

```sh
PNPM_CONFIG_REGISTRY=https://registry.npmmirror.com dsh plugin --profile web add dsh-attentive
```

### 从源码构建安装（开发用）

从 GitHub 克隆到本地安装。需要 Git、Node 22 或更新版本，以及 pnpm：

```sh
git clone https://github.com/LianyeSheng/dsh-attentive.git
cd dsh-attentive
pnpm install
pnpm run build
```

然后在 Plugins 页选择「添加插件 → 本地目录」，或让 `plugin_manager install_bundle` 指向这个目录。

### 平台依赖

| 平台 | 需要 | 说明 |
| --- | --- | --- |
| Linux | `notify-send`（libnotify）、通知守护进程（mako / dunst / swaync / Quickshell）与会话 D-Bus；音效还需要 `paplay`、`pw-play`、`ffplay`、`mpv` 或 `aplay` | `notify-send -a` 设置应用名；macOS 也支持自定义 outcome 图标。 |
| macOS | macOS 14+；随 npm 包附带的 `dsh-attentive-notify` helper（已预构建、无需安装），以及系统自带 `osascript`、`afplay` 作为回退 | 可自定义通知图标与具名提示音；Focus 由 macOS 本身施加到弹窗及其声音；弹窗归因 Script Editor。回退路径没有自定义图标，提示音由 `afplay` 播放。 |
| Windows | 系统自带的 PowerShell 与 .NET | 不能自定义通知图标；Windows 10/11 用 Toast，Windows 8 / Server Core 用托盘气泡。 |

插件声明支持 `linux`、`darwin`、`win32`，其它平台 DSH 会拒绝安装。代码里的 Linux 兜底实现不是支持承诺。

macOS helper 已预构建并做 ad-hoc 签名，安装插件不需要 Xcode，也不需要 Apple 开发者账号。

**注意：Windows 平台未经过测试。**

### 验证安装

Linux 上先确认通知链路本身是通的：

```sh
notify-send -a DSH -i dialog-information "DSH test" "Notification path works"
```

不弹窗说明是通知守护进程或会话 D-Bus 的问题，不是插件的问题。`dialog-information` 是 freedesktop 标准图标名；如果主题里没有，去掉 `-i` 也能测链路。装好后刷新一次 Web 页面，在 Plugins 页应能看到「智能提醒」这一行，详情页里应有设置面板。

## 4. 参与贡献

欢迎提交 Issue 和 Pull Request：缺陷报告、平台兼容性说明、DSH 版本适配都很有价值。如果 dsh-attentive 帮你少切了一次窗口，点一个 Star 能让更多 DSH 用户找到它。

## 5. 开源许可

MIT 许可。
