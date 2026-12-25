# EvaView

EvaView 是用 EvaScript 编写的 Windows x64 源码查看器。它把一个 `.eva` 文件显示为原文、简洁表达式或带分支连线的图解。所有视图只读，不执行当前打开的代码，也不加载它声明的模块。

## 开始

首次从本仓库构建时，按[项目首页](../../README.zh-CN.md)生成 `eva.exe`，再运行 `.\eva.exe run --tools tools/build-viewer.eva`。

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

## 打开项目

点击右上角的「打开文件夹」或按 Ctrl+Shift+O，选择本地目录。也可以把文件夹拖进窗口，或直接将路径传给 `EvaView.exe`。取消选择会保留当前文档。

左侧先列出子目录，再列出 `.eva` 文件。点击文件夹可展开或折叠，点击文件可切换文档。根目录有源码时会打开按名称排序的第一份，没有源码时显示目录路径和操作提示。打开其他文件、查看器源码或计算器示例会退出目录树。

F5 重新读取当前文件和已经展开的目录，保留仍存在的分支。文件读取失败时保留最后一次成功显示的内容，并在底栏提示原因。目录树按需枚举，跳过重解析点，最多显示 4,096 个条目，最多展开 64 层。

应用图标已内嵌在 EXE 中。单独复制 `EvaView.exe` 即可使用。重新构建时，编译器从 [EvaView.ico](assets/EvaView.ico) 写入 16 至 256 像素的十个图像，资源管理器、任务栏和窗口共用这组图标。

## 读懂一笔运算

1. 选择「计算器示例」，点击 `200 + 10%`。右侧依次显示 `ratio = 0.1`、`operand = 20`、`valid = true`。第 11 行返回 `220`。
2. 选择 `100 ÷ 20`，返回值 `5` 对应第 14 行。切换到 `100 ÷ 0`，`valid` 变为 `false`，第 9 行直接返回 `nil`。
3. 按 Ctrl+1 查看原始表达式。再按 Ctrl+2 和 Ctrl+3 查看同一行在其他视图里的位置。

数值来自 [model.eva](model.eva) 在启动时调用编进程序的 [calculate](../calculator/arithmetic.eva)。源码行由查看器根据绑定名、运算符和返回分支定位。该示例只标注这一个函数，无法跟踪任意外部程序。只有当前文件和内置样本逐字节一致时才提供五个算式。改变空白或换行后按 F5，标注也会消失。

## 操作

| 操作 | 快捷键或鼠标 |
| --- | --- |
| 切换 Eva、Clean、Visual | Ctrl+1、Ctrl+2、Ctrl+3 |
| 打开文件夹 | Ctrl+Shift+O，或拖入文件夹 |
| 打开单个文件、刷新 | Ctrl+O、F5。可拖入窗口或拖至 EXE 图标 |
| 切换同目录文件、跳转定义 | 左侧列表、翻页按钮或侧栏滚轮 |
| 搜索当前视图 | Ctrl+F。按 Enter、F3 搜索下一项，按住 Shift 搜索上一项 |
| 选择和复制 | 鼠标拖选、Ctrl+A、Ctrl+C。右上角按钮复制整个当前视图 |
| 滚动和翻页 | 滚轮、Shift+滚轮、方向键、Page Up、Page Down、Home、End、拖动滚动条 |
| 调整字号 | A−、A+、Ctrl+滚轮、Ctrl+加减号。Ctrl+0 恢复 16 px |
| 清除搜索、选择和试算 | Esc |

Clean 用缩进和中缀运算表示结构，保留减法、除法等操作的嵌套顺序。Visual 用同一组行号和分支数据绘图。结构视图仅供阅读，把它们复制出来不会得到可执行的 Eva 源码。源文件一行对应多个节点时，切回结构视图会跳到第一处。空行和注释会定位至附近的表达式。

接受无 NUL 的 UTF-8 文本，支持 BOM、LF、CRLF 和 CR。上限为 512 KiB。读取时内部统一为 LF，磁盘原文保持不变。当前目录最多列出 4,096 个文件。表达式残缺、超过 256 层、超过 32,000 个投影行或任一结构视图超出 2 MiB 时，查看器会保留源码并标出原因。此处只做语法结构检查，完整编译检查请用 `eva check`。

## 源码位置

| 模块 | 职责 |
| --- | --- |
| [viewer.eva](viewer.eva) | 普通脚本入口，组合界面、按键、算式和配色 |
| [layout.eva](layout.eva) · [model.eva](model.eva) | 可点击控件、快捷键、实例计算 |
| [syntax.eva](syntax.eva) · [zh-CN.eva](zh-CN.eva) | 关键字、颜色和本地化文案 |
| [desktop.eva](desktop.eva) | 显式声明原生桌面宿主，嵌入受信任的两个样本 |
| [tree.eva](native/tree.eva) · [folder.eva](../../evaui/native/folder.eva) | 目录枚举、展开与选中状态、Windows 文件夹选择器 |
| [reader.eva](native/reader.eva) · [format.eva](native/format.eva) · [projection.eva](native/projection.eva) | 只读语法树、表达式排版和双视图投影 |
| [document.eva](native/document.eva) · [navigation.eva](native/navigation.eva) · [files.eva](native/files.eva) | 行索引、UTF-8、搜索、选区和本地文件 |
| [chrome.eva](native/chrome.eva) · [render.eva](native/render.eva) · [actions.eva](native/actions.eva) | 界面、代码绘制和事件处理 |
| [window.eva](native/window.eva) · [EvaUI 原生组件](../../evaui/native) | Win32 消息、文件对话框、输入法、剪贴板和绘制 |

## 构建

在有 `eva.exe` 的目录执行。单独的查看器源码压缩包也可以配合 1.6.0 编译器使用。更新原地 EXE 前先关闭它。

```powershell
.\eva.exe check --host examples/viewer/desktop.eva examples/viewer/viewer.eva
.\eva.exe build --host examples/viewer/desktop.eva examples/viewer/viewer.eva -o EvaView.exe
.\eva.exe run --tools tools/build-viewer.eva
```

第三条命令同时更新根目录的 EXE，生成 `bin/v1.6.0/EvaView.exe` 和带源码的 `EvaView.zip`。指定 `-- out/EvaView` 即可只写自定义路径。`--host` 是有系统调用权限的可信模块，只能用于可信源码。

## 无界面验证

```powershell
.\EvaView.exe --demo --view visual --trial 5 --snapshot example.png
.\EvaView.exe --demo --trial 1 --inspect | Out-String
.\EvaView.exe --folder examples/viewer --inspect | Out-String
.\EvaView.exe --view clean --dump examples/calculator/arithmetic.eva | Out-String
.\EvaView.exe --window-test | Out-String
```

`--inspect` 报告当前文件、行号、命中数和试算结果。`--dump` 仅输出当前视图文本。`--window-test` 创建隐藏的真实窗口，检查控件和导航后退出。快照支持 `--scale 1`、`1.25`、`1.5`、`1.75` 和 `2`。截图输出路径必须使用 `.png`。完整开发包另附 `node tests/aot/viewer.cjs` 作为独立回归测试。
