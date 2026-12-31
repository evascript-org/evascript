# EvaScript

**AI 编写 EvaScript，人通过可视化理解程序。**

[English](README.md) · [应用工程](docs/projects.zh-CN.md) · [编译与运行](docs/native.md) · [并行任务](docs/parallel.md) · [HTTP 与 JSON](docs/http.md) · [MIT 许可](LICENSE)

EvaScript 是一门采用 Lisp 风格语法的自举语言，能把 `.eva` 文件编译为 Windows x64、Linux x86-64 原生程序或 WebAssembly 模块。也能为 Android 生成交给 NDK Clang 编译的原生源码。用 EvaView 点开一次操作，就能沿着界面、判断、数据和验收记录，查清它为什么成功或失败。

## 5.0.0-preview.4 · 写下目标，自动生成、验证和修复程序

两个队列共用 4 个时隙，需求是 `[2,3]`。分配 `[1,3]` 和 `[2,2]` 都让缺口平方和最小。人再给出第二个偏好，成本相同时优先照顾交互请求。EvaScript 能识别第一种分配的问题，自动推导新程序，检查全部 625 种输入输出组合后才交付。运行 `eva run examples/continuity/capacity.eva` 查看[完整示例](examples/continuity/capacity.eva)。

也可以直接用[中文规则](examples/continuity/dispatch.zh-CN.goal)或[英文规则](examples/continuity/dispatch.goal)写范围、约束和优化目标。工程命令会在 `build/goal/` 生成独立决策模块。修改目标后，再次构建会自动复验和修复。

```text
eva new Orders --template goal
eva test Orders
eva goal Orders/assets/dispatch.zh-CN.goal --run "[5,3]"
eva pack Orders
```

参见[目标编程指南](docs/goals.zh-CN.md)与[标准库](docs/library.md#stdgoal)。本版支持固定语法和有限整数决策。目标不明确、约束冲突或搜索超出预算时，原模块保持不变。

### 发现缺失状态，自动组合模块

[新实现必须记住什么？](docs/discovery.zh-CN.md) 装箱线让显示屏在模拟中偏一格，找出了真正决定后续发货量的两个字段。学校把两个分别重建的服务按逆序交给求解器。只用两次主动探测，它就找出了执行顺序和各自的状态列，再用全部 39 条声明范围内的历史验证接管。多个解释仍然成立时，原模块会继续运行。

[库存示例](docs/synthesis.zh-CN.md)从空样本开始，通过 4 个反例学会限库存、按实际数量回复和连续开收据。同一候选通过当前会话和两个独立起点的检查后才能接管。[队列示例](docs/evolution.zh-CN.md)演示如何比较手写候选。

可从成功的 [main 构建](https://github.com/evascript-org/evascript/actions/workflows/verify.yml)下载经过复验的 SDK，也可在 Windows x64 运行 `pwsh -File tools/check.ps1` 后使用 `bin/check/` 下的编译器。下方的 4.0 下载仍为稳定版。

```text
eva new Depot --template evolution
eva test Depot
eva run Depot/src/rebuild.eva
eva run Depot/src/discover.eva
eva run Depot/src/connect.eva
```

## 创建第一个应用

**EvaScript 4.0.0** · [Windows x64 安装包](https://github.com/evascript-org/evascript/releases/download/v4.0.0/EvaScript-4.0.0-windows-x64.msi) · [完整离线 SDK](https://github.com/evascript-org/evascript/releases/download/v4.0.0/EvaScript-4.0.0-x64.zip) · [发行说明与 SHA-256 校验值](https://github.com/evascript-org/evascript/releases/tag/v4.0.0)

在 Windows 上双击 MSI 为当前用户安装。它会更新 `PATH` 并升级已安装的 3.5.1。重新打开终端，运行 `eva --version`，确认显示 `EvaScript 4.0.0`。安装包尚未签名。

想保留旧版时，把 SDK 解压到新目录。Windows 用户在该目录运行 `.\eva.exe --version`。Linux x86-64 用户执行 `chmod +x eva-linux.elf`，再运行 `./eva-linux.elf --version`。如果没有设置 `PATH`，把下面的 `eva` 换成编译器的完整路径。

```text
eva new Counter
cd Counter
eva build
eva test
eva pack
```

双击 `dist/web/Counter.html` 就能试用计数器。把 `dist/packages/Counter.zip` 发给别人即可分享应用。[应用工程指南](docs/projects.zh-CN.md)还介绍了控制台、Windows 原生界面、安卓模板、可选的 APK 工具链，以及不修改 `PATH` 的用法。

## 试用宏展开和性能分析

完整 SDK 包含示例文件和 EvaView。请在 Windows 上进入解压目录后运行以下命令，也可以[从源码构建](#从源码开始)后试用。

```powershell
.\eva.exe run examples\macros\main.eva
.\eva.exe expand examples\macros\main.eva
.\EvaView.exe --expansion examples\macros\expanded.json --step 3
.\eva.exe run --profile sample.json examples\profile.eva
.\EvaView.exe --profile sample.json
```

从[一份库存算几次](examples/macros/README.md)入手，观察六处调用为什么产生七次展开。再看[性能示例](docs/profile.md)如何区分函数自身开销、下级调用和任务等待。每次采集请换用新文件名。详见 [4.0 使用指南](docs/v4.md#简体中文)。

## 我们的愿景

我们希望把 EvaScript 做成一门适合 AI 编写、方便人理解的高性能通用语言。你或你正在使用的编程助手直接编写 `.eva` 程序。EvaScript 负责原生编译和独立验收，EvaView 帮你核对程序行为。需求有歧义时如何取舍、哪些改动可以上线，最终由人决定。

[v4.0.0 源码版](docs/migration.md)包含离线 SDK、可持久化的预约应用和独立的[设备借还示例](examples/loans/README.md)。日常开发与审查不需要另接模型。查看[开发计划与实测](docs/roadmap-v3.zh-CN.md)。独立团队的项目接入和 [5 人盲测](docs/study.md)仍待开展。

## 在 Android 上写一条清单

[随手清单](examples/pocket/page.eva)用 EvaScript 处理输入、勾选、删除和撤销。添加一条「买牛奶🥛」，勾选完成，关闭应用后再打开。已确认的内容会从本机恢复，没点添加的草稿留在本次会话。

在 Windows 上[编译 EvaScript](#从源码开始)并[配置 Android 工具链](docs/android-native.zh-CN.md)。在仓库根目录运行以下命令生成调试包。

```powershell
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/pocket/page.eva -ApplicationId org.evascript.demo.pocket -Title 随手清单
```

NDK Clang 生成 arm64-v8a 和 x86_64 机器码。Android 原生输入框负责与系统输入法交互，EvaUI 用 `:input` 事件更新状态。应用通过 `:checkpoint` 选择要保存的内容。[通用宿主](android/README.md)也能构建[计数器](examples/ui/counter.eva)和[计算器](examples/calculator/eva06.eva)。自定义绘制可使用[内核接口](docs/android-native.zh-CN.md)。


## v3.2 · 同一张回执，为什么有两种现状？

在 Windows x64 上解压 SDK，双击 **OpenReplay.exe**。第 14 笔两版都返回同一张成功回执，累计记账却分别是 5 和 7 次。点两次「上一关键步」，看第 6 笔谁拿到了座位、第 4 笔谁成功取消。再点「静态定义」对照 720 和 719 分钟的门槛。

[双版本回放](docs/timeline.zh-CN.md)可以分别找出响应和状态的首次差异。打开记录全程只读。需要重算时，可显式运行计划或从已核验的快照继续。

## 从一次请求看懂程序

在 Windows 上[完成构建](#从源码开始)后，打开「行为地图」。下方命令选中预约提交入口到免费取消条件的路径。点击两次记录，可以看到为什么提前 719 分钟仍需付费，而 720 分钟可以免费取消。切到「失败」或「外部操作」，还能找出拒绝原因和可能改动的表。

```powershell
.\EvaView.exe --folder examples/appointments --graph behavior --focus service.eva::post --page rules --case 60
.\eva.exe inspect examples/calculator --json
```

[行为地图](docs/evaview.md#behavior-map)只读源码，普通项目无需添加标注。图中路径表示可能发生的调用，实际值来自与源码匹配的录制。Windows 服务现在支持[内存按需提交](docs/runtime.md#committing-worker-memory)和[按工作线程复用 SQLite 连接](docs/storage.md#worker-connections)。

[预约服务五方实测](docs/performance-v3.1.md)对比了 3.1、3.0、Rust、Go 和 Python。可以[自己复测](benchmarks/appointments/README.md)，也可以直接从现有数据构建中文版性能看板。按 **1–5** 切换并发、默认配置、真实写入、单项对照和启动开销，点列名切换指标。

```powershell
.\eva.exe run --tools benchmarks/appointments/view/build.eva
.\bin\EvaBench.exe
```

## 先看提前一分钟会发生什么

按[源码构建步骤](#从源码开始)生成编译器和 EvaView。在仓库根目录打开预约文件夹。

```powershell
.\EvaView.exe --folder examples/appointments
```

会员想取消预约 **R-01**。新要求是提前满 12 小时可以免费取消。右上角切换 **719 分钟**和 **720 分钟**，再点下方的四张卡片核对证据。

| 想知道什么 | 提前 719 分钟 | 提前 720 分钟 |
| --- | --- | --- |
| 点「取消预约」会怎样 | 保留预约 | 免费取消 |
| 「执行判断」走了哪一支 | 第 980 步，条件不成立 | 第 1,318 步，条件成立 |
| B 时段余位有变化吗 | 仍为 0，流水保持 2 条 | 恢复为 1，流水增加到 3 条 |
| 与验收要求一致吗 | 样本 1,439，仍需付费 | 样本 1,441，按新规免收 |

把分钟向上取整是一种很容易漏掉的错误。只测整点时，50 项全部通过。逐分钟检查后发现 **59 处误放行**，包括提前 719 分钟的会员。修正后，2,882 项中有 720 项按需求改变，2,162 项保持原样。场景总览关联同一输入下分别采集的合成记录。打开文件夹只读取证据，不会启动服务或写入预约。

要从头复验，在仓库根目录执行 `.\eva.exe run --tools tools/recheck-appointments.eva -- bin/review`。它会在新目录里复现错误副本和当前版本，重新采集并逐字节核对 7 份文件。再次执行时换一个新目录。

要亲手操作[桌面端和 SQLite 服务](examples/appointments/README.md)，首次运行以下两条命令。启动器自动选择本机回环端口，关窗后停止服务，数据库保存在应用旁的 `session-demo` 目录。只使用合成数据。

```powershell
.\eva.exe run --tools tools/build-appointments.eva
.\bin\v4.0.0\appointments\OpenAppointments.exe
```

[语言规范](docs/language.md) · [标准库](docs/library.md) · [诊断和追踪格式](docs/contracts.md) · [查看器指南](examples/viewer/README.md) · [离线 SDK 与迁移](docs/migration.md)

## 从判断条件单步调试预约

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

## 用 EvaView 打开项目

在 Windows 上构建后，打开任意 EvaScript 项目目录，即可查看**项目结构图、模块依赖图、函数调用图**。分析在本机完成，浏览时不执行项目代码。

```powershell
.\eva.exe --view examples/calculator
.\EvaView.exe --folder examples/fluxdrop --graph calls --focus game.eva::play
.\eva.exe inspect examples/calculator --json
```

在计算器里选中 `model.eva` 的 `evaluate`，沿箭头追到 `arithmetic.eva` 的 `calculate`。在 FluxDrop 里选中 `play`，可以看到移动、旋转、落底等六个去向。点行号查看调用位置，按 Ctrl+5 返回图中。静态关系表示可能的调用，回调引用、未知目标和目录外依赖会单独标明。详见[操作指南](examples/viewer/README.md)和[索引格式与限制](docs/project-index.md)。

## 审查业务变更

运费和售后两个早期项目还支持本机部署演练。 一笔订单已退 25 元，客服又申请退 49.99 元。DeepSeek 首个可运行版本只看本次金额，错误放行了。客服每单累计退款超过 50 元需要主管处理。EvaScript 找到 7 个这样的漏改，模型修复后 680 项验收全部通过。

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

要制作完整离线开发包，执行 `.\eva.exe run --tools tools/make-sdk.eva -- bin/portable`，输出目录需要是新目录。解压 `bin/portable/EvaScript-4.0.0-x64.zip`，在解压根目录执行 `.\eva.exe run --tools tools/verify-sdk.eva` 检查文件。只对可信代码使用 `--tools` 和 `--host`。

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
.\bin\v4.0.0\EvaRepair.exe
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/recheck retry
```

[实测和本机模型接入](examples/shipping-repair/README.md) · [通过记录](examples/shipping-repair/record/trace.json) · [拒绝记录](examples/shipping-repair/record/rejected-trace.json) · [命令与信任边界](docs/repair.md)

## 如果 AI 连测试也改了呢？

删掉 40 元会员的两条失败用例，剩下的 402 条全部通过。把金额上限缩到 39 元，剩下的 160 条也全部通过。按人确认的版本验收时，这两种改动和直接重写规则都会在执行候选程序前被拦截。

```powershell
.\eva.exe run --tools examples/shipping-guard/build.eva
.\bin\v4.0.0\EvaGuard.exe
```

点击上方五个场景比较两种验收结果，点击下方的普通用户、会员和修正版查看反例。桌面程序和 `bin/v4.0.0/EvaGuard.html` 都展示本次构建实际采集的记录。[按命令行逐步复现](examples/shipping-guard/README.md)时，单条重放正确仍需完成 404 条全量验收。实际使用时，审核人要把验证器和预期的批准摘要保存在提交者无权修改的地方。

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

- Windows x64 提供完整命令行、EvaView、桌面 UI、并行任务、文件工具、HTTP 客户端和服务端。SQLite 驱动需要显式启用。
- WebAssembly 可以输出带宿主导入的模块或单文件离线网页。
- [Linux x86-64](docs/targets.md) 可原生自举、检查、编译和运行控制台应用及多进程 HTTP 服务。仓库首次引导使用 Windows 种子。项目审查、桌面 UI、SQLite、HTTP 客户端和 `std/parallel` 仍需 Windows。
- HTTP 示例用于本机测试，未提供 TLS 或身份认证。Windows 示例和容器示例默认使用同一个 8787 端口，请选择一种启动。

## 验证和参与

```powershell
.\tools\check.ps1
node tools/check-tree.cjs
.\tools\check.ps1 -Full
```

第一条只需 Windows PowerShell 和本仓库。后两条需要 Node.js，用于检查 Git 暂存内容和独立验证编译结果。[贡献指南](CONTRIBUTING.md)说明了如何报告问题、提交改动和复现测试。如涉及漏洞或密钥，请走[私下报告渠道](SECURITY.md)，不要发到公开 Issue。

[编译器](compiler/src) · [运行时](runtime) · [标准库](stdlib) · [示例](examples) · [测试](tests/aot)
