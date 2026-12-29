# 运费变更验收

本页演示普通行为比较。如果提交者也能改动规则或测试输入，请看 [v1.7 验收保护与反例重放](../shipping-guard/README.md)。

**需求只有一句。会员满 40 元包邮，普通用户仍然满 50 元包邮。** 之前两类用户都满 50 元包邮，其余订单付 8 元运费。

[候选实现](proposal.eva)刻意模拟 AI 可能写出的两处错误。它把普通用户的门槛也降到了 40 元，又把会员条件写成了严格大于 40 元。演示用合成订单，错误实现仅用于验收和本机测试。正常启动的[运费服务](../server/main.eva)始终调用[已验证的计价策略](../server/policy.eva)。

## 先看 40 元的两笔订单

在 Windows x64 上按[快速入门](../../README.zh-CN.md)构建 `eva.exe`，从仓库根目录运行。

```powershell
.\eva.exe run examples/shipping-review/demo.eva
```

在窗口里切换「错误候选」和「修正版本」。用左右方向键改金额，空格切换版本。「下一处失败」按金额跳转，保留当前请求方法。可以切到 POST 查看同一笔订单的另一条记录。

| 用户 | 原运费 | 错误版实收 | 按需求应收 | 引擎判定 |
| --- | ---: | ---: | ---: | --- |
| 普通用户 | 8 元 | 0 元 | 8 元 | 改错了原本正确的规则，少收 8 元 |
| 会员 | 8 元 | 8 元 | 0 元 | 漏改了恰好达到门槛的订单，多收 8 元 |

**为什么要同时运行三份逻辑？** 对会员这笔订单，比较旧版和候选版只会看到 `8 → 8`。独立验收规则给出的期望是 0，才让这笔遗漏显现出来。

## 用命令行复查

```powershell
.\eva.exe review examples/shipping-review/api-regression.eva
$LASTEXITCODE
.\eva.exe review examples/shipping-review/api.eva
$LASTEXITCODE
```

第一条验收预期退出 1，第二条预期退出 0。两次运行使用同一份[旧行为](baseline.eva)、[输入集合](cases.eva)和[验收规则](spec.eva)。只替换交给 [GET 与 POST 路由](../server/routes.eva)的计价函数。

| 每次验收 404 个响应 | 保持原样 | 按要求改变 | 意外改变 | 应改未改 | 改成错误值 | 违规合计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [错误候选](api-regression.eva) | 364 | 18 | 20 | 2 | 0 | 22 |
| [修正版本](api.eva) | 384 | 20 | 0 | 0 | 0 | 0 |

金额取 0 至 100 的整数，乘以两种身份得到 202 种订单。每种订单各走一次 GET 和 POST，所以错误版的 22 个失败响应对应 11 种订单。普通用户 40 至 49 元共 10 种，会员恰好 40 元共 1 种。两个错误分别从 `#160` 和 `#162` 开始，序号从 0 计算。

检查覆盖 HTTP 状态码和完整报价对象，包含金额、会员标记、运费、总价和币种。验收会经过真实的路由、查询参数解析和 JSON 解码，在进程内执行，无需启动常驻服务。

## 让 AI 读取反例

```powershell
$report = .\eva.exe review examples/shipping-review/api-regression.eva --json --all | ConvertFrom-Json
$report.rows | Where-Object { $_.kind -in 'unexpected', 'missed', 'wrong' } |
  Select-Object index, rule, input, kind,
    @{n='before';e={$_.before.body.shipping}},
    @{n='actual';e={$_.actual.body.shipping}},
    @{n='expected';e={$_.expected.body.shipping}}
```

`--json` 默认省略正确且未变化的记录。`--all` 保留每一笔，输入依次是请求方法、订单金额和会员标记。自动化调用方应读取[退出码和报告契约](../../docs/review.md)。只有 `pass` 才能通过，业务问题和未完成的检查都需要单独处理。v1.6 给出证据，两个版本都已事先准备好，切换按钮不会改写代码。

## 单独重现每类问题

运行 `.\eva.exe review examples/shipping-review/unexpected.eva`，也可以换用下表其他入口。这里每行只比较运费，统计单位是订单。

| 入口 | 候选行为 | 202 种订单的验收结果 |
| --- | --- | --- |
| [unexpected.eva](unexpected.eva) | 会员和普通用户都满 40 元包邮 | 普通用户 10 笔改错 |
| [missed.eva](missed.eva) | 会员金额必须大于 40 元 | 会员 1 笔漏改 |
| [unchanged.eva](unchanged.eva) | 完全保留旧行为 | 0 笔改变，10 笔漏改 |
| [wrong-value.eva](wrong-value.eva) | 本应免邮的会员改收 4 元 | 10 笔改成错误值 |
| [question.eva](question.eva) | 尚未确认会员正好 40 元能否免邮 | 201 笔已判定，1 笔待确认 |
| [main.eva](main.eva) | 采用现有服务的正确策略 | 10 笔按要求改变，192 笔保持原样 |

## 打包与独立复核

```powershell
.\eva.exe run --tools tools/build.eva -- examples/shipping-review/demo.eva bin/v3.6.0-preview.1/EvaReview
.\eva.exe run --tools tools/verify.eva -- bin/v3.6.0-preview.1 EvaReview
node tests/aot/review.cjs eva.exe
node tests/aot/review-ui.cjs bin/v3.6.0-preview.1
```

前两条使用 EvaScript 构建并核对桌面 EXE、WASM、离线 HTML 和 ZIP。界面由 [EvaUI](../../evaui/ui.eva) 绘制，[数据模型](model.eva)在启动时运行两次 `review/check`，界面直接读取两份结果。

后两条是可选的独立测试。网络测试为两个版本各启一个临时回环服务，通过真实套接字逐笔核对 808 次响应，结束后退出。界面测试将 808 条报价与 CLI 报告逐项比对，并在 Windows 和 WebAssembly 上重放相同的按键。

本例只验证指定范围内的有效订单。对于分币金额、税费、异常输入或新的会员等级，需要另行声明规则和输入。验收规则和输入集合仍须由人独立复核。
