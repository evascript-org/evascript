# EvaView

EvaView 是用 EvaScript 实现的 Windows x64 桌面程序。可以查看单个文件、浏览整个项目，或选中一个业务场景追到运行记录与验收结果。打开陌生文件夹只在本机建索引，不会执行项目。

## 查看性能热点

从 SDK 根目录执行 `.\eva.exe run --profile sample.json examples/profile.eva`，再运行 `.\EvaView.exe --profile sample.json`。每次采集都要指定新的文件名。可以按 CPU、耗时、内存或任务查找问题。示例中的 `census` 会等待一组区域计算，等待时间算入耗时，工作线程的 CPU 开销单独留在协调线程统计之外。Windows 记录线程周期，Linux 记录线程 CPU 纳秒。详见[采集说明](../../docs/profile.md)。

## 查看自定义宏的展开

从 SDK 根目录运行 `.\EvaView.exe --expansion examples\macros\expanded.json --step 3`。这里展示了调用处、定义处、展开前后的表达式和父调用。省略 `--step 3` 可查看全部步骤。打开 [rules.eva](../macros/rules.eva) 后切到“图解”，可对照宏定义与模板。记录保留生成当时的内容，改动源码后按[示例说明](../macros/README.md)重新生成。

## 从回执追到两版规则

在完整 SDK 中双击 **OpenReplay.exe**，从第 14 笔退到第 6、4 笔。单独使用 EvaView 可执行 `EvaView.exe --timeline record.json --pin <sha256> --project <计划目录> --step 4`。打开记录不运行项目，源码过期后只关闭定位。详情见[双版本回放](../../docs/timeline.zh-CN.md)。

## 从任意函数看可能的行为

```powershell
.\EvaView.exe --folder examples/appointments --graph behavior --focus service.eva::post --page rules --case 60
.\EvaView.exe --folder examples/calculator --graph behavior --focus model.eva::evaluate
```

打开「行为地图」，从入口沿调用、函数引用和回调看判断、失败、读取、外部操作、结果与待确认的调用。用上下键切换，按 Page Up 或 Page Down 翻页。预约样例中第 60 个条件是 `minutes >= threshold`。点两条记录，分别查看第 980 步和第 1318 步的实际取值。选取其他函数后可从新入口继续追踪。

地图只读当前项目，路径代表可能性。执行记录按文件和行关联，同一行多个表达式会共享位置。没有录制、文件已变化或记录无效时，不能据此断定某个条件实际走了哪条分支。加 `--dump` 可导出[静态行为与定位数据](https://github.com/evascript-org/evascript/blob/main/docs/project-index.md#behavior-sites)。

## 跟着一次预约操作走

```powershell
.\EvaView.exe --folder examples/appointments
.\EvaView.exe --folder examples/loans
```

预约项目默认打开「应用审查 → 场景总览」。点击「提前 719 分钟」与「提前 720 分钟」切换同一笔合成预约。下方四张卡片可以直接进入对应的界面、判断、数据库事务和验收样本。

| 要核对的内容 | 在 `--folder examples/appointments` 后追加 |
| --- | --- |
| 点击取消后哪些控件重绘 | `--graph journey --case 0 --step components` |
| 提前 719 分钟为什么被拒绝 | `--graph journey --case 0 --step debug` |
| 提前 720 分钟确认后余位如何变化 | `--graph journey --case 1 --step data` |
| 新规则影响了哪些样本 | `--graph journey --case 1 --step changes` |
| 取消策略有哪些调用方 | `--graph journey --case 0 --step calls` |
| 本地包、任务耗时、目标平台 | `--graph packages`、`--graph tasks`、`--graph targets` |

这些卡片把相同条件下的不同实验连接起来。内存预览、编译器自动追踪、隔离 SQLite 和独立验收各自保留来源。刷新按 F5，证据过期后链接失效。没有运行记录时，项目图仍能显示可能的调用。详情见[关联格式](../../docs/contracts.md)和[实际运行预约应用](../appointments/README.md)。

在完整源码树或开发包中执行 `.\eva.exe run --tools tools/release.eva -- demo returns auto recorded`，可进入早期的[结算与售后审查](../returns/README.md)。`--release plan.json` 和 `--release result.json` 支持查看已生成的发布计划和结果。只有发布工具启动的审批窗口可以返回本次决定。

## 开始

首次从本仓库构建时，按[项目首页](../../README.md)生成 `eva.exe`，再运行 `.\eva.exe run --tools tools/build-viewer.eva`。便携开发包已包含编译器和查看器。

双击 `EvaView.exe`，或从仓库和完整开发包的根目录运行下面的命令。单独复制查看器 EXE 也能阅读内置的计算器函数和查看器入口。

```powershell
.\eva.exe --view
.\eva.exe --view examples/viewer
.\EvaView.exe --folder "examples/calculator"
.\eva.exe --view examples/viewer/viewer.eva
.\EvaView.exe --demo --view visual --trial 1
.\EvaView.exe --view clean --find operand examples/calculator/arithmetic.eva
.\EvaView.exe --self
```

直接使用 `eva run file.eva` 会执行程序。阅读外来文件时，请打开 EvaView 或使用 `eva --view file.eva`。

## 审查运费 API

```powershell
.\EvaView.exe --review
.\EvaView.exe --review --page study
```

第一条命令打开一次真实的两轮修复。第二条直接进入三题盲测。源码窗口按 Ctrl+4 可进出审查，之前的文件和选择仍保留。内置演示与正在阅读的源码互相独立。

1. **行为差异**。默认选中 #162。会员买 40 元，应免邮，第 1 轮却收了 8 元。切换第 2 轮，实收变为 0 元。点选金额格子和 GET、POST 查看不同请求。0 至 100 元的整数金额和两种身份共 202 种订单，每种检查两次。
2. **反例重放**。第 1 轮的「重放原反例」显示两次请求都符合要求。点「重新核对全部」，会发现 20 个请求漏改。可按不符合、有变化、原反例或全部筛选。方向键和滚轮逐笔移动。
3. **AI 修复过程**。切换一次修好、返工后修好和连续两次失败三组历史记录。选中第 2 轮，再点 #162 或 #199 查看模型收到的反馈订单。丢弃的修改仍可复核。
4. **需求追问**。假设新需求只明确会员买 39 元收 8 元、买 41 元免邮。`ask` 选出能区分两个方案的订单。回答后 `observe` 排除一个方案，`verify` 验证 202 种订单。以第 2 轮为例，若选择仍收 8 元，新草案只在 #162 和 #163 与原规则冲突。可以重新核对或撤回。
5. **无源码盲测**。独立判断三份随机排序的变更，全部答完才显示参考判断。可选查看本题源码。结果包含正确数、误批数、每题耗时、耗时中位数和源码查看次数。仅点击「复制匿名结果」才会写入剪贴板。

「确认符合」要求内置候选通过全量核对且没有待定的需求。人工决定按候选分开保存，可撤回。点击「复制决定」得到包含批准指纹、候选指纹、订单、重放结果和草案的 JSON。记录中的 `accepted` 始终为 `false`。关闭窗口会清除会话。任何选择都不会修改源码、批准文件或部署服务。

### 打开自己的验收记录

```powershell
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/view-review retry
.\EvaView.exe --report bin/view-review/strict-regular/trial/result.json
.\EvaView.exe --report bin/view-review/strict-regular/trial/round-1/full.json
.\eva.exe --view bin/view-review/strict-regular/trial/round-1/replay.json
```

实验目录必须是新路径。也可以从审查页选择「打开报告」，或拖入 JSON。修复目录应保留 `result.json`、`initial.json` 和 1 至 5 轮中的 `round-N/replay.json`、`round-N/full.json`。查看器按固定名称读取，逐轮核对指纹、范围、失败项、丢弃结果和最终保留版本。证据不全时可单独打开已有的完整报告。

当前只读支持指定批准指纹下的运费全量报告（`eva review` 使用 `--all --json`）和重放报告。每份 JSON 须为 UTF-8，最多 1 MiB，另需通过 JSON 深度、节点数和报告结构校验。金额、身份、状态码 200、CNY 币种和合计都需完整一致，运费为 0 至 1,000,000 的整数。币种错误等其他类型的变化请查看原始验收报告。局部结果会标明未覆盖的请求。外部记录只核对数据，不执行任何文件，也无法确认谁运行了验证器。

内置场景在窗口内用 `std/review` 重新执行随程序编译的运费函数。历史验收由独立验证器运行实际路由。窗口里重放不启动服务器，也不再次调用模型。发布前仍需重新执行受保护的全量验收。

## 打开项目

点击右上角的「打开文件夹」或按 Ctrl+Shift+O，选择本地目录。也可以把文件夹拖进窗口，或直接将路径传给 `EvaView.exe`。取消选择会保留当前文档。

打开目录即进入「项目结构」。点击子目录、文件和定义逐层查看，或切换到「模块依赖」「函数调用」。小型无环项目可总览完整依赖，大项目和有循环的项目按选中模块查看上下游。图中箭头从导入方指向目标，函数图把直接调用、引用、回调注册和无法确定目标的调用分开。点击重复调用的次数可展开位置列表。

```powershell
.\EvaView.exe --folder examples/calculator --graph dependencies
.\EvaView.exe --folder examples/fluxdrop --graph calls --focus game.eva::play
.\eva.exe inspect examples/calculator --json
```

- **计算器**有 7 个文件、49 个函数。沿 `eva06.eva` → `session.eva` → `model.eva` → `arithmetic.eva` 查看按键如何到达计算逻辑。到函数图搜索 `evaluate`，点第 41 行查看调用 `calculate` 的位置。
- **FluxDrop** 有 4 个文件、44 个函数。选择 `game.eva` 的 `play`，可以看到左右移动共用 `move`，旋转的两个方向共用 `rotate`，点第 157 行可定位到直接落底的 `drop` 调用。

两例的 EvaUI 都位于选定目录外，图中保留边界。项目图只反映源码中的静态关系。调用点数与程序运行次数无关。遇到错误可打开「诊断」定位，仍可阅读其他文件。详见[索引格式与范围](../../docs/project-index.md)。

项目图在窗口重新获得焦点和跳转前检查文件变化。提示过期时按 F5 全量重新分析。进入源码后，左侧目录树按需展开，F5 重新读取当前文档和已展开的目录。读取失败时保留最后一次成功显示的内容，并在底栏提示原因。

应用图标已内嵌在 EXE 中。单独复制 `EvaView.exe` 即可使用。重新构建时，编译器从 [EvaView.ico](assets/EvaView.ico) 写入 16 至 256 像素的十个图像，资源管理器、任务栏和窗口共用这组图标。

## 查看字段来源

选择[预约项目](../booking/README.md)的目录。在项目结构里点记录声明，或切换到「字段来源」。案例列表、字段表和右侧路径共享当前选择。方向键上下切换案例，PgUp、PgDn 切换字段。点行号进入源码，Ctrl+5 返回。

```powershell
.\EvaView.exe --folder examples/booking --graph fields --case 2 --field Quote.free
.\EvaView.exe --folder examples/booking --graph fields --page failures --case 7
.\EvaView.exe --folder examples/booking --graph fields --case 10 --dump | Out-String
```

第 2 例显示两个输入怎样影响免费取消。第 7 例在解码时拒绝了文本分钟数，第 10 例在校验通过后才被业务规则拒绝。筛选后保留原始编号，从 1 开始。源码声明来自静态索引，读取点带有编译器推断的类型，本次值来自 `fields.json`。预约策略中的字段关联由编译器和运行时通过实际读取、传参和局部变量自动记录。界面说明由项目提供。

查看器只读取本地索引与记录，无法证明记录的作者或执行环境。缺少记录、源码不符、位置越界、记录截断或超限时只显示声明。按 F5 可重新扫描。`--dump` 含运行数据，分享前请检查隐私。详见[记录规范与限制](../../docs/records.md)。

## 实时调试和回放

从仓库根目录执行。实时调试需要同一目录下的 `eva.exe` 与 `EvaView.exe`。

```powershell
.\EvaView.exe --folder examples/booking --graph debug --case 2 --step 24 --compare 1
.\EvaView.exe --folder examples/booking --graph debug --page failures --case 7 --step 3
.\eva.exe debug --at policy.eva:15 examples/booking/main.eva
```

打开项目后选择「调试回放」。第 2 例比第 1 例多一分钟。中间的时间线显示实际调用与判断。右边列出当前函数的变量，点变量回到绑定步骤，用调用栈右侧的箭头查看上层参数。点「设为对照」再换案例，两个执行路径分开后不再对齐后续变量。

| 操作 | 功能 |
| --- | --- |
| ←、→ 或 F11 | 向前回看或前进一步。实时调试在最新位置按 → 才会继续单步执行 |
| 空格、F9 | 播放或暂停，设置或取消当前步骤的暂停点 |
| F10、「下个判断」 | 跳过调用，或停在下一次条件判断、匹配或拒绝 |
| F12、Ctrl+5 | 前往源码，返回调试 |
| Home、End、Page Up、Page Down | 回到起点、已记录的最后一步、向前或向后移动八步 |
| ↑、↓ | 切换已保存的案例 |

在实时窗口点「继续执行」，程序会运行到下一次命中暂停点或结束。关闭暂停中的窗口会停止本次程序。实时会话固定在同一项目。单独打开文件夹不会执行脚本。阅读[调试指南](../../docs/debug.md)可了解单脚本录制、源码核对、数据隐私和上限。

## 读懂一笔运算

1. 选择「计算器示例」，点击 `200 + 10%`。右侧依次显示 `ratio = 0.1`、`operand = 20`、`valid = true`。第 11 行返回 `220`。
2. 选择 `100 ÷ 20`，返回值 `5` 对应第 14 行。切换到 `100 ÷ 0`，`valid` 变为 `false`，第 9 行直接返回 `nil`。
3. 按 Ctrl+1 查看原始表达式。再按 Ctrl+2 和 Ctrl+3 查看同一行在其他视图里的位置。

数值来自 [model.eva](model.eva) 在启动时调用编进程序的 [calculate](../calculator/arithmetic.eva)。源码行由查看器根据绑定名、运算符和返回分支定位。这个旧示例只标注计算函数。要跟踪普通控制台项目，请使用上面的实时调试或回放功能。只有当前文件和内置样本逐字节一致时才提供五个算式。改变空白或换行后按 F5，标注也会消失。

## 操作

| 操作 | 快捷键或鼠标 |
| --- | --- |
| 切换 Eva、Clean、Visual | Ctrl+1、Ctrl+2、Ctrl+3 |
| 进出行为审查 | Ctrl+4。审查页按 Ctrl+O 选报告，F5 重新核对已载入的请求 |
| 打开文件夹 | Ctrl+Shift+O，或拖入文件夹 |
| 项目图切换、筛选、回到上一个节点 | 左右方向键、Ctrl+F、Backspace |
| 定位源码、返回项目图、重新分析 | F12、Ctrl+5、项目图中按 F5 |
| 打开单个文件、刷新 | Ctrl+O、F5。可拖入窗口或拖至 EXE 图标 |
| 切换同目录文件、跳转定义 | 左侧列表、翻页按钮或侧栏滚轮 |
| 搜索当前视图 | Ctrl+F。按 Enter、F3 搜索下一项，按住 Shift 搜索上一项 |
| 选择和复制 | 鼠标拖选、Ctrl+A、Ctrl+C。右上角按钮复制整个当前视图 |
| 滚动和翻页 | 滚轮、Shift+滚轮、方向键、Page Up、Page Down、Home、End、拖动滚动条 |
| 调整字号 | A−、A+、Ctrl+滚轮、Ctrl+加减号。Ctrl+0 恢复 16 px |
| 清除搜索、选择和试算 | Esc |

Clean 用缩进和中缀运算表示结构，保留减法、除法等操作的嵌套顺序。Visual 用同一组行号和分支数据绘图。结构视图仅供阅读，把它们复制出来不会得到可执行的 Eva 源码。源文件一行对应多个节点时，切回结构视图会跳到第一处。空行和注释会定位至附近的表达式。

接受无 NUL 的 UTF-8 文本，支持 BOM、LF、CRLF 和 CR。读取时内部统一为 LF，磁盘原文保持不变。目录、查找结果和历史记录按需增长。能否装入取决于原文、行和字符索引所需的内存。已装入的源码遇到表达式残缺、嵌套超过 256 层或结构视图内存不足时，可保留原文继续查看。此处只做语法结构检查，完整编译检查请用 `eva check`。

## 源码位置

| 模块 | 职责 |
| --- | --- |
| [viewer.eva](viewer.eva) | 普通脚本入口，组合界面、按键、算式和配色 |
| [审查会话](review/session.eva)、[意图与盲测](review/human.eva) | 决定、反例、草案与计分 |
| [行为证据](review/evidence.eva)、[修复目录](review/history.eva) | 核对报告并限制外部数据来源 |
| [审查界面](review/view.eva)、[原生宿主](native/review.eva) | 业务视图、原生绘图、窗口事件与文件读取 |
| [layout.eva](layout.eva) · [model.eva](model.eva) | 可点击控件、快捷键、实例计算 |
| [syntax.eva](syntax.eva) · [zh-CN.eva](zh-CN.eva) | 关键字、颜色和本地化文案 |
| [desktop.eva](desktop.eva) | 显式声明原生桌面宿主，嵌入受信任的两个样本 |
| [项目索引](../../compiler/src/index.eva) · [图形导航](native/project-actions.eva) · [项目绘制](native/project-frame.eva) | 模块、符号、调用关系和定位 |
| [tree.eva](native/tree.eva) · [folder.eva](../../evaui/native/folder.eva) | 目录枚举、展开与选中状态、Windows 文件夹选择器 |
| [reader.eva](native/reader.eva) · [format.eva](native/format.eva) · [projection.eva](native/projection.eva) | 只读语法树、表达式排版和双视图投影 |
| [document.eva](native/document.eva) · [navigation.eva](native/navigation.eva) · [files.eva](native/files.eva) | 行索引、UTF-8、搜索、选区和本地文件 |
| [chrome.eva](native/chrome.eva) · [render.eva](native/render.eva) · [actions.eva](native/actions.eva) | 界面、代码绘制和事件处理 |
| [window.eva](native/window.eva) · [EvaUI 原生组件](../../evaui/native) | Win32 消息、文件对话框、输入法、剪贴板和绘制 |

## 构建

在有 `eva.exe` 的目录执行。单独的查看器源码压缩包也可以配合 3.5.0 编译器使用。更新原地 EXE 前先关闭它。

```powershell
.\eva.exe check --host examples/viewer/desktop.eva examples/viewer/viewer.eva
.\eva.exe build --host examples/viewer/desktop.eva examples/viewer/viewer.eva -o EvaView.exe
.\eva.exe run --tools tools/build-viewer.eva
```

第三条命令同时更新根目录的 EXE，生成 `bin/v4.0.0/EvaView.exe` 和带源码的 `EvaView.zip`。指定 `-- out/EvaView` 即可只写自定义路径。`--host` 是有系统调用权限的可信模块，只能用于可信源码。

## 无界面验证

审查模式可使用下列命令。`--inspect` 输出逐条费用和分类，`--dump` 输出精简的判断记录。`--window-test` 在隐藏的真实窗口中检查鼠标与按键操作。

```powershell
.\EvaView.exe --review --stage flat --replay prior --inspect | Out-String
.\EvaView.exe --review --stage restored --answer 8 --dump | Out-String
.\EvaView.exe --review --page repair --snapshot bin/repair.png
.\EvaView.exe --review --window-test | Out-String
```

完整开发包可运行 `node tests/aot/viewer-review.cjs eva.exe EvaView.exe`，使用已保存的模型回复重新执行隔离验收，逐条比较界面。以下命令验证原有的源码窗口。

```powershell
.\EvaView.exe --demo --view visual --trial 5 --snapshot example.png
.\EvaView.exe --demo --trial 1 --inspect | Out-String
.\EvaView.exe --folder examples/viewer --inspect | Out-String
.\EvaView.exe --view clean --dump examples/calculator/arithmetic.eva | Out-String
.\EvaView.exe --window-test | Out-String
```

`--inspect` 报告当前文件、行号、命中数和试算结果。`--dump` 仅输出当前视图文本。`--window-test` 创建隐藏的真实窗口，检查控件和导航后退出。快照支持 `--scale 1`、`1.25`、`1.5`、`1.75` 和 `2`。截图输出路径必须使用 `.png`。完整开发包另附 `node tests/aot/viewer.cjs` 作为独立回归测试。
