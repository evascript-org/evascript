# EvaScript 2.3.0 · Windows x64

先用 `.\EvaView.exe --folder examples/booking --graph fields --case 2 --field Quote.free` 核对预约的免费门槛。点「失败分支」查看请求校验与业务拒绝，点行号打开源码。参见[预约项目](examples/booking/README.md)和[记录、可选值与错误结果](docs/records.md)。

要审查[一笔订单的叠券与分次退款](examples/returns/README.md)，在开发包根目录执行 `.\eva.exe run --tools tools/release.eva -- demo returns auto recorded`。重放使用包内记录。打开 EvaView 后选择第 200 项，查看为什么这笔退款需要主管处理。确认批准后只在本机切换服务并回滚。

运行 `.\eva.exe --view examples/calculator` 打开项目图，运行 `.\EvaView.exe --folder examples/fluxdrop --graph calls --focus game.eva::play` 追踪游戏操作。详见[项目索引](docs/project-index.md)和[开发计划](docs/roadmap-v3.zh-CN.md)。

运行 `.\eva.exe debug --at policy.eva:15 examples/booking/main.eva`，按 → 查看变量，再点「继续执行」比较下一笔预约。只查看合成案例时，执行 `.\EvaView.exe --folder examples/booking --graph debug --case 2 --step 24 --compare 1`。见[调试指南](docs/debug.md)和[预约示例](examples/booking/README.md)。

使用 `EvaView.exe` 查看脚本，或直接启动 `bin/v2.3.0/EvaCalc.exe` 和 `bin/v2.3.0/FluxDrop.exe`。也可打开离线网页 `bin/v2.3.0/FluxDrop.html`。本开发包采用 MIT 许可，详见根目录的 `LICENSE`。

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

打开 `bin/v2.3.0/EvaRepair.exe` 或 `bin/v2.3.0/EvaRepair.html` 查看一次本机 AI 修复运费 API 的记录。切换普通用户和会员，比较同一金额的实际收费与规则，再查看模型修改的每一行。[复现指南](examples/shipping-repair/README.md)分别介绍了离线复核和实时推理。开发包不附带模型或推理服务。

打开 `bin/v2.3.0/EvaGuard.exe` 或 `bin/v2.3.0/EvaGuard.html`，对比偷改规则、删除用例和缩小检查范围后的验收结果。点击 #160 和 #162 对照错误版和修正版的报价。[运费演示](examples/shipping-guard/README.md)介绍了如何自己重放一笔订单，并使用独立保存的批准摘要完成全量验收。更多信息见[保护机制与报告格式](docs/guard.md)。

启动 `bin/v2.3.0/EvaReview.exe` 或打开 `bin/v2.3.0/EvaReview.html`，对照两种实现给同一笔订单的报价。第一条命令会拒绝故意写错的候选版本，退出码为 1。第二条检查当前的运费接口，退出码为 0。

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
.\bin\v2.3.0\EvaLocal.exe 8787 2 60 0
.\bin\v2.3.0\EvaClient.exe
```

第四个参数设置工作线程数，`0` 自动选择，`1` 到 `32` 用于手动调节。服务监听本机回环，运费示例最多保持 128 条已接纳的连接。

[运费示例](examples/server/README.md) · [HTTP 与 JSON 手册](docs/http.md)

## 重新构建

关闭正在使用的查看器和游戏后执行。`--tools` 可以读写文件，`--host` 允许受信任的桌面模块调用系统接口，只对可信项目开启。

```powershell
.\eva.exe run --tools tools/build-server.eva
.\eva.exe run --tools tools/verify.eva -- bin/v2.3.0 EvaLocal
.\eva.exe run --tools tools/build-viewer.eva
.\eva.exe run --tools tools/verify.eva -- bin/v2.3.0 EvaView
.\eva.exe run --tools tools/build.eva
.\eva.exe run --tools tools/verify.eva
.\eva.exe run --tools tools/build.eva -- examples/calculator/eva06.eva bin/v2.3.0/EvaCalc
.\eva.exe run --tools tools/build.eva -- examples/shipping-review/demo.eva bin/v2.3.0/EvaReview
.\eva.exe run --tools examples/shipping-guard/build.eva
.\eva.exe self --sdk . -o rebuilt.exe
Get-FileHash .\eva.exe, .\rebuilt.exe
```

[原生编译手册](docs/native.md) · [查看器源码说明](examples/viewer/README.md) · [计算器说明](examples/calculator/README.md) · [游戏说明](examples/fluxdrop/README.md)

`compiler/src` 存放编译器源码，`runtime` 实现语言运行时和平台调用，`evaui` 是控件库，`stdlib` 提供意图求解、ZIP、并行任务、路由、HTTP 和 JSON 模块。开发、构建和打包无需 Go、Python 或 Node。`tests/aot` 中的 PowerShell 和 JavaScript 只用于独立测试。

`eva.exe` 和 `EvaView.exe` 可以单独复制。`eva --view` 会启动与编译器同目录的 `EvaView.exe`。运行时读取外部文件的内容不会触发脚本执行。使用 `eva run` 才会有意运行脚本。开发包不含旧版 Go 实现或性能对照程序。
