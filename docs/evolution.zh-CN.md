# EvaScript 5.0 预览版的模块接管

[English](evolution.md) · [工程命令](projects.zh-CN.md) · [完整队列契约](../examples/continuity/dispatch.eva) · [第二个进程](../examples/continuity/receive.eva)

一个队列已经叫过 1 号。旧实现用一个向量保存待办，新实现把读写分开存储。交接时两者的队列都是空的，光看这一刻无法发现谁会叫错号。给出允许的操作和必须保留的行为后，EvaScript 可以自己找到能区分它们的输入。

要从观测自动生成实现，请参阅[重建指南](synthesis.zh-CN.md)。下面的队列演示如何比较手写候选。

## 先跑一次

使用 `eva --version` 显示为 `5.0.0-preview.4` 的编译器。单个编译器已内置模板和求解器，创建工程和编译不需要联网、Node.js 或额外下载库。下面的命令在可写目录中创建一个新应用。

```text
eva new Relay --template evolution
cd Relay
eva build
eva test
eva pack
eva run src/main.eva
eva run src/decisions.eva
eva run src/rollout.eva
```

- `main.eva` 给出最短反例 `[:join :join :serve]`。本应叫 2 号，错误候选叫了 3 号。另一版通过 4 步以内的所有检查，接管后只发送 2 号通知。
- `decisions.eva` 单独检查两项需求时各有一个解。合并后两种候选分别违反其中一项。调整第二项要求，唯一满足者才可接管。
- `rollout.eva` 把提交接到有限策略。检查之后队列收到新输入，旧审批会失效。一次性切换资格在这次尝试失败后也算已使用。示例中的两次运行各自从同一快照开始，历史相互独立。

## 声明一个可接管模块

下面的程序可直接保存为一个 `.eva` 文件。它把计数状态从数字迁成映射。把新版的 `(+ n x)` 改成 `(+ n x 1)`，重新运行即可看到最短的回复差异。

```eva
(fn old-step [n x] {:state (+ n x) :reply (+ n x) :effects []})
(fn old-view [n] n)
(fn migrate [n] {:count n})
(fn new-view [s] (get s :count))
(fn new-step [s x]
  (let [n (new-view s) next (+ n x)]
    {:state {:count next} :reply next :effects []}))
(evolution meter
  (initial 5)
  (current :v1 old-step old-view)
  (candidate :v2 migrate new-step new-view)
  (inputs [1 2])
  (depth 3)
  (budget 14)
  (preserve :count [before after] (= before after))
  (handoff :meter [state] (= :number (type state))))
(let [live (evolve-start meter) receipt (evolve-check live)]
  (if (= :ready (get receipt :status))
    (let [transfer (evolve-commit live receipt)]
      (print (get transfer :status)
             (get (evolve-step (get transfer :session) 2) :reply)))
    (print (get receipt :status) (get receipt :witness))))
```

有名的 `evolution` 是可导出的模块级声明。省略名字可以在普通表达式里构造捕获局部变量的计划。计划、运行会话和待审要求都是不透明的 `:evolution` 值，不能用普通映射伪造。编译器检查子句、唯一标签、数量上限、静态可确定的回调参数和直接调用链中的部分读写。用 `eva check --json 文件.eva` 可取得 `E_EVOLUTION` 和位置。在 Windows 上，`eva inspect 文件.eva --json` 会列出声明和规则位置，供开发工具读取。

| 子句 | 含义 |
| --- | --- |
| `initial`、`current` | 初始状态、当前版本名、两参步进函数和单参投影函数。 |
| `rebuild` | 用一个新版本名、模式、样本和表达式预算代替所有手写候选。可用 `evolve-rebuild` 自动复核并提交。 |
| `discover` | 在学习替代实现前[主动探测缺失字段](discovery.zh-CN.md)，探测报告不能授权接管。 |
| `intervene` | 允许对通过不变量检查的模拟状态做单字段改动。 |
| `compose` | 合成独立写入者，或给出一组已恢复的程序，推断顺序与状态列。 |
| `scenarios` | 配合 `rebuild` 检验最多 16 个附加起点，各自有独立账本。 |
| `candidate` | 1 至 32 个候选。每个候选声明版本名、迁移、步进和投影。迁移只在交接点把旧状态转换成新表示。 |
| `inputs`、`depth`、`budget` | 1 至 16 个不同的输入。深度为 1 至 16，预算为 0 至 1,000,000，后两者是整数字面量。 |
| `preserve` | 1 至 64 条布尔规则。参数可为 `[before after]` 或 `[history before after]`。前后值是双方投影。规则覆盖空历史及每个后续前缀。 |
| `handoff` | 可选的通道名和接收状态断言。接收端必须自行验证能安全处理的状态结构。 |

步进只接收状态与一个输入，必须返回恰好含 `:state`、`:reply`、`:effects` 的映射。`:effects` 必须是向量，每项恰好包含 `:id` 和 `:value`，如 `{:id "served-2" :value 2}`。ID 必须是非空字符串。回复和有序通知必须保持一致，即使所有自定义规则都允许差异。输入、通知、回复、观察和交接投影按表示比较，包括映射键的顺序。普通的 `=` 仍按映射内容比较。需要改变接口表示时，请先在适配层明确协议。

## 读取与提交检查结果

`(evolve-start plan)` 创建会话。`(evolve-step live input)` 执行一次真实计算。成功返回新 `:session`、`:reply` 和 `:effects`，没有额外的成功状态码。无效步进结果、批内重复 ID 或此前已发的 ID 会返回 `:invalid`，原会话保留，整批通知为空。只有实际运行的调用方可以投递 `:effects`。输入字母表限定检查范围，应用应自行限制实际可接收的操作。

`(evolve-check live)` 先检查交接点，再按长度和输入声明顺序穷举。预算按一条非空历史与一个仍合格候选的配对计数。交接点和重算前缀不另计。没有提前淘汰时，两个输入、三层深度、一个候选需要 14 次。预算限制检查对数，不能当作运行时间上限。

| 状态 | 调用方该看什么 |
| --- | --- |
| `:ready` | 唯一通过者在 `:chosen`，`:migrated` 是交接时的状态，不包含试跑的后续输入。 |
| `:ambiguous` | 多个候选合格。`:witness` 给出幸存者间最短的投影差异。范围内无法区分时，`:distinguishable` 为假，`:history` 为 nil。空向量代表在交接点就有差异。 |
| `:conflict` | 所有候选被淘汰。检查 `:candidates` 中每个候选的第一条反例。 |
| `:unknown` | 预算用尽。`:witness` 指出首个尚未检查的配对。`:examined` 只记录完成的配对。 |
| `:invalid` | 计划、规则返回值、回调结果或操作无效。先查看 `:witness`。 |

`(evolve-commit live receipt)` 核对来源并复算全部条件，只有结果仍一致且唯一才返回 `:committed`。要求或输入变动时会返回 `:stale` 或相应拒绝状态。应使用回执原值，复制出的编号和反序列化的报告不能授权切换。提交不发送任何通知。应用需要用 `:session` 替换唯一活动引用。已提交会话可以持续步进和保存。下一次升级由声明当前版本及下一批候选的新计划接手。

## 如何合并两位作者的要求

`(evolve-observe live :rule history expected)` 把一段确切历史对应的预期投影绑定到当前会话。`(evolve-merge a b)` 合并来自同一会话的要求，不改变任一实现。重复且完全相同的要求只计一次。同名异义、不同起点、超过 64 条或超出输入范围都会被拒绝。用 `(evolve-check merged)` 重新审查全部候选，再用 `(evolve-accept live merged receipt)` 复算并提交。要求只针对本次起点。希望长期保留的约束应写入 `preserve`。

使用手写候选时，求解器在已提供的实现中选择。两项要求合并后无解时，可加入一个同时满足它们的新候选再检查。参见[双人决策](../examples/continuity/decisions.eva)。

## 交给另一个进程

在已构建的 Relay 目录中用 Windows 版执行下面两行。发送程序会写入指定文件，已有同名文件会被替换。请选用新的路径。

```powershell
eva run --tools src/send.eva -- dist/service.evs
eva run --tools src/receive.eva -- dist/service.evs
```

`(evolve-save live)` 成功时返回 `:saved` 和 `:bytes`。计划没有 `handoff` 时返回 `:invalid`，原因为 `:handoff`。纯接收端只声明 `current` 和 `handoff`，无需携带旧实现。`(evolve-resume plan bytes)` 要求通道和当前版本一致，检查修订号、通知账本、接收断言和重新计算的投影。成功返回 `:resumed` 和新会话。保存的是数据、修订号与已发 ID，审批、函数和待投递动作不会跨进程。普通 Wasm 和 Android 宿主传递字节时不需要文件 API。

EVS1 支持 nil、布尔值、有限数值、UTF-8 字符串、关键字、字节、向量、列表、映射、Option 和 Result。记录与符号需要先转为可移植数据。整个封装上限为 4 MiB 负载、131,072 个值、64 层、每个映射 4,096 个键值对。外层向量占一层，状态和投影分别计入容量。账本也是映射。CRC 只用于检测损坏。请使用可信存储，避免并发写入与旧文件重放。

格式正确的空账本也可能来自另一个起点。业务若要求某事件已经投递，应先核对预期历史，再决定是否继续。可以对不可变会话试算一步，检查结果并丢弃所有试算通知。只有被接纳的正式步骤才能交给宿主投递。

## 从目标求策略

`(import "std/policy" :as p)` 使用字符串键的有限模型，必须提供 `"schema" "evascript.policy/v1"` 及 `states`、`initial`、`mustReach` 和 `actions`。`rules`、`used` 和 `budget` 可选。每个动作列出全部可能结果。所有分支都必须有限步到达允许的终点。若某结果能让执行无限循环，求解器不会假定它最终能成功。共享 `once` 资格在尝试前消耗，失败也要记账。

- `(p/solve model)` 仅在独立验算通过后提供 `:ready` 与 `:proof`。其他结果为 `:conflict`、`:ambiguous`、`:unknown` 或 `:invalid`。
- `(p/verify model proof)` 独立复查约束、唯一优先项、分支和终止秩。`(p/next model proof history)` 根据已经发生的 `[[动作 结果] ...]` 返回 `:action` 或 `:terminal`，不执行实际操作。外部程序需在执行前持久记录 `:once`。
- [发布流程](../examples/continuity/rollout.eva)演示如何让有限策略控制比较和切换。对外部行为的授权仍由宿主决定。

## 迁移 4.0 程序

- `evolution` 成为保留名。同名变量、函数和参数需要改名，关键字 `:evolution` 仍然可用。局部名称可以遮蔽 `evolve-step` 等函数。
- `intent` 的回答会递归检查记录、Option 和 Result 中的值。请把内嵌函数替换为数据。
- 含有 `evolution` 声明或表达式的程序会把 SQLite 连接句柄与相同数值的普通整数区分开。请只在当前回调中向数据库接口传递原句柄。保存和接管时只传数据。

## 当前边界

这是显式声明的、同步的、单写者接管协议。状态值是不可变的，持有旧引用的人仍能从旧状态分叉运行。系统没有提供进程间锁、自动撤销外部动作、任意原生代码热替换或对全部未来的证明。回调应为纯函数，文件、打印等副作用应放在调用边界之外。经动态调用触发的禁止操作、不可移植的活动资源或底层执行错误可能中止本次进程或宿主调用，不能依赖所有异常都转换成 `:invalid`。需要故障隔离时，请用独立进程保留上一个可信检查点。

复验可运行 `node tests/aot/evolution.cjs ./eva.exe`、`node tests/aot/evolution-models.cjs ./eva.exe` 与 `node tests/aot/policy-models.cjs ./eva.exe`。这些工具使用 Node 内置模块，应用本身不依赖 Node。另见 [Android 原生接续测试](../tests/aot/evolution-android/README.md)，默认检查源码，设备执行需显式指定。
