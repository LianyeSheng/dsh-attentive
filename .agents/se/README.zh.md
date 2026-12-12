# 工具包采用指南

[English](/.agents/se/README.md) | 中文

本工具包是一套用于 DeepSeek Harness（DSH）上 agent 辅助开发的可复用开发工具包：决策记录层与任务触发流程、应用它们的技能，以及校验其产物是否合规的校验器。它以安装后的 `.agents/` 树加上仓库 `AGENTS.md` 中每个已选组件一个标记块的形式交付；工具包自身的源码从不被安装，任何出厂文件都不引用工具包作者的决策历史，安装完成后应用工具包不需要 `.agents/` 之外的任何路径。

采用是一条带 manifest 的本地克隆复制流程，不是发布安装产品。安装器离线运行、只用 Python 标准库；除显式应用外每个子命令都是 dry run；每个已安装文件都记录内容摘要；更新是从固定 kit 修订生成的可评审 diff。

## 工具包是什么

工具包交付三样东西：定义合规交付以及人工裁决权归属的约定；帮助 agent 应用这些约定的技能；以及校验产物中机器可查部分的校验器。记录契约规定可执行的记录流程、记录格式、锚点约定与复查清单；流程契约规定任务类、简报、流程、研究、派单、证据与验收；技能按需应用它们；门禁校验器按固定顺序运行，并在结束时声明它没有检查什么。

工具包交付方法学，不交付项目内容。采用方的业务逻辑、项目指令、术语表与决策记录树仍归采用仓库所有：安装器只在术语表缺失时写入空表，不安装任何决策记录，也不导入任何决策历史。保留自有 `AGENTS.md` 的仓库保留其原文；安装器只追加自己的标记块。

已安装的载荷取决于所选组件：

| 已安装路径 | 内容 | 组件 |
| --- | --- | --- |
| `.agents/se/contracts/records.md`、`note-format.md`、`anchor-convention.md`、`review-checklist.md` | 记录契约及其三份同级契约：记录格式、代码与记录间的锚点，以及复查清单。 | `records` |
| `.agents/se/templates/` | 提案、讨论与回复的记录模板。 | `records` |
| `.agents/skills/decision-intake/`、`decision-check/`、`decision-revise/`、`decision-audit/` | 四个决策技能。 | `records` |
| `.agents/se/scripts/decisions/` | 决策、链接与证据链校验器，以及 chain 解析器。 | `records` |
| `.agents/se/contracts/process.md` | 流程契约：任务类、简报、流程、研究、派单、证据与验收。 | `process` |
| `.agents/se/templates/pull-request.md.tmpl` | 携带决策、改动、证据表与未检查项的拉取请求模板。 | `process` |
| `.agents/skills/design-discipline/` | 实现前与结构复查时应用的设计技能。 | `process` |
| `.agents/se/contracts/i18n/` | 双语配对契约与翻译规则。 | `bilingual-docs` |
| `.agents/se/contracts/i18n/terminology.md` | 只写入一次，之后归仓库所有：仓库自己的术语表，单文件，不在配对范围内。 | `bilingual-docs`（seed） |
| `.agents/se/scripts/docs/` | 可选的双语配对门禁。 | `bilingual-docs` |
| `.agents/skills/update-bilingual-docs/` | 仅在用户明确要求时运行的配对复查技能。 | `bilingual-docs` |
| `.agents/se/docs-consistency/` | 组件指南的双语配对，以及只写入一次、之后归仓库所有的 seed 配置。 | `docs-consistency` |
| `.agents/se/scripts/docs-consistency/` | 文档引用检查器与 Docs-Reason 门禁。 | `docs-consistency` |
| `.agents/se/scripts/kit/manager.py` 与 `.agents/se/README.md`（连同 `.zh.md` 与 `.i18n.yaml` 两个同级文件） | 安装器副本与本采用指南。 | `kit` |
| `.agents/skills/instruction-audit/` | 只读的指令冗余审计；不贡献常驻块。 | `kit` |
| `AGENTS.md` 块 | 每个所选组件一个标记块；`git-practice` 还会安装共享门禁钩子。 | 所有所选组件 |

安装后的树是生成的。作者编辑工具包源码并重新生成；对受管安装副本的手工修改会被下一次渲染覆盖，并被作为漂移捕获。seed 文件是例外：安装器只在缺失时写入，之后不再管理，因此手工编辑是正当的。

指令、校验器根路径、示例与模板占位符中的 `.agents/notes/` 路径描述采用仓库自己的记录树，允许使用；工具包不复制记录，也不得依赖 se-tools 的开发历史。组件源码保留开发决策锚点，渲染时从已安装代码中移除。闭合检查在写入前拒绝指向记录树的具体 Markdown 链接及仍然指向该树的代码锚点。评审仍须检查正文是否依赖作者的历史。自安装与消费者安装渲染相同的受管组件字节与标记块；只有 seed 文件不同，因为 se-tools 把自己完整的术语表与 docs-consistency 配置作为采用方内容保留。se-tools 以 untracked 模式自安装：managed 载荷被 Git 忽略，install manifest 与这两个 seed 继续跟踪。se-tools 开发者通过组件源码追溯开发决策。

## 所有组件都显式选择

每个组件都是可选的。仓库只安装 `--components` 点名的组件；没有必需核心，也没有默认选择，因此除非仓库所有者选择，任何内容都不会进入仓库。前置条件只是依赖，不是要求：`bilingual-docs` 与 `process` 依赖 `records`，选择其一就必须在同一次运行中选择 `records` 或已安装它；但一个都不想要的仓库同样是自洽的。

`records` 拥有记录层：记录契约、记录格式、锚点约定、复查清单、记录模板、四个 `decision-*` 技能、校验器及其测试。`process` 拥有任务层：任务分类表、简报、流程、研究与派单规则、证据与验收、拉取请求模板、设计技能与通用代码风格契约；它依赖 `records`。`bilingual-docs` 加入配对契约，并使采用仓库为其自有在范围文档配对；它的门禁使用 Python 3 与标准库运行，且依赖 `records`。`docs-consistency` 加入文档引用检查与 Docs-Reason 门禁；它安装一份 seed 配置，不安装实际生效的钩子或 CI workflow。`kit` 把安装器副本、`instruction-audit` 技能与本指南安装到目标仓库，使目标仓库保留安装器与本指南；移除可在目标上执行，更新仍需从 kit checkout 运行。`git-practice` 把共享门禁钩子安装到 `.agents/se/hooks/`，并在 clone 没有其他 hooks 路径时把 `core.hooksPath` 指向它；它贡献一个 `AGENTS.md` 块。任何组件都不改变另一个组件的保证，也没有任何选择由其他组件的存在而隐含。

## 组件

每个功能组件拥有自己的 `components/<id>/registry.json`，声明后果、前置条件、片段、从组件目录解析的源码到安装路径映射与 seed。这些本地注册表是唯一选择来源，不设中央注册表。安装器发现组件后按依赖排序，同时就绪的组件按 id 排序。工具包修订只在 `components/kit/registry.json` 中声明。安装器在写入前打印每个所选组件的后果与前置条件，并拒绝前置条件不满足的选择。

| 组件 | 后果 | 前置条件 |
| --- | --- | --- |
| `records` | 记录层：决策记录契约、记录格式、锚点约定、复查清单、记录模板、四个 `decision-*` 技能，以及文档、链接与证据链校验器。 | 无 |
| `process` | 任务触发流程：任务分类表、简报、流程、研究与派单规则、证据与验收、拉取请求模板与设计技能。 | `records` |
| `bilingual-docs` | 双语配对契约、翻译规则、归采用方所有的术语表，以及基于 Python 3 与标准库的可选配对门禁。 | `records` |
| `docs-consistency` | 阻塞性的文档引用检查器，以及面向映射代码变更的 Docs-Reason 门禁，模块映射归采用方所有。 | 无 |
| `kit` | 安装器、安装 manifest 协议、`instruction-audit` 技能，以及面向安装树的采用指南。 | 无 |
| `git-practice` | 作者的 Git 习惯：安装并激活门禁钩子、只提交任务所需、推送需批准、诚实的 agent 身份与密钥卫生。 | 无 |

## 前置条件

| 前置条件 | 用于 |
| --- | --- |
| Python 3 | 安装器，文档、链接与证据链校验器，以及可选的双语配对门禁。它们只用标准库；安装器不发任何网络请求。 |
| Git | 在仓库历史中记录安装树与 manifest；采用与更新都是可评审的 diff。 |
| DSH 及其 base 配置档 | 运行应用工具包的 agent。契约、技能与门禁都通过普通仓库工具工作，工具包不需要任何插件。 |

插件还带来一条额外前置条件：`dsh plugin` 转发给 pnpm，因此安装与移除插件的环境里 pnpm 必须在 `PATH` 上。安装、更新或移除工具包不需要它。

## 从 kit checkout 安装

从固定版本的 kit checkout 对目标仓库运行[安装器](/.agents/se/scripts/kit/manager.py)。checkout 根部的 `manager.py` 是指向安装器源码的符号链接并解析到它；`.agents/se/scripts/kit/` 下的安装副本是同一份代码。安装器拒绝符号链接的安装路径与解析到目标之外的路径，且不在目标之外留下任何状态。

除给出 `--apply` 外，每个子命令都是 dry run。dry run 执行与应用运行相同的校验，打印所选组件的后果、前置条件与计划变更，并在冲突时以非零退出。安装只在文件缺失或逐字节相同时写入；存在内容不同的文件时以非零退出并停止，不写入任何内容。

```bash
# dry run: prints consequences, prerequisites and planned changes only
python3 manager.py install --target ../svc --components records,process,bilingual-docs,kit --mode tracked

# install the record layer
python3 manager.py install --target ../svc --components records --mode tracked --apply

# install the documented baseline for a new repository
python3 manager.py install --target ../svc --components records,process,bilingual-docs,kit --mode tracked --apply

# add a practice component later
python3 manager.py install --target ../svc --components git-practice --mode tracked --apply

# install every component
python3 manager.py install --target ../svc --components all --mode tracked --apply
```

`--components` 接收逗号分隔的组件 id 列表，或用 `all` 选择全部组件；安装器按依赖规范化其顺序。在 `install` 上省略它是用法错误：安装器打印组件目录与推荐基线，不写入任何内容并以 2 退出。`--mode` 在 `install` 上必填：`tracked` 提交安装树，`untracked` 让它不进入历史。在 `remove` 与 `upgrade` 上省略它仍表示选择 manifest 中记录的所有组件。所选组件的前置条件必须已安装或在同一次运行中被选中。只有所选组件才贡献文件与一个 `AGENTS.md` 块；未选组件不贡献任何内容，因此常驻指引不会指向仓库并不具备的契约或门禁。

### AGENTS.md 块

安装器按确定性依赖顺序为每个所选组件在 `AGENTS.md` 中组合一个标记块，块之外的每个字节保持不动：

```
<!-- se-tools:begin component=records -->
...
<!-- se-tools:end component=records -->
```

每个块是单语英语指引，只链接该组件或已声明前置条件安装的路径。安装器在写入前对所选集合运行该链接闭合检查；引用指向未选组件时以非零退出并且不写入。已存在的不同块、重复标记或未注册块都是冲突，以非零退出并且不写入。

### 技能名冲突

写入前，若所选组件的技能会遮蔽 `.agents/skills/<name>/` 下已存在的不同文件，安装器会报告技能冲突并拒绝覆盖。在仓库自身一侧解决冲突：给仓库的技能加项目短名前缀（例如目录与技能 frontmatter 的 `name` 都写 `svc-decision-check`），然后重新运行。绝不要重命名或编辑已安装的工具包技能：manifest 记录其路径与内容摘要，升级或移除会拒绝被改动的文件。

## 走查：新建仓库

新建仓库从空开始，因此一次安装就在同一个可评审变更中创建跟踪树、`AGENTS.md` 块与 manifest。在 kit checkout 中执行：

```bash
# create the repository, then install the components it wants from the kit checkout
mkdir ../svc && git -C ../svc init
python3 manager.py install --target ../svc --components records,process --mode tracked --apply

# commit the adoption change in the new repository
git -C ../svc add .agents AGENTS.md
git -C ../svc commit -m "chore: adopt the development kit"
```

1. 阅读 dry run 输出：所选组件的后果与前置条件、计划文件与 `AGENTS.md` 块。
2. 应用安装；安装器写入载荷与 `.agents/se/install-manifest.json`，并因仓库没有 `AGENTS.md` 而创建它。
3. 把安装树、`AGENTS.md` 块与 manifest 一起提交，使采用成为一个可评审变更。
4. 用安装的模板创建仓库自己的决策树，从 proposed 生命周期开始；工具包不导入任何决策历史。
5. `git-practice` 组件会安装共享门禁钩子，并在 clone 没有其他 hooks 路径时激活它们；如果仓库已用其他钩子系统，就把安装的门禁接进去。钩子文件随安装树一起提交，全新 clone 后运行一次 `core.hooksPath` 激活命令。
6. 在后续安装运行中加入更多组件，在 DSH 配置档而非仓库中加入可选插件。

## 走查：既有仓库

既有仓库保留其指令。安装器追加自己的标记块，绝不改写块外的文本；遇到冲突块或已存在的不同文件时，它选择拒绝而不是覆盖。当既有指引与工具包重复或矛盾时，由仓库所有者裁决：保留仓库规则并调整或省略工具包块，或采用工具包规则并退役重复内容。把冲突暴露出来，而不是静默合并。

1. 对既有仓库运行安装 dry run，阅读计划的块追加、后果与前置条件。
2. 通过编辑仓库自己的指令或减少所选组件来消解冲突；安装器不在两条矛盾指令之间做选择。
3. 应用安装；manifest 记录安装器加入的文件与块，因此之后的升级与移除只触碰这些内容。
4. 创建仓库自己的空决策树；工具包不安装任何记录，也不导入任何历史。
5. 按门禁顺序对采用变更运行安装的校验器，并在合并前修复发现；全绿既不证明人工批准，也不证明评审者同意。
6. 保持插件可选：需要内联卡片时在 DSH 配置档中安装，移除它不改变任何已安装的仓库文件。

## 安装 manifest

`.agents/se/install-manifest.json` 中的 manifest 精确记录安装：来自 kit 组件注册表的 `kit_revision`、按确定性依赖顺序排列的 `components`、取值为 `tracked` 或 `untracked` 的 `mode`、`agents_md_created`（安装器是否创建了 `AGENTS.md`）、每个已安装文件 `{path, sha256, component}`（按确定性依赖顺序再按路径排序），以及 `blocks`：把每个组件 id 映射到其块从 begin 标记行到 end 标记行、去掉末尾换行后的字节的 SHA-256。

```json
{
  "kit_revision": "2026-12-01.1",
  "components": ["records"],
  "mode": "tracked",
  "agents_md_created": true,
  "files": [
    {"path": ".agents/se/contracts/records.md", "sha256": "…", "component": "records"}
  ],
  "blocks": {"records": "…"}
}
```

seed 文件不记录，因为它们归采用仓库所有，而不属于组件。

manifest 是采用方自有的安装状态。它永远不是决策证据、批准记录，也不能替代仓库的 Git 历史；升级与移除会读取它，manifest 缺失或损坏是错误，且不做任何删除。

### 安装模式

安装默认是跟踪模式。仓库提交安装树、`AGENTS.md` 块与 manifest，因此新克隆无需运行安装器即可让 agent 读取方法学，漂移门禁把一次全新安装与跟踪树比较。

非跟踪模式让生成文件不进入历史。`.gitignore` 缺失时由安装器创建并写入 `.agents/se/` 与 `.agents/skills/`；已有 `.gitignore` 必须已列出这两个根或 `.agents/se/*` 之类的 contents 模式，缺失时安装器会点名缺失项，而不编辑仓库自己的文件。保留安装状态或 consumer-owned seed 的仓库可在这些模式之下加否定的例外。以 `--mode untracked` 安装。manifest 记录该模式；从固定修订运行安装器 dry run 会把全新渲染与工作树比较，任何差异都以非零退出。此模式下的仓库必须在其 agent 读取方法学之前运行安装器：在此之前，`AGENTS.md` 块指向磁盘上不存在的文件。

## 更新

工具包没有已发布的包，也没有稳定接口；更新到新的固定 kit 修订并从该 checkout 重新运行安装器。先阅读修订之间的 diff，对仓库 dry run 升级，在应用前评审计划的移除与重装。

```bash
# dry run first, then apply
python3 manager.py upgrade --target ../svc
python3 manager.py upgrade --target ../svc --apply
```

记录过 `workflow` 与 `start-practice` 的安装需要一次有顺序的迁移。先移除 `start-practice`：它不安装任何文件，`upgrade` 没有可映射的安装路径，会报错要求显式移除。

```bash
python3 manager.py remove --target ../svc --components start-practice --apply
```

然后不带 `--components` 运行 `upgrade`。旧的 `workflow` 文件映射到 `records`，安装的 `design-discipline` 路径映射到 `process`，因此一次升级同时选中两个组件：安装的 `workflow.md` 变成 `records.md`，而 `design-discipline` 路径是迁移锚点，不是改名——该技能保留其安装路径。若冲突使升级中断，先移除 `workflow`，再按 manifest 记录的模式安装两个替代组件：

```bash
python3 manager.py remove --target ../svc --components workflow --apply
python3 manager.py install --target ../svc --components records,process --mode tracked --apply
```

manifest 记录的是非跟踪模式时，把 `--mode tracked` 换成 `--mode untracked`。旧安装若仍以独立的 `skills` 与 `gate` 记录归属，必须不带 `--components` 升级全部组件。安装器根据当前注册表声明的安装文件路径推导替代归属，校验每个旧文件与标记块的摘要，并在移除任何内容之前预检新安装。不保留永久选择别名。没有替代归属的旧组件须先显式移除；`remove` 仍可选择旧 manifest 中记录的归属。

`upgrade` 先为所选组件校验一次移除 dry run。只有移除与重装预检都无冲突才会继续，之后才从新修订重装这些组件；未选组件不受影响。跟踪模式下安装树与 manifest 的 diff 就是可评审变更；非跟踪模式下在应用前评审工作树。所有前置条件都会重新检查。

## 移除

移除按所选组件进行且全有或全无。文件缺失、块缺失或重复、内容摘要不匹配都是提示：安装器报告它、以非零退出并且不删除任何内容。干净运行精确删除记录的文件与块；其他组件的文件与块，以及块之外的全部内容，都不受影响。只有安装器创建了 `AGENTS.md` 且其中只剩空白时，才删除 `AGENTS.md` 本身。manifest 缺失或损坏是错误，且不做任何删除。

```bash
# dry run first, then apply
python3 manager.py remove --target ../svc --components bilingual-docs
python3 manager.py remove --target ../svc --components bilingual-docs --apply
```

省略 `--components` 会移除 manifest 中记录的所有组件。移除可选的 kit 组件会从目标中移除安装器副本与本指南，之后的升级需再次从 kit checkout 发起；最终的移除仍可在目标内用安装副本执行。被移除组件的文件与块消失；其他组件不受影响。seed 文件留在原处：它们属于仓库，而不属于组件。

## 自安装与漂移门禁

se-tools 把自己的工具包安装进自身，因此发布工具包的仓库走的是与采用方相同的路径。它以 untracked 模式自安装：managed 的 `.agents/se/` 与 `.agents/skills/` 树由组件源码渲染并被 Git 忽略，install manifest 与两个 consumer-owned seed 是继续跟踪的例外。`AGENTS.md` 块也由同一批源码渲染并跟踪。安装副本绝不手工编辑：下一次渲染会覆盖它，漂移门禁也会失败。全新 clone 先运行一次安装命令，hooks、gates 或 agent 才能读取安装后的契约；编辑源码后，用升级从 checkout 重新生成，因为 `install` 按设计拒绝内容不同的文件。

```bash
python3 manager.py install --target . --components all --mode untracked --apply
python3 manager.py upgrade --target . --self --confirm-self --apply
```

`--self` 是 se-tools 内部的，需要 `--confirm-self`，在其他任何目标上都会被拒绝。漂移门禁把 manifest 记录的组件集合渲染到临时目录，并比较文件、manifest 与 `AGENTS.md` 块和工作树；因此 se-tools 选中的每个组件也在渲染范围内，而 seed 内容不参与逐字节比较，seed 路径缺失时仍会失败，其他任何差异都会让它失败，它作为完整检查的一部分运行（`pnpm run check`，或单独运行门禁的 `pnpm run verify:install`）。CI 在跑门禁前安装 untracked 树，因此比较的是它刚写入的树；本地门禁承担忘记重新生成的检查。

## 可选 DSH 插件：dsh-se-cards

`dsh-se-cards` 是工具包可选的 DSH bundle：它在回复中写入 `dsh-card` 围栏的位置就地渲染内联静态 HTML 卡片与 mermaid 图。插件在安装器与 manifest 之外。它是 DSH 配置档中的用户级步骤，不改变任何仓库文件，移除它后安装树不变、所有出厂校验器仍绿。采用仓库的持续集成运行已安装的门禁；它既不安装工具包组件，也不安装插件。

### 验证范围与降级

已验证的 DSH 范围只有单个版本 `0.2.2-alpha.2`，测试于提交 `ce7073d51254c26cd63b22a60835b8f948deb447`；在重新测试 DOM 钩子之前，其他任何版本都在范围之外。渲染器是 DOM 装饰，不是受支持的渲染钩子：它观察渲染后的对话并就地替换已稳定的 `dsh-card` 代码块，因此依赖 DSH 并未承诺为插件 API 的 DOM 钩子。

钩子变化时，围栏静默地保持为普通代码块：回复文本与会话数据不变，重放与导出保留围栏，没有该 bundle 的客户端始终显示为代码块。移除插件并在重载后恢复普通代码块，且不改变任何已安装的仓库文件与校验器结果。

### 安装与移除插件

把来源固定为安装 manifest 中 `kit_revision` 记录的 kit 修订。从该 checkout 构建并打包 bundle tarball；tarball 携带包所声明的已构建 `dist/` 产物，因此配置档安装的是预构建代码，不需要构建脚本。包在 `./cordis.patch.yml` 声明 `dsh.bundle.patch`，因此 `dsh plugin add` 也会把它的层追加到配置档的 `dsh.profile.bundles`。

```bash
# from the pinned kit checkout: build and pack the bundle
pnpm install
pnpm --filter dsh-se-cards run build
pnpm --filter dsh-se-cards pack --pack-destination ./.tmp

# install into a DSH profile, then verify the layer
dsh plugin --profile <name> add ./.tmp/dsh-se-cards-0.2.0.tgz
dsh --profile <name> --dump-config

# remove it again
dsh plugin --profile <name> remove dsh-se-cards
```

打包出的 tarball 就是固定来源：不要从会移动的目录链接或未固定版本的 git 引用安装，因为二者都可能在未经评审的 kit 修订下改变配置档里运行的代码。在依赖该插件之前，`--dump-config` 应显示 `dsh-se-cards` 层。移除依赖会一并移除该层；重启或重载客户端即回到普通代码块。
