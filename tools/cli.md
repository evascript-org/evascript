# EvaScript 5.0.0

Create a project with `eva new Orders --template goal`. Run `eva test Orders`,
then `eva goal Orders/assets/dispatch.goal --run "[5,3]"`. The compiler verifies
81 inputs and returns `[3,2]`. It works offline.

用 `eva new Orders --template goal` 创建工程。运行
`eva goal Orders/assets/dispatch.zh-CN.goal --run "[5,3]"` 查看中文目标的计算结果。
把 `app.json` 的 `goal` 指向 `assets/dispatch.zh-CN.goal` 后，构建、测试和打包都会先验证这份规则。

Write `(defmacro twice [x] (list '+ x x))` and `(print (twice 21))` on two lines in `demo.eva`. Use `eva expand demo.eva` to see the expansion and `eva run demo.eva` to print `42`.

把上面的两行保存为 `demo.eva`。使用 `eva expand --json demo.eva` 可查看宏的调用位置、定义位置和展开结果。完整示例和图形查看器随 Windows 离线开发包提供。

[English guide](https://github.com/evascript-org/evascript/blob/v5.0.0/docs/projects.md) · [中文指南](https://github.com/evascript-org/evascript/blob/v5.0.0/docs/projects.zh-CN.md)

Extract to a trusted directory and open a terminal there. Run the following
commands once to add the compiler to the current session and start in your home directory.

解压到可信目录，在该目录打开终端。根据操作系统选择下面的一组命令，
将编译器加入本次会话的 `PATH`，再进入个人目录。

**Windows x64 · PowerShell**

```powershell
$env:Path = "$PWD;$env:Path"
Set-Location $HOME
```

**Linux x86-64**

```sh
export PATH="$PWD:$PATH"
cd "$HOME"
```

## Your first app · 创建应用

```text
eva new Counter
cd Counter
eva build
eva test
eva pack
```

Open `dist/web/Counter.html` offline. The ZIP is in `dist/packages/`.
For another template, try `eva new Tool --template console` or choose
`desktop`, `android`, `evolution` or `goal`. Run `eva --help` to see all commands.

直接打开 `dist/web/Counter.html` 就能使用计数器。打包结果放在 `dist/packages/`。
用 `eva new Tool --template console` 创建控制台应用，也可选择
`desktop`、`android`、`evolution` 或 `goal` 模板。运行 `eva --help` 查看所有命令。

Only run tests and packages from projects you trust. The four basic commands
need just the compiler. On Windows the optional `eva pack --apk` also uses
the supplied `android/` directory, PowerShell 7.4+, JDK 17 and the Android SDK and NDK.

测试和打包会运行测试代码，请只对可信项目执行。四条基本命令只需编译器。
在 Windows 上额外生成调试 APK 时，请保留随包的 `android/` 目录，
并按指南安装 PowerShell 7.4+、JDK 17、Android SDK 和 NDK。
