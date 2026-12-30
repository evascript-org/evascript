# 从行为契约重建模块

[English](synthesis.md) · [接管与存档](evolution.zh-CN.md) · [库存模块](../examples/continuity/reservations.eva) · [五条观测](../examples/continuity/reservations.json)

在 `5.0.0-preview.3` 中，可以只写正在工作的模块、要保留的行为和探索范围。编译器遇到 `rebuild` 时接入本地合成器。程序在当前状态推导候选，从失败路径补充观测，检查通过后切换到新会话。整个过程不需要模型服务、网络、插件或手写迁移函数。

如果公开投影遗漏了关键状态，或者需要让几个已重建的程序协作，请参阅[主动探测与自动组合](discovery.zh-CN.md)。下面的库存示例使用普通 `rebuild`，所需信息都在公开投影中。

## 跑一次库存接管

用 Windows 或 Linux x64 预览版在可写目录中运行。也可以把 `eva` 换成编译器的绝对路径。

```text
eva new Depot --template evolution
cd Depot
eva build
eva test
eva run src/rebuild.eva
eva synth assets/reservations.json -o build/recovered.eva
eva check build/recovered.eva
```

`src/rebuild.eva` 演示在线重建，不读取 JSON。库存从 10 件开始，先接一单 2 件，当前余量为 8，最后一张收据编号为 41。此时还没有候选。契约把旧版的映射投影成 `[余量 编号]`，合成器从空样本开始。

| 轮次 | 导致修正的订单 | 原因 |
| --- | --- | --- |
| 1 | `[3]` | 旧库存余量为 5，候选给出 7 |
| 2 | `[1 1]` | 两次发出同一张 42 号收据 |
| 3 | `[3 1]` | 第 2 张收据应为 43，候选给出 45 |
| 4 | `[5 5]` | 最后一单只能预留 3 件，候选答复 5 |
| 5 | 全部通过 | 3 个起点各检查 39 条非空历史 |

最终表达式将余量限制在零以上，用库存和订单量的较小值回复，并把编号加一。共用了 5 条观测、142 次历史比较，其中最终一轮 117 次。提交时不发送通知。新会话连续收到两单 5 件，实际预留 5 件和 3 件，产生 42 号和 43 号收据。测试中的模拟通知不会交给用户。

`eva synth` 是另一条入口。它仅从文件里的观测生成独立源码。在本例中，两条路径生成同一份模块。命令只接受新建的 `.eva` 文件，重复执行要换一个输出名。

合成失败时，`eva synth` 报告冲突行号或出错的输出位置，构建日志中不会回显状态、输入或分支值。进程内诊断可能包含这些数据。完整审核回执和生成的模块应保存在可信位置。

## 在程序里重建

```eva
(fn move [s x]
  (let [v (+ (get s :balance) (* 2 x))]
    {:state {:balance v} :reply v :effects []}))
(fn balance [s] (get s :balance))

(evolution ledger
  (initial {:balance 8})
  (current :v1 move balance)
  (rebuild :v2 :numeric [] 50000)
  (scenarios [{:balance 0} {:balance 35}])
  (inputs [1 2]) (depth 3) (budget 500)
  (preserve :amount [before after] (= before after))
  (handoff :accounts [s] (= (type s) :map)))

(let [live (evolve-start ledger) result (evolve-rebuild live)]
  (if (= (get result :status) :committed)
    (print (get (evolve-step (get result :session) 2) :reply))
    (print (get (get result :decision) :witness))))
```

- `(rebuild :新版本 :模式 样本向量 搜索预算)` 替代全部 `candidate` 子句。每份契约只能有一个重建目标，版本标签不能重复。样本为空时，旧实现通过第一条允许的输入产生起始观测。随后只有失败路径的最后一步会作为新样本。合成器没有旧实现回调。
- 可选的 `(scenarios [旧状态 ...])` 增加至多 16 个独立起点。每个场景从自己的旧状态和空通知账本开始，使用相同的输入、深度与保留规则。场景 0 是当前会话。只有它的迁移状态和已发通知进入接管结果。`evolve-observe` 追加的要求也只针对该会话。
- 当前切点以及每一步都要求投影严格相等，所有 `preserve` 规则仍须返回真。回复、通知顺序、事件字段顺序和值都必须一致。投影如果遗漏会改变未来行为的字段，给定同一投影和输入就可能出现两种结果，重建会报告冲突。补全投影后再试。
- `evolve-rebuild` 在同一个不可变会话上检查并复核。成功时使用返回的 `:session`，`:program` 是可导出的数据，`:effects` 为空。失败保留原会话。`evolve-check` 加 `evolve-commit` 允许先读报告再提交。多人补充条件仍走 `evolve-observe`、`evolve-merge` 和 `evolve-accept`。其他会话、旧进度或被修改的回执都不能授权。
- `:decision` 记录 `:rounds`、`:examples`、`:searched`、`:examined`、`:scenarios` 和按轮排列的 `:refinements`。最后一个计数只含附加场景。每次独立复核都重新计算自己的预算。失败时查看 `:witness` 的 `:kind`、`:history` 及适用的 `:scenario`。

## 支持的行为

一条观测为 `[旧投影 输入 新投影 回复 通知向量]`。契约文件使用 [synthesis/v1](schemas/synthesis-v1.json)，只含 `schema`、`mode`、`budget`、`cases` 四项。JSON 只传数据，字符串不会作为 Eva 表达式执行。文件上限 1 MiB，至少一行，最多 128 行。文件里的数字必须按十进制精确表示整数，例如 `20e-1` 表示 2，`1e-324` 不能因浮点舍入而当成 0。相同记录可重复，冲突记录会返回从 0 开始的两个行号。

| 模式 | 生成规则 | 适用范围 |
| --- | --- | --- |
| `:numeric` | 同时从状态和输入推导公式 | 两者各为整数或固定长度整数向量，总特征不超过 16 |
| `:actions` | 按精确动作分支，在分支内从状态推导公式 | 数值状态，离散输入，未见动作返回 `nil` |
| `:machine` | 为每个已观测的状态和输入对生成精确守卫与常量输出 | 有限转换表，未覆盖的转换返回 `nil` |

整数及运算中间结果须在 −536870912 到 536870911 之间。整数向量长度为 1 至 16。离散值还可用布尔值、不含控制字符的短文本，或在 Eva 内使用简单关键字。文本最长 128 个 UTF-8 字节。回复和通知值还允许 `nil`。每步最多 8 条通知，每条使用 `{:id "receipt-41" :value 2}`。同一分支的通知条数及每个位置的字段顺序必须固定。ID 可以固定，也可以是固定前缀加可推导的无前导零十进制数。空 ID、重复 ID、越界或错误维度都不能作为有效步骤提交。

搜索使用常量、变量、加减、乘法和最小最大值，也尝试稀疏仿射式。不会执行候选文本。表达式尝试次数在各分支、字段和轮次间共享。历史比较预算在各轮和各起点间共享。两种预算各为 0 至 1000000 的整数，最多拟合 32 轮，累计最多 128 条观测。无法在这些界限内完成时，`:unknown` 表示证据不足。`:conflict` 表示观测冲突或要求不满足，`:invalid` 指向不合法的数据或旧行为。

## 把新实现带到另一个进程

`(import "std/synthesis" :as sy)` 提供 `sy/fit`、`sy/step`、`sy/wrap`、`sy/advance`、`sy/view`、`sy/accepts?` 和 `sy/source`。`(sy/bind p)` 校验一次封闭程序，为频繁调用返回同名的五个运行方法。`(sy/source p)` 输出直接执行这些运算的普通 Eva 源码。独立编译的接收方只需导入生成模块并声明如下接管口。

```text
(import "./recovered.eva" :as g)
(evolution receiver
  (current :stock-v2 g/advance g/view)
  (handoff :depot [state] (g/accepts? state)))
```

发送方在提交后使用 `evolve-save`，接收方用 `evolve-resume`。迁移状态包括完整的规范化程序数据和可见状态，同版本不同程序也会被拒绝。保存与恢复继续使用 EVS1 的大小和类型限制。文件包含业务数据，需要可信存储。宿主负责单写入、保存最新快照、限制真实输入和幂等投递。参见[跨进程测试](../tests/aot/synthesis.cjs)与[原生 Android 测试](../tests/aot/synthesis-android/README.md)。

**验收只覆盖声明的起点与有限历史。** 多个公式可能同时符合样本。`fit` 或 `eva synth` 返回 `ready` 只说明样本回放成功。即使会话已经提交，数值公式在其他输入上仍可能推错。请先用能区分规则的独立起点和留出轨迹验证，应用自行决定何时将返回的新会话投入使用。
