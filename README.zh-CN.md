# EvaScript

**AI 编写 EvaScript，人通过可视化理解程序。**

[English](README.md) · [编译与运行](docs/native.md) · [并行任务](docs/parallel.md) · [HTTP 与 JSON](docs/http.md) · [MIT 许可](LICENSE)

EvaScript 是一门采用 Lisp 风格语法的自举语言，支持用示例和约束验证业务规则。它可以编译到 Windows x64 和 WebAssembly，并提供实验性的 Linux x86-64 目标。

## 我们的愿景

我们希望把 EvaScript 做成一门适合 AI 编写、方便人理解的高性能通用语言。你或你正在使用的编程助手直接编写 `.eva` 程序。EvaScript 负责原生编译和独立验收，EvaView 帮你核对程序行为。需求有歧义时如何取舍、哪些改动可以上线，最终由人决定。

[v2.1 到 v3.0 的开发计划](docs/roadmap-v3.zh-CN.md)以语言能力和可视化为主线。日常编程和审查无需另外接入模型。

## v2.3 · 单步看懂预约为什么差一分钟就要付费

先按[源码构建步骤](#从源码开始)生成编译器和查看器。在仓库根目录执行以下命令，第一条打开两份合成预约的对照回放，第二条让原生程序停在[取消策略的第 15 行](examples/booking/policy.eva#L15)。业务代码无需手动标注。

```powershell
.\EvaView.exe --folder examples/booking --graph debug --case 2 --step 24 --compare 1
.\eva.exe debug --at policy.eva:15 examples/booking/main.eva
```

| 案例 | 输入 | 结果 |
| --- | --- | --- |
| 1 | 会员提前 719 分钟取消 | 比免费门槛少一分钟，需要付费 |
| 2 | 会员提前 720 分钟取消 | 恰好达到门槛，可以免费取消 |
| 7 | 提前分钟写成了文本 `"720"` | 输入校验返回 `Err`，未计算费用 |
| 10 | 用户已签到 | 输入校验通过，业务规则拒绝取消 |

在「实时调试」中按 **→**，变量列表会新增 `free = false`。点「继续执行」停在下一笔预约的相同判断，`720 >= 720` 得到 `true`。按 **←** 回看，**F10** 跳过调用，**F12** 查看这一步的源码。打开文件夹只会读取本地记录。

[预约演示](examples/booking/README.md)解释如何追到失败的分支。[调试指南](docs/debug.md)介绍通用脚本录制、容量和隐私限制。[记录与结果类型](docs/records.md)解释字段声明与输入校验。

## 用 EvaView 2.3 打开项目

在 Windows 上构建后，打开任意 EvaScript 项目目录，即可查看**项目结构图、模块依赖图、函数调用图**。分析在本机完成，浏览时不执行项目代码。

```powershell
.\eva.exe --view examples/calculator
.\EvaView.exe --folder examples/fluxdrop --graph calls --focus game.eva::play
.\eva.exe inspect examples/calculator --json
```

在计算器里选中 `model.eva` 的 `evaluate`，沿箭头追到 `arithmetic.eva` 的 `calculate`。在 FluxDrop 里选中 `play`，可以看到移动、旋转、落底等六个去向。点行号查看调用位置，按 Ctrl+5 返回图中。静态关系表示可能的调用，回调引用、未知目标和目录外依赖会单独标明。详见[操作指南](examples/viewer/README.md)和[索引格式与限制](docs/project-index.md)。

## 审查业务变更

**EvaScript v2.0 可以在运费和售后两个项目中，按业务结果决定是否部署。** 一笔订单已退 25 元，客服又申请退 49.99 元。DeepSeek 首个可运行版本只看本次金额，错误放行了。客服每单累计退款超过 50 元需要主管处理。EvaScript 找到 7 个这样的漏改，模型修复后 680 项验收全部通过。

编译 `eva.exe` 后，在仓库根目录运行下面的命令。它重放公开的模型记录，不需要账号，也不下载模型。

```powershell
.\eva.exe run --tools tools/release.eva -- demo returns auto recorded
```

在 EvaView 选择“逐笔核对”，打开第 200 项，比较修改前后的结果，再决定退回、追问或批准本机演练。批准后会自动切换服务并回滚。新订单恢复旧价，已经按优惠价成交的订单仍按实付退款。[查看完整售后演示](examples/returns/README.md)或将 `returns` 换成 `shipping` 复核运费项目的 404 项验收。

可选的[自动修复引擎](docs/repair.md)支持离线重放、本机模型和显式启用的 [DeepSeek API](docs/release.md)。审核人预先确认规则、基线和检查范围。AI 只提交业务模块的逐行修改。EvaScript 自动重放反例，再用独立进程检查全部输入。

[开发计划 · v1.6 至 v2.0](docs/roadmap.zh-CN.md) · [保护验收标准与重放反例](examples/shipping-guard/README.md) · [行为差异](examples/shipping-review/README.md) · [验收接口与报告格式](docs/review.md)

## 两个例子都通过了，为什么还会算错运费？

会员满 40 元包邮，普通用户仍然满 50 元包邮。如果只验证会员买 39 元和 40 元两笔订单，把所有人的门槛都改成 40 元也能通过。

[这个小程序](examples/shipping-rule.eva)用 `preserve` 声明普通用户的运费要保持不变。求解器返回 `[[40 50]]`，还会为错误方案指出 `[40 false]` 这笔订单。普通用户消费 40 元本应付 8 元运费，错误方案会少收 8 元。

[完整运费服务](examples/server/policy.eva)检查 0 至 100 的整数金额和两种会员状态，共 202 种组合。程序只有找到唯一且通过验证的规则才开始监听。检查结论仅适用于声明的输入范围。

## 从源码开始

在 Windows x64 上打开 PowerShell，先阅读[自举说明](bootstrap/README.md)。仓库附带种子编译器、对应的源码以及 SHA-256 校验值。

```powershell
git clone https://github.com/evascript-org/evascript.git
Set-Location evascript
.\bootstrap\eva-1.0-windows-x64.exe self --sdk . -o eva.exe
.\eva.exe run examples/hello.eva
.\eva.exe run examples/shipping-rule.eva
.\eva.exe run examples/intent.eva
.\eva.exe run examples/booking/main.eva
.\eva.exe run --tools tools/build-viewer.eva
```

编译器、运行时和打包工具都用 EvaScript 实现。构建应用不需要 Go、Python 或 Node.js。编译器修改后，用 `self --sdk .` 从当前源码重新构建。单独运行 `self` 会使用已有编译器内嵌的 SDK。

## 只看订单，能判断 AI 改对了吗？

```powershell
.\eva.exe run --tools tools/build-viewer.eva
.\EvaView.exe --review
```

先看 **#162**。会员消费 40 元，应当免邮。第 1 轮 AI 修改后仍收 8 元。切换到第 2 轮，同一笔订单才变成 0 元。每种订单分别用 GET 和 POST 请求核对一次。

| 真实运行记录 | 修好原反例 | 符合要求的请求 | 收费错误的订单组合 |
| --- | ---: | ---: | ---: |
| 原始提交 | — | 402 / 404 | 1 / 202 |
| 第 1 轮，丢弃 | 2 / 2 | 384 / 404 | 10 / 202 |
| 第 2 轮，保留 | 2 / 2 | 404 / 404 | 0 / 202 |

选「需求追问」，试着让会员刚满 40 元时仍付 8 元，观察哪些订单会受影响。选「无源码盲测」，独立判断三份变更，最后再看参考判断。试用记录仅保存在当前窗口。[首轮独立试用](docs/roadmap.zh-CN.md)还需要真人参加。

## AI 修好了所有已知错误，就能放行吗？

一次本机实测中，模型把收运费和免邮的返回值对调了。**22 条旧反例全部重放正确，独立全量验收却查出 382 条新错误。** 系统丢弃了这次修改。用同一份批准规则，我们也验证了模型真正修好的版本。

打开 EvaRepair，默认展示另一次[真实的两轮自动重试](examples/shipping-repair/record/retry-trace.json)。模型首轮修好了普通用户的运费，却引入 20 条会员错误。系统丢弃修改，把 #162 和 #199 反馈给模型。第二轮通过全部 404 条检查。窗口可以切换三个实测场景。第三条命令在新目录里重新应用这两轮补丁并执行验收，全程无需模型。

```powershell
.\eva.exe run --tools examples/shipping-repair/build.eva
.\bin\v2.3.0\EvaRepair.exe
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/recheck retry
```

[实测和本机模型接入](examples/shipping-repair/README.md) · [通过记录](examples/shipping-repair/record/trace.json) · [拒绝记录](examples/shipping-repair/record/rejected-trace.json) · [命令与信任边界](docs/repair.md)

## 如果 AI 连测试也改了呢？

删掉 40 元会员的两条失败用例，剩下的 402 条全部通过。把金额上限缩到 39 元，剩下的 160 条也全部通过。按人确认的版本验收时，这两种改动和直接重写规则都会在执行候选程序前被拦截。

```powershell
.\eva.exe run --tools examples/shipping-guard/build.eva
.\bin\v2.3.0\EvaGuard.exe
```

点击上方五个场景比较两种验收结果，点击下方的普通用户、会员和修正版查看反例。桌面程序和 `bin/v2.3.0/EvaGuard.html` 都展示本次构建实际采集的记录。[按命令行逐步复现](examples/shipping-guard/README.md)时，单条重放正确仍需完成 404 条全量验收。实际使用时，审核人要把验证器和预期的批准摘要保存在提交者无权修改的地方。

## 看 AI 改错和漏改的地方

```powershell
.\eva.exe review examples/shipping-review/api-regression.eva
.\eva.exe review examples/shipping-review/api.eva
.\eva.exe run examples/shipping-review/demo.eva
```

第一条命令运行[故意写错的候选实现](examples/shipping-review/proposal.eva)，**预期退出码为 1**。同样是 40 元订单，普通用户本应付 8 元却被免邮，会员本应免邮却仍被收取 8 元。只比较新旧结果，会漏掉会员这笔没有变化的错误。

第二条命令验证服务当前使用的策略。202 种订单各走一次 GET 和 POST，失败响应从 22 个降到 0 个。第三条打开 EvaUI 窗口，可以切换版本、金额和请求方法。给前两条命令加上 `--json --all`，可以查看每一笔结果与对应的验收规则。

## 查看示例

| 想试的功能 | 在仓库根目录运行 |
| --- | --- |
| [检查全部 404 个 GET 和 POST 报价](examples/server/check.eva) | `.\eva.exe run examples/server/check.eva` |
| [启动计算器](examples/calculator/README.md) | `.\eva.exe run examples/calculator/eva06.eva` |
| [生成查看器](examples/viewer/README.md) | `.\eva.exe run --tools tools/build-viewer.eva` |
| 用查看器阅读项目 | `.\eva.exe --view examples/server` |
| [生成离线游戏](examples/fluxdrop/README.md) | `.\eva.exe build --web examples/fluxdrop/main.eva -o bin/FluxDrop.html` |
| [在 Docker Desktop 运行运费 API](examples/server/docker/README.md) | `.\examples\server\docker\start.ps1` |

查看器只读取源码，提供原文、简洁表达和图解三种视图。`run` 会执行代码，应先确认来源可信。

## 当前边界

- 编译器运行在 Windows x64。Windows 目标包括控制台、桌面 UI、并行任务、HTTP 服务和客户端。
- WebAssembly 可以输出带宿主导入的模块或单文件离线网页。
- Linux x86-64 目标处于实验阶段。当前支持交叉编译控制台程序和多进程 HTTP 服务，桌面 UI、文件工具、HTTP 客户端和 `std/parallel` 尚未移植。
- HTTP 示例用于本机测试，未提供 TLS 或身份认证。Windows 示例和容器示例默认使用同一个 8787 端口，请选择一种启动。

## 验证和参与

```powershell
.\tools\check.ps1
node tools/check-tree.cjs
.\tools\check.ps1 -Full
```

第一条只需 Windows PowerShell 和本仓库。后两条需要 Node.js，用于检查 Git 暂存内容和独立验证编译结果。[贡献指南](CONTRIBUTING.md)说明了如何报告问题、提交改动和复现测试。如涉及漏洞或密钥，请走[私下报告渠道](SECURITY.md)，不要发到公开 Issue。

[编译器](compiler/src) · [运行时](runtime) · [标准库](stdlib) · [示例](examples) · [测试](tests/aot)
