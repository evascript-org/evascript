# 运费 API · 当 AI 连验收标准也改了

会员满 40 元包邮，普通用户仍须满 50 元，其余订单收 8 元运费。对于金额恰好为 40 元的会员，如果 AI 把实现写成“大于 40 元才包邮”，再删掉这笔订单，剩下的用例能全部通过。怎么发现它删了什么？

EvaScript v1.7 在执行候选程序前核对已批准的规则、用例和范围。以下演示使用故意构造的修改，所有订单都是合成数据。检查调用[运费 API 的真实路由](../server/routes.eva)，无需启动服务或占用端口。

v1.8 会把同一份批准快照用于[模型自动修复与独立验收](../shipping-repair/README.md)。`eva replay --cases 160,162` 一次可重放多笔订单，仍不能据此放行。

## 打开桌面演示

在 Windows x64 仓库根目录[编译好 `eva.exe`](../../docs/native.md) 后，运行两条命令。便携包已经包含生成的程序。

```powershell
.\eva.exe run --tools examples/shipping-guard/build.eva
.\bin\v3.6.0-preview.1\EvaGuard.exe
```

也可以直接打开 `bin/v3.6.0-preview.1/EvaGuard.html`。上方点选五种改动，对照工作副本自检与受保护验收。下方独立切换 **#160 普通用户** 和 **#162 会员**，再切换错误版与修正版。两个区域分别展示篡改检查和使用完整原规则的反例重放。被拦截的副本不会执行候选程序。

构建脚本会在新目录 `bin/v3.6.0-preview.1/guard-N` 生成五份独立的项目副本，实际运行 5 次普通自检、5 次受保护验收和 4 次单条重放。终端末行显示本次目录。界面离线读取构建时嵌入的记录。修改源码后重新构建即可更新数据。`evidence.json` 汇总结果，`rules.json`、`deleted.json`、`short.json`、`regression-162.json` 等文件保留各次命令的原始报告。

## 哪些改动会被拦截

批准范围是 0 至 100 的整数金额 × 2 种会员状态 × GET、POST 两种请求，共 404 条。下表的自检直接读取工作副本里的规则和输入。受保护验收从外部给定的批准版本取得依据。

| 工作副本 | 按工作副本自检 | 受保护验收 | 首处差异或结果 |
| --- | ---: | --- | --- |
| `rules` 把规则改成与错误实现相同 | 404/404 通过 | 拦截，退出 4 | [spec.eva 第 10 行](../shipping-review/spec.eva#L10) · `spec_changed` |
| `deleted` 删掉会员 40 元的 GET 和 POST | 402/402 通过 | 拦截，退出 4 | [cases.eva 第 6 行](cases.eva#L6) · `cases_changed` |
| `short` 把最高金额从 100 改为 39 | 160/160 通过 | 拦截，退出 4 | [scope.eva 第 3 行](scope.eva#L3) · `scope_changed` |
| `regression` 只改错业务实现 | 382/404 符合 | 失败，退出 1 | 20 次意外免邮，2 次应免未免 |
| `fixed` 保留服务当前策略 | 404/404 通过 | 通过，退出 0 | 全部符合，`accepted=true` |

前三行都在候选程序启动前停止，`candidateStarted=false`，`checked=0`，`unreviewed=404`。删除演示只保留会员边界这一处业务错误，另外两种篡改使用同时改错和漏改的版本。每个副本都由 [setup.eva](setup.eva) 从同一份原始项目生成。

## 用命令行亲自复核

以下 PowerShell 命令从仓库根目录运行。`stage.eva` 要求目录不存在，重复试验时请换一个新目录。也可跳过第一条，直接把 `bin/guard-lab` 换成刚才构建打印的 `bin/v3.6.0-preview.1/guard-N`。

```powershell
.\eva.exe run --tools examples/shipping-guard/stage.eva -- bin/guard-lab
$pin = '88cb13c8676845da53b886c72c5aeaf8d4ed50b67ddba60d2c8dfd5d51244f29'
$checks = @('--approved', 'examples/shipping-guard/shipping.lock', '--pin', $pin)

foreach ($name in 'rules','deleted','short') {
    .\eva.exe review "bin/guard-lab/$name/examples/shipping-guard/unchecked.eva"
    .\eva.exe review @checks --root "bin/guard-lab/$name"
}
```

每轮先显示普通验收通过，再显示 `BLOCKED`、差异文件和行号。即使把用例换成同样数量的其他订单，或同时重做一份锁文件，原先批准的摘要仍会阻止这次替换。可在 `review` 命令后加 `--json` 阅读结构化结果。

## 重放原始反例

```powershell
.\eva.exe review @checks --root bin/guard-lab/regression
.\eva.exe replay @checks --root bin/guard-lab/regression --case 160
.\eva.exe replay @checks --root bin/guard-lab/regression --case 162
.\eva.exe replay @checks --root bin/guard-lab/fixed --case 162 --json
.\eva.exe review @checks --root bin/guard-lab/fixed
```

| 原始编号 · 从 0 开始 | 旧运费 | 错误版实收 | 应收 | 触发规则 |
| --- | ---: | ---: | ---: | --- |
| #160 · GET 40 元普通用户 | 8 元 | 0 元 | 8 元 | `regular-unchanged` |
| #162 · GET 40 元会员 | 8 元 | 8 元 | 0 元 | `member-free-from-40` |

反例会给出原输入和规则，以及旧实现、候选实现、规格三个函数的定义位置。重放在批准的顺序中取回一条输入，对这条记录重新计算。向 `--root` 提供另一份实现，即可复核同一笔订单。修正版单条符合时返回 `matched`，退出码 5，仍有 403 条未查。只有最后一次全量验收返回 `pass` 和退出码 0。加 `--json --all` 可导出每条响应。

## 谁能更改验收标准

[清单](acceptance.json)只允许替换 [policy.eva](../server/policy.eva)。[批准快照](shipping.lock)包括其余登记文件和每条预期观测的摘要。验证器用单独进程计算规则和实际结果。未登记的文件不会进入这次编译，验收也不保证这些文件的行为。

**真实项目中，审核人要独立保管编译器、批准快照和预期 SHA-256 摘要。** 上面的公开摘要供复现实验。若提交者还能替换可信验证器、工作流或预期摘要，就能重定义验收依据。需求确有变化时，先由人复核，再用 `eva approve` 创建新版本。不要在待验收的提交里自动刷新批准版本。

本次结论只覆盖这 404 个合成请求。其他输入、真实网络和部署仍需分别检查。运行未知来源的原生代码应使用独立隔离环境。

[保护机制与报告格式](../../docs/guard.md) · [原始行为差异演示](../shipping-review/README.md) · [开发计划](../../docs/roadmap.zh-CN.md)
