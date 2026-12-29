# EvaScript 3.6.0-preview.1 · 编译、运行和自举

Windows x64 和 Linux x86-64 都能原生编译和自举。[平台手册](targets.md)给出从 Windows 种子生成首个 ELF、在 Linux 上继续自举及反向生成 Windows 编译器的步骤。WebAssembly 由浏览器或嵌入宿主加载。各平台支持的能力不同。

在 Windows x64 上，开发只需 `eva.exe` 和要编译的源码。它能运行脚本、生成独立 EXE、输出 WASM、打包离线网页，也能重新生成编译器自身。以下命令都在开发包或仓库根目录执行。二进制包已包含编译器。只有源码时，可以使用仓库的 `.\bootstrap\eva-1.0-windows-x64.exe self --sdk . -o eva.exe`。

## v3.5 应用、规范与离线包

运行 `.\eva.exe new Counter` 创建标准工程，再运行 `.\eva.exe build Counter`、`.\eva.exe test Counter` 和 `.\eva.exe pack Counter`。应用的源码、测试、中间文件和成品都在 `Counter/` 内。详见[应用工程指南](projects.zh-CN.md)。

运行 `.\eva.exe build --android examples/ui/counter.eva -o bin/counter-native` 生成 C 源码和 ABI 头文件。加上 `--kernel` 可导出内核函数和显式宿主回调。详见[Android 原生编译](android-native.zh-CN.md)。

解压后双击根目录的 **OpenReplay.exe**，从第 14 笔追到两版规则首次分歧。[回放指南](timeline.zh-CN.md)包含只读核验、计数器与快照恢复示例。

```powershell
.\eva.exe check --json examples/appointments/desktop.eva
.\eva.exe run --tools tools/make-sdk.eva -- bin/portable
.\bin\portable\EvaView.exe --folder examples/appointments
.\bin\portable\appointments\OpenAppointments.exe
```

选择新的输出目录。`tools/make-sdk.eva` 先核对当前编译器和源码自举产物，再按清单构建 Windows 与 Linux 编译器、查看器、服务和示例。`bin/portable/EvaScript-3.6.0-preview.1-x64.zip` 可以离线展开和复建。`eva sdk -o extracted` 只提取编译器内置的源码和运行时。

[迁移说明](migration.md) · [语言规范](language.md) · [标准库](library.md) · [诊断和追踪](contracts.md) · [预约演示](../examples/appointments/README.md) · [存储与事务](storage.md) · [组件回放](evaui.md)

## 记录与字段来源

用 `.\eva.exe run examples/booking/main.eva` 运行[预约取消示例](../examples/booking/README.md)。`record` 声明字段，`Option` 表达可选值，`Result` 表达成功和失败。`match` 检查已知的封闭分支，`let-ok` 在第一处失败时返回。详见[语言规则与示例](records.md)。

运行 `.\eva.exe run --tools tools/build-viewer.eva` 构建查看器。执行 `.\EvaView.exe --folder examples/booking --graph fields --case 2 --field Quote.free` 查看字段来源，改用 `--page failures --case 7` 检查类型错误。项目修改后，在信任源码的前提下显式执行 `.\eva.exe run --tools examples/booking/report.eva` 更新记录，再按 F5。

## 只读项目分析

`.\eva.exe inspect examples/calculator --json` 输出 [v1 项目索引](project-index.md)。`.\eva.exe --view examples/fluxdrop` 打开项目图。指定目录时查看范围内的全部模块，给 `inspect` 指定入口文件时只沿目录内的静态导入展开。打开目录不会运行项目或编译宿主扩展。

## 验收行为变更

v2.0 支持[跨项目验收和本机发布演练](release.md)。从仓库根目录执行 `.\eva.exe run --tools tools/release.eva -- demo returns auto recorded`，可在 EvaView 查看[结算与售后](../examples/returns/README.md)的行为差异、反例、模型修复和回滚结果。

v1.9 将行为审查接入 EvaView。执行 `.\eva.exe run --tools tools/build-viewer.eva` 后运行 `.\EvaView.exe --review`，或通过 `.\eva.exe --view report.json` 打开运费验收报告。可查看每笔运费、重放反例、跟踪模型修改和试拟规则。具体操作见[查看器说明](../examples/viewer/README.md)。

v1.8 的 `eva repair` 将反例交给本机模型，限制它只能提交指定模块的逐行修改。`eva replay --cases 160,162` 可以同时重放多条反例。只有在独立进程中完成全部批准范围的检查，修复才会通过。见[自动修复实测](../examples/shipping-repair/README.md)和[命令与报告](repair.md)。

v1.7 的 `eva approve` 生成批准快照，`eva review --approved` 核对已确认的规则、基线和输入，`eva replay` 可以对原反例只重放一条。验证器由 Windows x64 编译器启动。见[验收保护与重放演示](../examples/shipping-guard/README.md)和[命令与信任边界](guard.md)。

从仓库根目录运行 `.\eva.exe review examples/shipping-review/api.eva` 检查运费接口。`--json` 输出机器可读的报告，`--all` 包含行为未变的输入。查看[运费演示](../examples/shipping-review/README.md)和[验收接口说明](review.md)。

## 从观看源码开始

```powershell
.\eva.exe --view examples/viewer
.\eva.exe --view examples/viewer/viewer.eva
.\eva.exe --view examples/calculator/arithmetic.eva
.\eva.exe build --host examples/viewer/desktop.eva examples/viewer/viewer.eva -o out/EvaView.exe
.\eva.exe run --tools tools/build-viewer.eva -- out/EvaView
.\eva.exe run --tools tools/verify.eva -- out EvaView
```

`--view` 启动与编译器同目录的 `EvaView.exe`。查看器始终把选中的文件当作文本。运行未知程序时请注意，直接把路径传给 `eva.exe` 或使用 `eva run` 都会执行代码。查看器的快捷键、原生模块和限制详见[应用说明](../examples/viewer/README.md)。

### 连接可信桌面模块

`--host` 显式指定一个使用系统编程子集的 `.eva` 文件。普通应用仍按模块和命名空间编译。编译器把桌面服务和脚本链接到同一份 PE32+ GUI 程序。此选项适用于 Windows 的 `build`、`check` 和 `run`，不能和 `--kernel`、`--ui`、`--wasm` 或 `--web` 组合。常规 `import` 无法自行加载原生宿主。

| 宿主声明 | 作用 |
| --- | --- |
| `(include "./native/reader.eva")` | 相对声明文件加载另一个可信系统模块。共用符号表，同一路径只加载一次，循环引用报错 |
| `(embed DEMO-SOURCE "../calculator/arithmetic.eva")` | 将 UTF-8 原文嵌入常量池，系统模块通过偏移读取文本 |
| `(app-icon "./assets/EvaView.ico")` | 相对当前宿主文件加载 ICO，编译到 PE 的 `.rsrc` 节。一个应用可声明一组图标，组 ID 为 1 |
| `(expose document-window viewer-main 1)` | 向普通应用提供固定参数数量的函数。实现接收装有参数的向量，返回 EvaScript 值 |

`--host` 可以访问原始内存并调用系统 API。仅使用经过审阅的宿主。它与用户选择查看的文件没有加载关系。可信构建脚本可用 `(compile-file entry :windows output host)` 选择宿主。`tools/build-viewer.eva` 展示了完整用法。

EvaView 使用 `evaui/native/folder.eva` 调用 Windows 文件夹选择器。可信系统模块可用 `(win-call address arg ...)` 按 Windows x64 调用约定调用函数指针，传入最多 32 个整数或指针参数。普通脚本不提供这个接口。

## 从并行脚本开始

```powershell
.\eva.exe run examples/parallel.eva
.\eva.exe run tests/aot/parallel.eva
```

`std/parallel` 让 Windows x64 控制台脚本把一批计算交给多个原生线程。`par/map` 按原顺序返回向量，`par/try-map` 为每项保留值或错误。每组工作线程从主线程获取独立的数据快照。HTTP 服务也使用这套线程机制，各线程持有自己的连接和临时内存。接口、内存上限与使用场景见[并行和并发](parallel.md)。

## 从 HTTP 服务开始

```powershell
.\eva.exe run examples/server/check.eva
.\eva.exe build examples/server/main.eva -o bin/v3.6.0-preview.1/EvaLocal.exe
.\eva.exe run --tools tools/build-server.eva
.\eva.exe run --tools tools/verify.eva -- bin/v3.6.0-preview.1 EvaLocal
```

[标准库手册](http.md)介绍 `std/http`、`std/http/client`、`std/router` 和 `std/json`。[运费项目](../examples/server/README.md)展示如何把同一张路由表用于 Windows 上的实际服务和 WASM 中的离线业务校验。普通控制台应用显式导入网络模块即可使用相应的网络功能。运行未知脚本前需检查其来源。

## 从运行游戏开始

```powershell
.\eva.exe --version
.\eva.exe check examples/fluxdrop/main.eva
.\eva.exe run examples/fluxdrop/main.eva
```

空格直接落块，左右方向键移动，↑ 旋转，C 暂存，P 暂停。开局第一块会消掉一行，得 128 分。关闭窗口后可以继续在终端执行命令。

```powershell
.\eva.exe run --tools tools/build.eva
.\eva.exe run --tools tools/verify.eva
.\eva.exe run --tools tools/build.eva -- examples/calculator/eva06.eva bin/v3.6.0-preview.1/EvaCalc
.\eva.exe run --tools tools/verify.eva -- bin/v3.6.0-preview.1 EvaCalc
```

`tools/build.eva` 是普通 EvaScript 程序。它用 `compile-file` 调用当前编译器，分别生成 Windows 程序、WASM 和单文件 HTML。`stdlib/zip.eva` 用字节序列、CRC-32 和小端写入生成确定性的 ZIP。`tools/verify.eva` 读取成品，检查 PE 头、系统 DLL、WASM 导入、网页中嵌入的字节以及 ZIP 内容。

| 目标 | 直接生成单项的命令 |
| --- | --- |
| Windows x64 | `.\eva.exe build --windows examples/fluxdrop/main.eva -o bin/v3.6.0-preview.1/FluxDrop.exe` |
| WebAssembly | `.\eva.exe build --wasm examples/fluxdrop/main.eva -o bin/v3.6.0-preview.1/FluxDrop.wasm` |
| 离线网页 | `.\eva.exe build --web examples/fluxdrop/main.eva -o bin/v3.6.0-preview.1/FluxDrop.html` |
| 命令行程序 | `.\eva.exe build examples/orders.eva -o bin/v3.6.0-preview.1/orders.exe` |
| 文件工具 | `.\eva.exe build --tools tests/aot/files.eva -o bin/v3.6.0-preview.1/files.exe` |

`run` 先把程序编译到新建的临时目录，直接启动原生进程，等它退出后清理本次创建的文件。`--` 后的参数原样传给程序。`check` 只检查、链接并在内存中生成目标代码，不执行入口函数。文件输出会先写入同目录临时文件，完整写入并关闭后再替换原文件。

## 手工验证自举

```powershell
.\eva.exe self -o stage2.exe
.\stage2.exe self -o stage3.exe
.\stage3.exe sdk -o extracted
.\stage3.exe self --sdk extracted -o rebuilt.exe
Get-FileHash .\eva.exe, .\stage2.exe, .\stage3.exe, .\rebuilt.exe
```

`sdk` 要求新目录，以保护原有文件。`self` 默认使用自身嵌入的源码和运行时。`--sdk .` 才会从当前源码树读取修改过的文件。构建顺序由 `compiler/sources.txt` 和 `compiler/sdk.txt` 决定。PE 不写入当前时间和编译路径，ZIP 的元数据同样固定。同一版本、相同输入的四个哈希应该相同。自举复现提供一致性证据，编译器的行为还需要程序测试。

| 阶段 | 得到的能力 |
| --- | --- |
| 0.8 | 历史宿主提供文件和二进制原语。EvaScript 脚本负责导入闭包、检查、构建和输出，过渡产物仍携带旧虚拟机 |
| 0.9 | 整数、函数、尾调用、线性内存和浮点原语直接生成 PE32+ 与 WASM。`examples/systems/kernel.eva` 的两个目标都返回 47 |
| 1.0 | 编译器的系统编程子集实现自举，编译器可从自身的源码清单重新生成 |
| 1.1 | 普通脚本、模块、闭包、集合、控制流、意图、二进制标准库和 EvaUI 进入同一条原生编译路径 |
| 1.2 | 普通脚本默认推断局部类型、优化整数运算、直接传递参数并消去部分临时分配 |
| 1.3 | 为动态回调生成循环和直接调用，优化文本分支、按键处理、字段访问与记录更新 |
| 1.3.1 | 原生 EvaView、只读源码视图、显式桌面宿主和 `--view` |
| 1.3.2 | 目录树、系统文件夹选择器、Windows 应用图标资源和 `--view` 目录参数 |
| 1.4.0 | 本机 HTTP 服务、同步客户端、静态和动态路由、JSON 双向转换 |
| 1.5.0 | Windows x64 原生工作线程、并行任务组、按连接分配的多线程 HTTP 服务 |
| 1.6.0 | `eva review` 和 `std/review` 对照旧行为、新行为与独立的验收规则，给出可复查的反例 |
| 1.7.0 | `eva approve`、`eva review --approved` 和 `eva replay` 保护验收标准，定位被改动的文件，按批准版本重放反例 |
| 1.8.0 | `eva repair` 接入本机模型，逐轮重放反例、独立全量验收，保留原项目与每轮证据 |
| 1.9.0 | EvaView 按订单展示差异、反例、AI 修复记录和可撤回的人工判断 |
| 2.0.0 | 跨项目验收、DeepSeek 可选接口、构建核对、本机切换与回滚 |
| 2.1.0 | 只读项目索引、结构图、模块依赖、调用与引用、源码定位 |
| 2.2.0 | 记录、可选值、结果类型、模式匹配和字段来源 |
| 2.3.0 | 自动追踪、原生暂停与执行对照 |
| 2.4.0 | 多模块变更与分批验收，按样本重放反例 |
| 2.5.0 | 本地包、接口与能力检查，离线锁定依赖 |
| 2.6.0 | 可选 SQLite 驱动、事务、迁移、幂等重试和版本回退 |
| 2.7.0 | 自尾调用回收、任务取消、超时和运行统计 |
| 2.8.0 | EvaUI 组件、焦点、交互预览与局部重绘 |
| 2.9.0 | Linux 原生自举、目标预检和产物复现 |
| 3.0.0 | 结构化诊断、语言与库规范、场景联动、持久化桌面应用、离线 SDK |
| 3.1.0 | 通用行为地图、Windows 工作区按需提交、连接超时修正、SQLite 连接复用 |
| 3.2.0 | 双版本时间线、按快照恢复、EvaView 只读对照与静态定位 |
| 3.3.0 | Android 原生 UI 与内核 C 代码生成、显式宿主回调和实例隔离 |
| 3.4.0 | EvaUI 单行编辑、显式状态保存与 Android 原生恢复 |
| 3.6.0-preview.1 | 内置应用模板、工程构建、测试发现和跨平台打包 |

## 普通脚本的优化

```powershell
.\eva.exe check --stats examples/tail_sum.eva
.\eva.exe build --stats examples/tail_sum.eva -o bin/v3.6.0-preview.1/sum.exe
.\bin\v3.6.0-preview.1\sum.exe
```

`sum-to` 和应用里的函数走同一条编译路径，无需添加类型标注。输出 `5000050000`。`--stats` 只在编译时打印统计，不会把计时器或计数器装进程序。数值统计的是生成代码时遇到的调用点、绑定或循环，同一段代码在运行时可能执行多次，也可能从未执行。

| 机制 | 何时生效 | 遇到动态输入时 |
| --- | --- | --- |
| 类型推断 | `infer.eva` 从字面量、局部绑定、捕获值、条件分支和已知操作推断类型，在分支汇合时保留共同事实 | 动态调用结果、尚未初始化的全局值和常规入口参数保留运行时检查 |
| 整数运算 | `fast.eva` 对带标签的小整数直接执行加、减、乘、取余和比较。`loops.eva` 对部分简单的自尾递归使用寄存器或 WASM 局部变量保存整数 | 非整数、乘法溢出或更新超出精确范围时回到通用数字运算，保留当前轮尚未更新的实参 |
| 参数传递 | 静态确定的函数调用按位置直接传值。命名函数最多 32 个参数，闭包还要留一个位置传环境 | 动态调用继续检查函数和参数个数，超过直接调用上限的函数使用参数向量 |
| 临时对象 | `project.eva` 可消去只读一个字段的临时记录。`folds.eva` 为已知的集合操作生成循环。常量集合、部分回调参数和短调用的入参缓冲区可以复用 | 返回给调用者的记录、逃逸的闭包、可观察的中间集合仍然保留。未选取的字段也按原顺序求值 |

小整数范围为 −536870912 到 536870911。普通程序继续使用有限的 binary64 数值。整数循环只在 [−2⁵³, 2⁵³) 内保持无装箱状态，退出时恢复成语言值。连续求和可在遇到第一个非小整数时切回浮点累加。缩写的 `reduce` 只适用于可证明为普通加法的回调，不能跳过用户函数里的输出、异常或其他可观察行为。意图求解中的函数调用预算也必须保留。

观察 `--stats` 时，`typed-bindings` 表示推断出类型的局部绑定，`proven-int-operands` 表示已知为小整数的运算输入，`direct-calls` 包含直接生成或内联的调用点。`unboxed-functions` 记录发出无装箱循环的函数数，`scalar-projections` 记录消去的临时记录。`collection-loops`、`inline-lambdas`、`borrowed-args`、`static-sequences` 和 `folded-constants` 分别统计集合循环、内联匿名函数、复用入参、静态集合和常量折叠。

创建长度已知的集合时，编译器可以在一次受检查的分配后直接写入各项。`cached-fields` 统计带有字段位置缓存的读取点。缓存只保存索引，每次使用前都会核对当前对象的类型、长度和键。字段移动或动态字符串导致缓存失效时，仍按原有的值相等规则查找。

`tests/aot/optimizer.eva` 可以在两个版本上直接运行。`node tests/aot/differential.cjs bin/v1.2/eva.exe eva.exe` 需要另外保留 1.2 编译器，用于比对 Windows 和 WebAssembly 的结果、错误及求值顺序。

## 动态调用和业务逻辑

```powershell
.\eva.exe check --stats examples/callbacks.eva
.\eva.exe run examples/callbacks.eva
```

`examples/callbacks.eva` 把支付状态检查、折扣策略和汇总函数传给同一段处理流程。两种策略都处理三笔已付款订单，以分为单位。原价收入 4,800，促销收入 4,300，节省 500。

- `compiler/src/callbacks.eva` 在链接时为可调用对象生成调用约定和可选的加法标记。原生代码按检查过的编号读取相对地址，WASM 使用模块内部的函数表。命名函数和闭包有不同的参数布局。Windows 目标可以原位处理至多 32 个实参的间接调用，闭包还需要一个环境槽。WASM 对一至两个实参的间接调用使用 `call_indirect`。其余调用保留参数向量路径。
- `folds.eva` 对 `map`、`filter` 和 `reduce` 按原顺序求值所有实参。非空输入只在进入循环时验证回调。空输入不会触发一次本来不会发生的调用。含用户代码的回调仍逐项执行。只有内建加法和经绑定解析确认的纯加法转发函数能选用顺序累加。带意图求解器的模块保留用户函数调用预算。短小的命名回调可内联，仍按定义所在模块解析自由变量。
- `dispatch.eva` 对驻留文本使用值的唯一地址。动态字符串按种类、UTF-8 字节长度和内容比较，包含中间的空字节。取出单个 ASCII 字符时可以复用已有的字面量。`assoc` 先复制接收记录，在副本上依次写入各项，每次都检查缓存中的键和位置。旧记录仍可使用。
- 浮点路径对除零、非有限数和分配上限保留检查。短字符串在确认容量后可直接写入尚未提交的空间，超出 192 字节或遇到复杂值时采用通用格式化。提取整数部分时，绝对值达到 2⁵² 的有限 binary64 数值没有小数部分。
- `dynamic-loops`、`indirect-sites` 和 `inline-named` 分别记录动态回调循环、间接调用和内联的命名回调。`omitted-captures` 是省下的词法环境槽数。`text-tests`、`fast-lookups` 和 `record-updates` 反映文本比较、受检查的快速查找和带字面量键的记录更新。不同目标的统计不必相同。

## 读懂一份程序

```eva
(import "../examples/calculator/arithmetic.eva" :as calc)
(let [value (calc/calculate 200 "+" 10 true)]
  [(get value :operand) (get value :result)])
; => [20 220]
```

上面的相对导入以此文档所在的 `docs` 目录为基准。命令行脚本需要显式调用 `print` 输出结果。`examples/intent.eva` 演示候选求解、反例、自动追问和回答后的验证。`examples/photo_plan.eva` 只做计划推演。

| 层 | 源码 | 作用 |
| --- | --- | --- |
| 读取与模块 | `compiler/src/reader.eva`、`modules.eva`、`validate.eva` | 读取 UTF-8、解析形式、定位错误、解析相对导入、检查导出和循环依赖 |
| 普通语言 | `compiler/src/program.eva`、`intent.eva` | 局部绑定、闭包捕获、分支、管道、带标签的值和原生意图语法 |
| 后端 | `compiler/src/raw.eva`、`ops.eva`、`link.eva`、`pe.eva`、`wasm.eva` | 生成 x64 指令或 WASM 操作码，链接所需函数及外部接口 |
| 标准库 | `runtime/*.eva`、`stdlib/*.eva` | 数字、不可变集合、Unicode、二进制、意图求解、文件和归档 |
| 共享 UI | `runtime/layout.eva`、`runtime/ui.eva` | 网格布局、状态归约、控件差异、定时与更新标记 |
| Windows | `runtime/windows.eva`、`gdi.eva`、`ui-windows.eva` | Win32 事件分发、整数坐标布局、双倍采样绘制与失效区域重绘 |
| 浏览器 | `runtime/ui-wasm.eva`、`runtime/web.html` | WASM 处理游戏和布局，JavaScript 连接 DOM、键盘、计时器和剪贴板 |

GUI 入口的末值通常是含 `:state`、`:view`、`:update` 和 `:bind` 的映射。编译器识别末尾的映射字面量。若末值通过调用构造，使用 `--ui`。网页是离线 HTML，可直接用浏览器打开。独立 GUI WASM 需要 `eva.open`、`paint`、`frame`、`write` 和 `stop` 五个宿主函数。普通 CLI WASM 的导入取决于实际代码。

## 文件和二进制

```powershell
.\eva.exe run --tools tests/aot/files.eva -- bin/v3.6.0-preview.1/file-test
.\eva.exe run tests/aot/binary.eva
.\eva.exe run tests/aot/intents.eva
.\eva.exe run examples/intent.eva
```

| 范围 | 能力 |
| --- | --- |
| 两个目标 | `bytes`、`utf8`、`decode-utf8`、`count`、`get`、`slice`、`u16le`、`u32le`、`f64le`、`read-u16le`、`read-u32le`、`read-f64le` |
| 序列化 | `json`、`base64`、`crc32`、`gzip`、`stdlib/zip.eva`。gzip 与 ZIP 使用存储块，优先保证格式正确和结果可复现 |
| 文本与路径 | `split`、`replace`、`starts?`、`ends?`、`path-dir`、`path-name`、`path-join` |
| Windows 工具模式 | `args`、`sdk-dir`、`absolute`、`read-text`、`write-text`、`read-bytes`、`write-bytes`、`mkdir`、`list-dir`、`file?`、`dir?`、`exists?`、`file-size` |
| 受信构建脚本 | `(compile-file entry :web output)` 也接受 `:windows`、`:wasm` 和 `:tools`。通过 `eva run --tools` 执行，子进程直接启动编译器 |

二进制索引以字节计，文本索引以 Unicode 码点计。读取越界、非有限浮点数、无效 UTF-8 和不合范围的无符号整数都会报错。`--tools` 会把本机文件权限交给编译的程序，只对可信代码开启。`--kernel` 是编译器使用的底层子集，支持直接内存操作和 Windows 外部调用，也只用于可信代码。普通原生程序仍在当前用户身份下运行，不能充当不可信代码沙箱。

## 复测与当前限制

- `.\tests\aot\isolated.ps1` 在临时目录清空子进程 PATH。从单个编译器开始，重新导出源码、自举、构建游戏、查看器、HTTP 服务端和客户端，对比各项产物的哈希。
- `node tests/aot/workers.cjs` 验证线程绑定、错误隔离、连接回收和并发请求上限。
- `node tests/aot/suite.cjs` 运行独立的 WASM 对照与错误测试。`node tests/aot/game.cjs` 比较两个目标的游戏事件和回收行为。可设置 `$env:EVA_STRESS='5000'` 扩展到十万次以上。
- 离线页面测试使用 `node examples/fluxdrop/web_test.cjs`，需要能解析 `playwright-core` 以及与它匹配的独立 Chrome Headless Shell。设置 `$env:EVA_TEST_CALCULATOR='1'` 可在同一个无头进程里额外检查计算器。Node 和 Playwright 仅用于可选的独立测试。
- 标准 EvaUI 的 Windows GUI 程序支持 `--snapshot output.bmp Space Left` 及 `--inspect Space Left`。`--window-test 32 37` 创建隐藏的真实窗口，投递两个虚拟键，等待系统定时器后自动关闭。
- EvaView 使用独立文档控件，支持 PNG 截图和 `--window-test`。可运行 `node tests/aot/viewer.cjs` 验证文件边界、搜索、投影、试算和宿主权限。
- 当前编译器运行于 Windows x64 和 Linux x86-64。EvaView、本地包和验收控制器、Windows 桌面宿主、Windows HTTP 客户端及 SQLite 适配器目前在 Windows 上运行。Android 上由 NDK 编译的本机库通过宿主接收输入并提交绘制命令。
- 运行时采用 128 MiB 线性地址空间。UI 在事件边界根据用量切换两个 63 MiB 半区，回收不再引用的值。普通 CLI 脚本可在直接自尾调用处[回收临时对象](runtime.md)。持续增长的存活数据、缺少回收机会的循环和过大分配仍可能耗尽空间。并行任务和 HTTP 服务另有每个线程的私有内存。HTTP 服务在每次请求完成后回收该请求的临时分配。编译器当前限制单份源码为 8 MiB，单个输出缓冲区为 16 MiB。自尾调用会复用栈帧，互递归和极深的普通调用仍受平台栈限制。
- 通常的浮点显示采用 15 位有效数字。JSON 编码按回读结果最多使用 17 位有效数字。旧版解释器以最短回读文本输出浮点值。旧版的调试、诊断和所有边缘语义尚未逐项等价验证。
