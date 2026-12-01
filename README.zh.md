# dsh-attentive

[English](/README.md) | 中文

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

## 1. 介绍

dsh-attentive 是一款具有感知能力的 DeepSeek Harness（下称 DSH） 消息提醒插件。

## 2. 核心功能

### `notify` Agent 工具

“智能体团队协作”中的 lead 角色或默认的模型都可以调用 `notify` Agent 工具并选择提醒内容和提醒类型：

```jsonc
{ "title": "Reindex complete", "body": "4,210 files in 38 seconds.", "level": "success", "sound": true }
```

> 由于是工具调用类型，所以会遇见 LLM 忘记使用该工具的情况，此时由 `turn/end` 自动触发提醒：标题为当前轮次简介，正文为 LLM 的首句回复。

### 适时提醒

该消息提醒插件通过内置的策略，自动判断用户是否在主动观看正在工作的会话。如果判断为正在观看，则不会触发任何类型的消息提醒。

### IM 通知（可选）

IM 通知的规则与上述一致。使用该功能需要启用 DSH 的“连接器”插件，并且“连接器”需要具有发送消息的能力，目前仅支持“飞书”。

## 3. 安装

### 用 dsh 指令安装

也可以把仓库作为 profile 的 git 依赖安装。pnpm 用 `包名@解析后的 tarball URL` 标识 git 包，只写包名过不了构建门禁，所以下面先解析分支头提交、把同一个键写进 allowBuilds，再用这个提交安装：

```sh
sha=$(git ls-remote https://github.com/LianyeSheng/dsh-attentive.git HEAD | cut -f1)
key="dsh-attentive@https://codeload.github.com/LianyeSheng/dsh-attentive/tar.gz/$sha"
mkdir -p ~/.dsh/profiles/web && pnpm approve-builds "$key" -C ~/.dsh/profiles/web -y
dsh plugin --profile web add "github:LianyeSheng/dsh-attentive#$sha"
```

把 `web` 换成你实际使用的 profile 名。预先允许之后，git 安装第一次就能跑通包里的 `prepare` 构建；否则 pnpm 10 及以后会拦下。若 pnpm 仍提示键不匹配，它会把确切的键打印出来，换成那个即可。不想授予构建权限，就按下面的方式自己构建检出目录。

### 从 GitHub 安装

目前不通过 npm 分发，请从 GitHub 克隆到本地安装。需要 Git、Node 22 或更新版本，以及 pnpm：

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
| Linux | `notify-send`（libnotify）、通知守护进程（mako / dunst / swaync / Quickshell）与会话 D-Bus；音效还需要 `paplay`、`pw-play`、`ffplay`、`mpv` 或 `aplay` | 唯一支持自定义通知图标和应用名的平台。 |
| macOS | 系统自带的 `osascript`、`defaults`、`afplay` | 不能自定义通知图标，只有音效和文字。 |
| Windows | 系统自带的 PowerShell 与 .NET | 不能自定义通知图标；Windows 10/11 用 Toast，Windows 8 / Server Core 用托盘气泡。 |

插件声明支持 `linux`、`darwin`、`win32`，其它平台 DSH 会拒绝安装。代码里的 Linux 兜底实现不是支持承诺。

**注意：Windows 平台未经过测试。**

### 验证安装

Linux 上先确认通知链路本身是通的：

```sh
notify-send -a DSH -i dialog-information "DSH test" "Notification path works"
```

不弹窗说明是通知守护进程或会话 D-Bus 的问题，不是插件的问题。`dialog-information` 是 freedesktop 标准图标名；如果主题里没有，去掉 `-i` 也能测链路。装好后刷新一次 Web 页面，在 Plugins 页应能看到「智能提醒」这一行，详情页里应有设置面板。

## 4. 开源许可

MIT 许可。
