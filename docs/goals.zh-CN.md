# 从目标生成、验证和修复决策程序

[English](goals.md) · [工程命令](projects.zh-CN.md) · [由历史行为重建](synthesis.zh-CN.md) · [状态接管](evolution.zh-CN.md)

EvaScript 5.0.0-preview.4 可以只凭整数范围、约束和偏好，写出一段可独立编译的决策函数。全程在本机完成，无需联网、模型密钥、旧代码或人工标注的答案。这里的中文和英文都是有固定语法的规则。开发者仍然负责定义正确的目标，选择何时把结果用于真实业务。

## 从一张发货单开始

[中文规则文件](../examples/continuity/dispatch.zh-CN.goal)只规定什么叫正确发货。每个输入和输出都是一个闭区间，顺序就是调用时的参数顺序。

```text
目标 发货
输入 库存 0..8
输入 需求 0..8
输出 发货量 0..8
输出 剩余 0..8
约束 不超库存：发货量 ≤ 库存
约束 按需：发货量 ≤ 需求
约束 守恒：发货量 + 剩余 = 库存
最大化 发货量
预算 500000
```

在可写目录中用新版编译器创建工程。未配置 PATH 时，可将 `eva` 换成编译器的绝对路径。Windows 也可以直接从下载目录执行 `.\eva.exe new Orders --template goal`。

```text
eva new Orders --template goal
cd Orders
eva test
eva build
eva goal assets/dispatch.zh-CN.goal --run "[5,3]"
eva goal assets/dispatch.zh-CN.goal --check build/goal/decision.eva
eva pack
```

工程默认读[英文规则](../examples/continuity/dispatch.goal)。把 `app.json` 中的 `goal` 改成 `assets/dispatch.zh-CN.goal` 就能直接修改中文版本。每个工程可选一个位于 `assets/` 下的相对路径。界面或业务代码从 `src/` 导入 `../build/goal/decision.eva`，调用导出的 `decide`。这个项目支持 Windows 和 Linux 原生打包。

库存 5、需求 3，得到 `[3,2]`，即发出 3 件、剩下 2 件。预览版用 3 轮、5 个自动选择的样本学到了两个表达式，分别取库存和需求的较小值，以及库存减需求与零的较大值。样本只用于搜索。验证器独立检查了 81 个输入和每个输入的 81 个候选输出，共 6,561 对。

把“最大化 发货量”改成“最小化 发货量”，再执行 `eva build`。旧程序在库存和需求都为 1 时出错，它满足全部约束，仍然多发了 1 件。工程命令依据这样的反例修复旧程序。同一张 `[5,3]` 的订单现在得到 `[0,5]`。恢复原偏好即可再切回。

`build`、`test`、`pack` 都会先验证当前规则。已有决策若仍正确就无需搜索。改动后的决策先写入临时文件，通过求解和完整验证才安装到 `build/goal/decision.eva`。目标无解、并列、预算不足或已有模块被手动修改时，工程命令会在编译应用前停止。业务测试在目标验证之后运行。目标通过不保证其余业务测试也通过。保留 `src/`、`tests/` 和规则文件，提交时排除 `build/`。改变输入输出列数时，需要同步改调用方和测试，并从空的生成目录重建。

## 观察一个现有程序

两个队列共享 4 个处理时隙。先让未处理请求数的平方和最小，若成本相同，再优先处理交互请求。现有实现为 `[2,3]` 分配了 `[1,3]`。这个分配没有超额，首要成本也已最优。分配 `[2,2]` 的成本同为 1，并且能多服务一个交互请求。

```eva
(import "std/goal" :as g)

(goal capacity
  (inputs [interactive 0 4] [batch 0 4])
  (outputs [online 0 4] [offline 0 4])
  (require :pool (<= (+ online offline) 4))
  (require :live (<= online interactive))
  (require :batch (<= offline batch))
  (minimize (+ (* (- interactive online) (- interactive online))
               (* (- batch offline) (- batch offline))))
  (maximize online))

(let [r (g/observe capacity [2 3] [1 3])]
  (print (get r :detected))
  (if (= (get r :status) :ready)
    (print (g/decide (get r :program) [4 1]))
    (print (get r :witness))))
```

运行 `eva run examples/continuity/capacity.eva` 可查看[完整程序](../examples/continuity/capacity.eva)。验证器报告第二个目标不符，把这次错误作为首个反例，检查全部 25 个输入、625 对组合，交付修复后的实现。下一个请求 `[4,1]` 得到 `[4,0]`。遇到域外输入时 `decide` 返回 `nil`。

将观察放在实际扣库存、写存档或发出消息**之前**。调用方只执行获准的决策一次。单次观察正确时，`:observed` 只认可这一次输出，不能据此批准整个旧系统。观察到错误或缺少答案时，只有新实现通过全域验证才返回 `:ready`、`:program` 和本次 `:decision`。拒绝时保留自己的旧版本，暂停受影响的动作。此接口不会执行传入的应用代码、写业务数据或撤销已经发生的外部操作。

## 独立命令

下面的命令在刚才的工程内运行，使用未改动的英文规则。输出路径必须是已有目录中的新 `.eva` 文件。

```text
eva goal assets/dispatch.goal --explain
eva goal assets/dispatch.goal -o build/first.eva
eva goal assets/dispatch.goal --observe "[3,2]" "[1,2]" -o build/fixed.eva
eva goal assets/dispatch.goal --check build/fixed.eva
eva goal assets/dispatch.goal --repair build/fixed.eva -o build/rechecked.eva
```

| 操作 | 行为 |
|---|---|
| `eva goal file.goal` | 求解并输出 JSON 回执，不写文件。 |
| `-o new.eva` | 导出可直接导入的独立模块，运行时无需求解器。 |
| `--run "[5,3]"` | 求解、全域验证并计算一次决策。向量使用 JSON 十进制整数。 |
| `--check old.eva` | 完整复查生成模块，报告首个差异，不搜索。 |
| `--repair old.eva -o fixed.eva` | 保留能通过验证的列，重新求解需要改动的列。旧文件不变。 |
| `--observe "[3,2]" "[1,2]" [-o fixed.eva]` | 检查来自任意系统的一个拟议结果。缺失时用 `null`。单点通过不写文件，修复成功才导出。 |
| 末尾加 `--explain` | 加入学习反馈和程序数据。回执和反例可能含业务输入，分享前先检查。 |

命令返回 `evascript.goal-result/v1`。成功或单次观察通过时退出码为 0，规则、验证、输入或输出失败时为 3。`--check` 和 `--repair` 只接受该格式生成的完整模块。读取时先还原文件头的受限表达式数据，再重新生成整个源码并逐字节比较，连换行都必须一致。文件不会被当成脚本执行。这项检查验证格式，正确性仍须对当前目标单独验证。

## 如何写规则

| 文字写法 | EvaScript 声明 | 含义 |
|---|---|---|
| `目标 计划` / `goal plan` | `(goal plan ...)` | 标题可选。命名声明放在模块顶层，匿名形式可在表达式中使用。 |
| `输入 a -2..8` / `input a -2..8` | `(inputs [a -2 8] ...)` | 按声明顺序给出输入。 |
| `输出 x 0..8` / `output x 0..8` | `(outputs [x 0 8] ...)` | 输出既是待求变量，也是决策向量中对应的列。 |
| `前提 有效：a >= 0` / `assume valid: a >= 0` | `(assume :valid (>= a 0))` | 只能引用输入。不成立的输入不属于验证范围。 |
| `约束 限额：x <= a` / `require cap: x <= a` | `(require :cap (<= x a))` | 所有有效输入都必须有满足约束的输出。 |
| `最小化 a - x` / `minimize a - x` | `(minimize (- a x))` | 先比较前面的目标，只有相同时才比较下一项。 |
| `最大化 x` / `maximize x` | `(maximize x)` | 无优化目标时，约束必须唯一确定输出。 |
| `预算 500000` / `budget 500000` | `(budget 500000)` | 所有学习轮次共用的候选搜索预算。 |
| `上限 10000` / `limit 10000` | `(limit 10000)` | 允许验证的输入输出组合数。 |

文字文件用 UTF-8，每行一个声明，`#` 到行末为注释。标识符使用常用汉字、英文字母、数字和下划线，不能以数字开头。前提和约束共用唯一标签。变量名不可重复。逻辑词与相邻变量用空格分隔。

* 整数运算支持 `+`、`-`、`*`、`min(a,b)`、`max(a,b)` 和 `if(p,a,b)`。可用 `较小`、`较大`、`如果`。负整数字面量直接带负号。
* 比较可用 `=`、`!=`、`<`、`<=`、`>`、`>=`，以及文字文件的 `==`、`≤`、`≥`、`≠`。逻辑可用 `and or not` 或 `且 或 非`。乘法先于加减，然后比较、取反、与、或。复杂条件建议加括号。逻辑和条件表达式按需取值。
* `.eva` 使用前缀形式和英文运算符。二元运算每次接受两个参数。规则内不能调用自定义函数、执行 I/O 或展开任意宏。语义错误由编译器报 `E_GOAL`。文字规则错误返回 `syntax` 和行号，0 表示整份文件的问题。

## 验证范围和失败处理

输入和输出分别为 1 至 8 列，各自最多 4,096 种组合，两个完整域的乘积最多 1,000,000。区间两端均包含在内。所有数值及参与求值的中间结果必须在 −536,870,912 至 536,870,911 之间。前提和约束总数最多 32 条，目标最多 8 个。每个表达式最多 127 个节点，根以下最多 16 层。两项预算分别默认为 1,000,000，可设为 0 至 1,000,000。文字文件最多 32,768 字节、128 行，每行最多 1,024 个字符、256 个词法单元。

验证器独立枚举允许的输出，要求每个有效输入有唯一最优解。学习器只收到选出的反例，搜索整数表达式、界限、整除和受限分支。每列最多两个条件分支，最多 64 轮、128 条反馈。程序中不保存决策表。只有目标定义的有限范围经过验证，这份结果无法说明目标是否完整，也不保证所有可解任务都能在候选语言和预算内找到实现。

| 回执 | 应对方式 |
|---|---|
| `ready` | 全域通过。用 `examined`、`evaluated`、`searched`、`rounds` 和 `examples` 区分输入数、组合数、搜索消耗、轮次和学习样本数。 |
| `observed` | 仅当前决策通过，无替代程序。 |
| `ambiguous` | 比较 `first` 与 `second`，补充真实的平局偏好。 |
| `conflict` | `infeasible` 给出无解输入，`blockedBy` 按首条失败规则统计输出数。旧实现错误则报告 `constraint`、`objective`、`output` 或域不匹配。 |
| `unknown` | 核对验证上限、搜索预算与可表达性，禁止接管。 |
| `invalid` / `incomplete` | 核对规则、算术范围、已有模块和文件路径。无有效输入也会被拒绝。 |

`std/goal` 提供 `parse`、`valid?`、`solve`、`check`、`repair`、`maintain`、`observe`、`program?`、`decide`、`source`、`checked-source` 和 `restore`。详见[标准库](library.md#stdgoal)。`maintain` 在发布一次决策前检查全域，`decide` 则适合反复调用已经验证好的实现。
