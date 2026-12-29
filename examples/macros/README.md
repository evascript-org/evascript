# 自定义宏实验 · 一份库存算几次

需要 EvaScript **3.6.0-preview.1**。以下命令从离线 SDK 根目录运行。仅有命令行版时，请把 [main.eva](main.eva) 和 [rules.eva](rules.eva) 放在同一个目录，修改命令中的文件路径。

```powershell
.\eva.exe check examples\macros\main.eva
.\eva.exe run examples\macros\main.eva
.\eva.exe expand examples\macros\main.eva
```

程序会打印五行。

```text
读取库存
剩余 7
翻倍 14
嵌套 12
原样 (rule/twice 21)
```

## 跟着展开结果读源码

1. 在 [rules.eva](rules.eva) 里看 `consume`。反引号开始模板，`~available` 和 `~cost` 将调用方的表达式放进去。生成的 `let` 只调用一次 `read-stock`。
2. 在 [main.eva](main.eva) 里看 `stock`。调用者用它表示扣除量 3，模板内部用同名变量表示库存 10。编译器给模板名字附加作用域，两个变量各自保留原意。计算还使用规则模块内部的 `remaining`，即使调用者也定义了同名函数。
3. `当` 只执行选中的分支。`& 其余` 收集后续动作，`~@其余` 把这些动作逐个插入 `do`。
4. `twice` 复制的是一段语法。`(rule/twice (rule/twice 3))` 触发三次展开。最后一行用了引号，里面的调用只作为数据打印。

Windows 上可在 EvaView 打开[随附的展开记录](expanded.json)。第 3 步能看到 `当` 内部的 `twice`，第 5 至 7 步展示嵌套复制。省略 `--step` 可查看全部步骤。

```powershell
.\EvaView.exe --expansion examples\macros\expanded.json --step 3
.\EvaView.exe --view visual examples\macros\rules.eva
```

## 自己改一次

在副本中把 `(rule/twice left)` 换成 `(rule/twice (read-stock))`，再用 `eva run`。现在整段程序打印三次“读取库存”，其中有两次来自 `twice`。若希望只读取一次，可先做局部绑定，再传入变量。

```eva
(let [value (read-stock)]
  (print "翻倍" (rule/twice value)))
```

编辑后需要重新生成记录。下例通过 Windows 的命令重定向保留编译器输出的 UTF-8 字节。请选用尚不存在的输出文件名。

```powershell
cmd /d /c ".\eva.exe expand --json examples\macros\main.eva > my-expansion.json"
.\EvaView.exe --expansion my-expansion.json
```

Linux 上可用 `./eva expand --json examples/macros/main.eva`。`expand` 只展开语法，完整的名称、类型和目标检查用 `check`。展开记录会包含源码文本和字面量。分享之前请检查内容。界面只读展示记录，位置来自生成时的源码，编辑之后可能已经变化。

[完整语法与限制](../../docs/macros.md) · [自动测试](../../tests/aot/macros.cjs)
