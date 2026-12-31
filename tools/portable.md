# EvaScript 5.0.0-preview.4 · 离线开发包

[English](README.md) · [应用工程](docs/projects.zh-CN.md) · [MIT 许可](LICENSE)

## 从目标生成程序

在解压目录内运行[目标工程](docs/goals.zh-CN.md)。如需工程直接读取中文规则，把 `Orders/app.json` 的 `goal` 字段换成 `assets/dispatch.zh-CN.goal`。

~~~powershell
.\eva.exe new Orders --template goal
.\eva.exe test Orders
.\eva.exe goal Orders/assets/dispatch.zh-CN.goal --run "[5,3]"
.\eva.exe pack Orders
.\eva.exe run examples/continuity/capacity.eva
~~~

## 试用 5.0 的模块接管

在解压目录打开 PowerShell，运行以下命令。这个应用会找出让队列叫错号的最短操作序列，并把原队列交给唯一通过检查的实现。参见[中文指南](docs/evolution.zh-CN.md)。

~~~powershell
.\eva.exe new Relay --template evolution
.\eva.exe test Relay
.\eva.exe run Relay/src/main.eva
.\eva.exe build Relay
.\eva.exe run Relay/src/rebuild.eva
.\eva.exe run Relay/src/discover.eva
.\eva.exe run Relay/src/connect.eva
.\eva.exe synth Relay/assets/school.json -o Relay/build/connected.eva
.\eva.exe check Relay/build/connected.eva
.\eva.exe synth Relay/assets/reservations.json -o Relay/build/recovered.eva
.\eva.exe check Relay/build/recovered.eva
~~~

[装箱线和学校](docs/discovery.zh-CN.md)演示如何找出隐藏字段并主动区分两种接法。学校用 2 次探测推断两个程序的顺序，检查 39 条历史后才切换。也可以用同一组业务的 JSON 记录生成独立源码。

[库存重建](docs/synthesis.zh-CN.md)从零样本开始。检查器用失败的订单修正候选，在当前会话和两个不同开局上复核。切换后连续两单分别预留 5 件与 3 件。最后两条命令演示从独立的观测文件生成并检查源码，每次请使用新文件名。

### 4.0 引入的性能分析

在解压目录执行 `.\eva.exe --version`。运行 `.\eva.exe run --profile sample.json examples/profile.eva`，再用 `.\EvaView.exe --profile sample.json` 查看函数、回收和并发任务。每次运行请换一个新的记录文件名。[中文指南](docs/v4.md#简体中文)介绍了自动并行、独占缓冲区、离线依赖和跨平台库的用法。

### 试用自定义宏

先运行 `.\eva.exe run examples\macros\main.eva`，再运行 `.\eva.exe expand examples\macros\main.eva` 查看编译器生成的表达式。用 `.\EvaView.exe --expansion examples\macros\expanded.json --step 3` 对照展开前后的变化。参见[中文示例](examples/macros/README.md)与[语法说明](docs/macros.md)。

### 创建应用

```powershell
.\eva.exe new Counter
.\eva.exe build Counter
.\eva.exe test Counter
.\eva.exe pack Counter
```

打开 `Counter/dist/web/Counter.html` 试用计数器，交付包在 `Counter/dist/packages/Counter.zip`。这些命令和模板已内置到编译器中。

Windows x64 在解压根目录运行。建议先核对独立保存的 ZIP 摘要。`MANIFEST.json` 用于检查包内文件的一致性。

```powershell
.\eva.exe run --tools tools/verify-sdk.eva
.\OpenReplay.exe
```

## 构建原生 Android APK

按[中文指南](docs/android-native.zh-CN.md)配置本机 JDK、Android SDK 和 NDK，在此目录生成 arm64-v8a 和 x86_64 双架构调试包。

```powershell
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/ui/counter.eva -ApplicationId org.evascript.demo.counter -Title 原生计数器
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/pocket/page.eva -ApplicationId org.evascript.demo.pocket -Title 随手清单
```

第二条命令构建[随手清单](examples/pocket/page.eva)。添加一项并勾选完成，再关闭和重开应用。只有确认过的清单会持久保存。

只验证源码生成时运行 `pwsh -NoProfile -File ./android/Test-Build.ps1 -GenerateOnly`，可跳过 Android 开发工具。自定义宿主另见[内核接口](docs/android-native.zh-CN.md)。

## 回放两个版本

双击根目录的 **OpenReplay.exe**。第 14 笔的回执一样，为什么累计记账次数却是 5 和 7？点两次「上一关键步」回到第 6 笔、第 4 笔，再点「静态定义」看 720 与 719 分钟的规则。查看过程只读，不会启动项目。[中文回放指南](docs/timeline.zh-CN.md)包含计数器、重新执行、从第 6 笔恢复及自定义项目接入。

## 浏览项目

```powershell
.\EvaView.exe --folder examples/appointments
```

[行为地图](docs/evaview.md#behavior-map)可从预约提交入口追到免费取消门槛，点两条记录查看 719 和 720 分钟的判断。

```powershell
.\EvaView.exe --folder examples/appointments --graph behavior --focus service.eva::post --page rules --case 60
```

## 对比五个预约服务（3.1 实测）

打开 `bin/v5.0.0-preview.4/EvaBench.exe`，或离线打开 `bin/v5.0.0-preview.4/EvaBench.html`。按 **1–5** 切换分组，用左右方向键换场景，点列名切换指标。先看 128 路查询和重试，再按 **3** 看真实提交，按 **4** 对比只改变数据库连接复用的两组。看板读取[已核验的汇总数据](docs/performance-v3.1.md)，打开时不会启动压测。

## 先看懂一笔预约

点「提前 719 分钟」和「提前 720 分钟」切换场景。先看四种结果，再点下方卡片查看界面、实际执行、数据库和独立验收。向上取整的错误副本误放行 59 项。当前规则通过了 2,882 项检查。打开项目不会启动服务。

要检查这些记录，在解压根目录运行 `.\eva.exe run --tools tools/recheck-appointments.eva -- bin/review`。它会重新执行 2,882 项检查两遍，复现 59 处反例并核对 7 份报告。再次运行时选择新目录。

双击 `bin/v5.0.0-preview.4/appointments/OpenAppointments.exe` 运行桌面应用。按 **1、R、2、←、3**，确认余位没有增加。再按 **→、3**，确认余位恢复。关窗会停止本机服务，重新打开会读取原有记录。要使用新数据库，执行 `.\bin\v5.0.0-preview.4\appointments\OpenAppointments.exe --session second`。仅用于合成预约。详见[服务重启和只读回退](examples/appointments/README.md)。

要核对另一套业务规则，运行 `.\EvaView.exe --folder examples/loans`。这是设备借还的内部接入示例。[独立团队接入与真人试用](docs/study.md)仍待开展。

[语言规范](docs/language.md) · [标准库](docs/library.md) · [升级与兼容](docs/migration.md) · [诊断和追踪](docs/contracts.md) · [Linux 编译器](docs/targets.md)

## 更多项目

先用 `.\EvaView.exe --folder examples/booking --graph fields --case 2 --field Quote.free` 核对预约的免费门槛。点「失败分支」查看请求校验与业务拒绝，点行号打开源码。参见[预约项目](examples/booking/README.md)和[记录、可选值与错误结果](docs/records.md)。

要审查[一笔订单的叠券与分次退款](examples/returns/README.md)，在开发包根目录执行 `.\eva.exe run --tools tools/release.eva -- demo returns auto recorded`。重放使用包内记录。打开 EvaView 后选择第 200 项，查看为什么这笔退款需要主管处理。确认批准后只在本机切换服务并回滚。

运行 `.\eva.exe --view examples/calculator` 打开项目图，运行 `.\EvaView.exe --folder examples/fluxdrop --graph calls --focus game.eva::play` 追踪游戏操作。详见[项目索引](docs/project-index.md)和[开发计划](docs/roadmap-v3.zh-CN.md)。

运行 `.\eva.exe debug --at policy.eva:15 examples/booking/main.eva`，按 → 查看变量，再点「继续执行」比较下一笔预约。只查看合成案例时，执行 `.\EvaView.exe --folder examples/booking --graph debug --case 2 --step 24 --compare 1`。见[调试指南](docs/debug.md)和[预约示例](examples/booking/README.md)。

使用 `EvaView.exe` 查看脚本，或直接启动 `bin/v5.0.0-preview.4/EvaCalc.exe` 和 `bin/v5.0.0-preview.4/FluxDrop.exe`。也可打开离线网页 `bin/v5.0.0-preview.4/FluxDrop.html`。本开发包采用 MIT 许可，详见根目录的 `LICENSE`。

第一条命令打开项目目录。也可在查看器中按 Ctrl+Shift+O 选择文件夹，按 Ctrl+O 打开单个文件。选择「计算器示例」可试算 `200 + 10%` 和 `100 ÷ 0`，按 Ctrl+1、Ctrl+2、Ctrl+3 切换源码、简洁视图和图解。

```powershell
.\eva.exe --view examples/viewer
.\eva.exe --view examples/viewer/viewer.eva
.\eva.exe check --stats examples/callbacks.eva
.\eva.exe run examples/hello.eva
.\eva.exe run examples/intent.eva
.\eva.exe run examples/fluxdrop/main.eva
```

## 自动验收

执行 `.\EvaView.exe --review` 打开运费审查，或在源码窗口按 Ctrl+4。默认隐藏源码。选中会员 40 元的订单，比较两轮修改，再试试「需求追问」或「无源码盲测」。支持打开本机 `eva repair` 的完整运费修复目录中的 `result.json`。详见[操作说明](examples/viewer/README.md)。

打开 `bin/v5.0.0-preview.4/EvaRepair.exe` 或 `bin/v5.0.0-preview.4/EvaRepair.html` 查看一次本机 AI 修复运费 API 的记录。切换普通用户和会员，比较同一金额的实际收费与规则，再查看模型修改的每一行。[复现指南](examples/shipping-repair/README.md)分别介绍了离线复核和实时推理。开发包不附带模型或推理服务。

打开 `bin/v5.0.0-preview.4/EvaGuard.exe` 或 `bin/v5.0.0-preview.4/EvaGuard.html`，对比偷改规则、删除用例和缩小检查范围后的验收结果。点击 #160 和 #162 对照错误版和修正版的报价。[运费演示](examples/shipping-guard/README.md)介绍了如何自己重放一笔订单，并使用独立保存的批准摘要完成全量验收。更多信息见[保护机制与报告格式](docs/guard.md)。

启动 `bin/v5.0.0-preview.4/EvaReview.exe` 或打开 `bin/v5.0.0-preview.4/EvaReview.html`，对照两种实现给同一笔订单的报价。第一条命令会拒绝故意写错的候选版本，退出码为 1。第二条检查当前的运费接口，退出码为 0。

```powershell
.\eva.exe review examples/shipping-review/api-regression.eva
.\eva.exe review examples/shipping-review/api.eva --json
```

[运费验收演示](examples/shipping-review/README.md) · [命令与报告格式](docs/review.md) · [开发计划](docs/roadmap.zh-CN.md)

## 原生并行任务

```powershell
.\eva.exe run examples/parallel.eva
.\eva.exe run tests/aot/parallel.eva
```

第一条展示四个原生线程和单项错误。第二条验证结果顺序、闭包、意图和任务隔离。参见[并发模型与限制](docs/parallel.md)。

## 原生运费服务

在两个终端分别执行下面两行。服务启动后，客户端会先发送 GET 再提交 JSON，分别返回运费 0 元和 8 元。

```powershell
.\bin\v5.0.0-preview.4\EvaLocal.exe 8787 2 60 0
.\bin\v5.0.0-preview.4\EvaClient.exe
```

第四个参数设置工作线程数，`0` 自动选择，`1` 到 `32` 用于手动调节。服务监听本机回环，运费示例最多保持 128 条已接纳的连接。

[运费示例](examples/server/README.md) · [HTTP 与 JSON 手册](docs/http.md)

## 从源码开始

执行 `.\eva.exe run --tools tools/make-sdk.eva -- bin/rebuilt`，从解压目录复建完整 ZIP。输出目录需要是新目录。若只需重建一个项目，使用下面的单项命令。

关闭正在使用的查看器和游戏后执行。`--tools` 可以读写文件，`--host` 允许受信任的桌面模块调用系统接口，只对可信项目开启。

```powershell
.\eva.exe run --tools tools/build-server.eva
.\eva.exe run --tools tools/verify.eva -- bin/v5.0.0-preview.4 EvaLocal
.\eva.exe run --tools tools/build-viewer.eva
.\eva.exe run --tools tools/verify.eva -- bin/v5.0.0-preview.4 EvaView
.\eva.exe run --tools tools/build.eva
.\eva.exe run --tools tools/verify.eva
.\eva.exe run --tools tools/build.eva -- examples/calculator/eva06.eva bin/v5.0.0-preview.4/EvaCalc
.\eva.exe run --tools tools/build.eva -- examples/shipping-review/demo.eva bin/v5.0.0-preview.4/EvaReview
.\eva.exe run --tools examples/shipping-guard/build.eva
.\eva.exe self --sdk . -o rebuilt.exe
Get-FileHash .\eva.exe, .\rebuilt.exe
```

[原生编译手册](docs/native.md) · [查看器源码说明](examples/viewer/README.md) · [计算器说明](examples/calculator/README.md) · [游戏说明](examples/fluxdrop/README.md)

`compiler/src` 存放编译器源码，`runtime` 实现语言运行时和平台调用，`evaui` 是控件库，`stdlib` 提供意图求解、ZIP、并行任务、路由、HTTP 和 JSON 模块。开发、构建和打包无需 Go、Python 或 Node。独立测试和真人试用工具可选用 PowerShell 与 Node.js。

`eva.exe` 和 `EvaView.exe` 可以单独复制。`eva --view` 会启动与编译器同目录的 `EvaView.exe`。EvaView 打开项目或记录不会运行脚本。`eva run`、`timeline run` 和 `timeline resume` 等命令会显式执行代码。开发包不含旧版 Go 实现或性能对照程序。
