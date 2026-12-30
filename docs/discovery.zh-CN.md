# 找出缺失状态，设计实验，组合模块

[English](discovery.md) · [基础合成](synthesis.zh-CN.md) · [切换与存档](evolution.zh-CN.md) · [Android 验收](../tests/aot/discovery-android/README.md)

同样的屏幕、同一个操作，为什么明天的结果会不同？EvaScript 5.0.0-preview.3 可以在旧模块的模拟副本上选操作、记录差异，推断新实现必须保留哪些字段。还可以把几个分别重建的程序交给整机契约，由编译器接入的求解器推断它们的顺序和状态列。

## 用空目录试一次

在 Windows x64 或 Linux x64 的可写目录中运行。将 `eva` 换成刚下载的编译器路径也可以。单个编译器已内置所需库、模板及两个示例。

```text
eva new Relay --template evolution
eva test Relay
eva run Relay/src/discover.eva
eva run Relay/src/connect.eva
eva build Relay
eva synth Relay/assets/school.json -o Relay/build/connected.eva
eva check Relay/build/connected.eva
```

[装箱线](../examples/continuity/line.eva)只显示已发货总数和时钟。正常情况下，显示屏与货架上的数字永远一样，所以两种解释都成立。允许在副本里把显示屏改动一格后，探测器选择相同订单做对照，排除了显示屏。它还发现了一个不会改变本轮发货量的字段。丢掉封装队列，下一轮的货架数就无法预测。

| 报告中的结果 | 如何复核 |
| --- | --- |
| `:reachable :ambiguous` | 禁止改动副本时，最小解释有 `[:display :sealing]` 和 `[:rack :sealing]` 两组 |
| `:hidden [:rack :sealing]` | `:rack` 的证据是下一步投影不同，`:sealing` 的证据是 `:successor`，它决定下一步的 `:rack` |
| 6 个模块 | 2 个公开量、2 个保留字段、回复和有序通知各有一个写入者。货架读旧封装队列，封装队列读输入 |
| 48 次探测、156 次历史比较 | 当前切点和 3 个独立起点各验证 3 + 9 + 27 条非空历史 |
| `:committed :line-v2 :effects []` | 切换时没有重复投递。之后发出 4、3、5 件，最后的通知编号为 `load-34` |

[学校](../examples/continuity/school.eva)分别从空样本重建培训与登记模块，再按登记、培训的顺序交给 `(compose parts)`。系统不知道哪个模块应该先运行，也不知道各自对应哪一列。第一次安排 0 人，两种接法仍有可能。第二次直接安排 2 人，因为它在候选程序中预演过，安排 1 人不会产生分歧。报告里的 `:reason :wire` 给出被区分的接法，`:order [1 0]` 表示先培训，再把合格人数交给登记模块。2 次主动查询后仍须验证完整的 39 条历史。

## 最小可运行契约

```eva
(fn counter [s x]
  (let [n (+ (get s :total) (get s :increment))]
    {:state (assoc s :total n :increment x :paint (+ 1 (get s :paint)))
     :reply n :effects []}))
(fn display [s] (get s :total))

(evolution meter
  (initial {:total 9 :increment 1 :paint 22})
  (current :old counter display)
  (rebuild :new :numeric [] 50000)
  (inputs [1 2 3]) (depth 3) (budget 1000)
  (discover 32)
  (preserve :total [before after] (= before after)))

(let [s (evolve-start meter) probe (evolve-probe s)
      r (evolve-rebuild s) d (get r :decision)]
  (print (get probe :status) (get probe :hidden))
  (print (get r :status) (get d :examined) (get r :effects)))
```

输入 1 或 2 后，计数器都显示 10。再给相同输入，结果分别是 11 和 12。相同的旧投影和输入无法唯一确定下一步。程序输出 `:observed [:increment]` 和 `:committed 39 []`，没有迁移装饰字段 `:paint`。

### 发现与干预

- 在 `rebuild` 中用 `:numeric` 或 `:actions`，给出空样本。加上 `(discover 32)` 就会自动组合写入者。`(discover 32 [:a :b])` 只允许考察列出的字段，空向量表示只用公开量。只想组合已知投影时可单用 `(compose)`。
- 旧状态须为映射。自动枚举时最多 128 个键，允许考察的整数键值对至多 16 个。键为冒号后跟 1 到 63 个 ASCII 字母、数字、下划线或连字符的关键字。字段按名称排序。缺失或在样本中不再是整数的字段不能作为解释。可见值是整数或固定长度的整数向量。整数范围为 −536870912 至 536870911。
- 主动探测和完整验证都会检查经过的每个后继状态，包括最后一步。如果状态不再是映射，或公开投影的形状变化，会以 `:invalid` 拒绝接管。查阅 `:state-shape` 证据中的 `:scenario` 和 `:history` 即可定位出错步骤，即使先前已找到唯一接法，也照常检查。
- 默认从可达状态选择输入。`(intervene [s] predicate)` 才允许在当前切点对单个可考察字段加一或减一。先检查声明的不变量，再要求公开投影完全一样。谓词必须返回布尔值。只有宿主确认这类模拟有意义时才开启。探测、验证及迁移回调都不能进行外部 I/O。
- 选择器寻找字段数最少的集合 H。在观测中，只要旧投影、H 和输入相同，下一投影、下一 H、回复和有序事件也必须相同。它针对违反条件的成对观测，分支尝试能区分两个前态的字段。每次求解的搜索与取证合计最多检查 100 万次约束，任一阶段未完成都会返回 `:unknown`。同样小的解释不止一个时返回 `:ambiguous`，没有解释时返回 `:conflict`。
- `evolve-probe` 只产生探测报告。`:observed` 表示在已测数据上有唯一最小解释。检查 `:probes` 里的起点、历史、对照和干预。`:separate` 比较两组候选字段，`:wire` 比较两条链。每条 `:evidence` 给出删掉该字段后无法解释的一对样本。`:left` 和 `:right` 从零计数，先排 `:probes`，再排验证中补回的 `:refinements`。`:successor` 的 `:predicts` 指出受影响的后继字段。

### 组合和接线

- `(compose)` 为每个状态坐标、回复和通知分别推导表达式。`:modules` 的 `:reads` 是旧状态列，`:inputs` 是数字输入列。所有模块都读同一份前态。任一输出无效，整步失败。
- `(compose programs)` 从 2 到 6 个已重建程序推断串行顺序和各自独占的状态列。每个程序用一次，接收一个整数。后续程序读取上一程序的整数回复。最后一段的回复是整机回复。事件按执行顺序合并，任一通知重号都不会投递半批结果。每段的 `:state` 是列号，`:from` 是 `:input` 或前一段编号。`:order` 使用供给数组的零基下标。内部连接有歧义时拒绝接管。
- `std/synthesis` 提供 `(assemble mode rows budget visible hidden)`、`(link programs rows budget visible hidden)`、`(describe program)`。每行是 `[完整前态 输入 完整后态 回复 通知]`。完整状态向量先放公开量，再按 `hidden` 的顺序放保留字段。公开标量用 `visible = 0`，否则填向量长度。含数字输入的特征总数至多 16。单个程序可用普通合成或组合写入者生成，接线仅接受数字模式。
- `step` 和 `wrap` 对组合程序接收完整向量，`view` 从带程序戳的状态中返回原来的公开量。`source` 输出独立模块，接收端可直接调用 `advance`、`view` 和 `accepts?`。把程序与存档一起看成敏感业务数据，放入可信存储。

完整的 `evolve-check` 回执和 `evolve-rebuild` 的 `:decision` 包含 `:snapshot`，即使接管失败，也可能保留原始状态、输入和通知账本。不要原样写入公共日志。分享结果时挑选状态、计数等必要字段。探测历史也含实际输入，分享前应检查其中的业务数据。

### 怎样读预算和拒绝结果

`:constraints` 统计多轮求解累计检查的字段约束次数，包含验证失败后补样重算的开销。`:peak-constraints` 是单轮最高次数，最多 100 万。生成成对约束表和调用旧模块另有各自的限制。

`discover` 的整数上限为 0 到 128，只计主动向旧实现询问的转换。字段候选有分歧时，优先选能区分它们的成对实验。给定程序库时，接线唯一即可停止探测。有两种接法可比时，每轮最多预演 64 个未问过的操作。额外模拟起点最多 16 个，独立通知账本从空开始。

`rebuild` 的预算控制表达式搜索或接线搜索。`:searched` 包含 `:planning` 中的试接线与预演开销。接线搜索每尝试一个阶段的一行计一次，预演按两条完整链计费。候选对全部样本的最终回放另外执行。`budget` 单独限制验证历史数，`:examined` 累加各轮验证。验证器直接复用失败的边，重新选字段和重建模块，最多 128 行、32 轮。提交会在原会话上重新运行检查。先单独调用 `evolve-probe` 也会独立耗费一次探测预算。

`evolve-rebuild` 成功后使用返回的 `:session`。失败、预算不足、结果被改动或审批已过期，原会话和通知账本都保留。发现出的字段需要在每个验证前缀上与旧实现一致。有限历史可能遗漏更远的状态、未声明的输入或新的初始世界。宿主仍须约束真实输入并负责持久化和外部投递。

### 复现难以察觉的变化

[三模块回归](../tests/aot/discovery-chain.cjs)把两个延迟状态藏在单个公开总数后面。某个错误组合在前 6 次探测中表现正常，验证到 `[8 1]` 时，公开总数、回复和通知仍然相同，只有下一步的私有状态不同。检查器沿 `:successor` 反例拒绝这次接管。可在 SDK 根目录用 Node 运行 `node tests/aot/discovery-chain.cjs ./eva.exe`。

### 离线数据

[学校记录](../examples/continuity/school.json)符合[组合输入格式](schemas/composition-v1.json)。`cases` 记录整机转换，`components` 中每组记录单独训练一个组件。省略 `components` 时直接合成多个写入者。命令只处理给定数据，不会探测正在运行的进程。输出 `ready` 表示拟合完成，切换还需通过实时契约。每次使用已有可写目录中的新文件名。目录不可写或不存在时会收到 `output_unavailable`，目标已存在时会收到 `new_file_required`。
