# 应用工程

[English](projects.md) · [语言参考](language.md) · [平台支持](targets.md)

从 EvaScript 3.5 开始，工程命令、模板和标准库都内置在编译器里。
在 Windows x64 或 Linux x86-64 上，只需一个编译器文件就能离线创建、构建、测试和打包应用。
这四个命令不依赖 Git、Node、源码仓库或本机管理脚本。额外生成 Android APK 时需要安卓工具链。

## 从下载包开始

Windows x64 用户可以直接使用 [3.5.1 安装包](https://github.com/evascript-org/evascript/releases/tag/v3.5.1)。
装好后重新打开终端，运行 `eva --version`。看到 `EvaScript 3.5.1` 后，就可以跳到下方的 `eva new Counter`。

使用便携版时，从 [3.5.0 发布页](https://github.com/evascript-org/evascript/releases/tag/v3.5.0)
下载对应系统的程序并解压到可信目录。Windows 用户在 `eva.exe` 所在目录打开 PowerShell，
将当前目录加入本次会话的 `PATH`，再切换到有写入权限的位置。

```powershell
$env:Path = "$PWD;$env:Path"
Set-Location $HOME
```

Linux 用户在解压后的 `eva` 所在目录执行以下两行。

```sh
export PATH="$PWD:$PATH"
cd "$HOME"
```

在两种系统上都可以用同一组命令创建计数器。执行后直接打开 `dist/web/Counter.html`，
点击加一和重置，或使用 `+` 和 `Escape` 键。

```text
eva new Counter
cd Counter
eva build
eva test
eva pack
```

也可以在解压目录直接用 `.\eva.exe new Counter` 和 `.\eva.exe pack Counter`，
Linux 上把 `.\eva.exe` 换成 `./eva`。新建时指定一个还不存在的目录，父目录需要已存在。
名称以英文字母开头，可包含英文字母、数字、短横线和下划线，最长 64 个字符。
两种系统都保留 Windows 设备名，便于项目跨平台使用。

可在 `app.json` 声明 `"goal": "assets/dispatch.zh-CN.goal"`，路径须位于 `assets/` 下、以 `.goal` 结尾。构建、测试和打包前会自动生成或复验决策模块。可在 `src/` 中导入 `../build/goal/decision.eva`。无法完成验证时，命令停止并保留原决策。只有明确需要公开规则时才把它加入打包资源列表。

## 模板与产物

| 命令 | 默认产物，相对于应用目录 |
| --- | --- |
| `eva new Counter` 或 `eva new Counter --template web` | `dist/web/Counter.html`，内嵌 WebAssembly |
| `eva new Orders --template goal` | [根据规则生成决策](goals.zh-CN.md)，构建当前系统的原生控制台应用 |
| `eva new Relay --template evolution` | [5.0 接管示例](evolution.zh-CN.md)控制台工程，含[库存自动重建](synthesis.zh-CN.md)、队列接管、测试与跨进程示例 |
| `eva new Tool --template console` | 根据当前系统生成 `dist/windows/Tool.exe` 或 `dist/linux/Tool.elf` |
| `eva new Desk --template desktop` | `dist/windows/Desk.exe`，原生 Windows 界面 |
| `eva new Phone --template android` | `dist/android/eva_native.c` 和 `eva_native.h` |

`eva build`、`eva test`、`eva pack` 从当前目录向上查找最近的 `app.json`。
也可以显式传入应用目录，或使用 `--root 目录`。例如，在 `Tool` 的父目录执行
`eva pack Tool --target linux` 就能交叉编译并打包 Linux 程序。
三个命令都接受 `--target windows|linux|web|wasm|android` 及对应的简写，如 `--wasm`。
入口代码要支持所选平台。控制台程序可生成 `.wasm` 模块，离线网页需要界面入口。

`eva build --web src/main.eva -o preview.html` 等单文件命令仍可使用。
`eva package` 继续负责源码锁定与验收记录，`eva pack` 用于发布应用。

## 目录约定

```text
Counter/
  app.json             工程配置
  README.md            使用说明
  .gitignore           忽略构建结果和常用签名文件
  src/main.eva         入口和界面
  src/model.eva        业务逻辑
  tests/smoke.eva      可执行的测试脚本
  assets/              资源
  platforms/           平台适配
  scripts/             可选工具
  build/web/           构建中间结果
  dist/web/            可交付网页与声明的资源
  dist/packages/       Counter.zip
```

源码和测试一起提交。`build/`、`dist/` 在构建时创建，默认不进 Git。
修改 `src/model.eva` 时，应用和测试会使用同一份业务逻辑。

```json
{
  "format": "eva-app/1",
  "id": "Counter",
  "title": "Counter",
  "product": "Counter",
  "kind": "web",
  "entry": "src/main.eva",
  "assets": []
}
```

`id` 标识项目，`product` 决定产物文件名，省略时用 `id`。两者都遵守项目命名规则。
`kind` 指定默认目标，`entry` 指向 `src/` 中已有的 `.eva` 文件。
入口和资源都使用正斜线分隔的相对路径，不能包含链接、绝对路径或 `..` 等目录段。

例如，创建 `assets/logo.png` 后，在配置里写 `"assets": ["assets/logo.png"]`。
构建和打包会保留资源的相对路径。这里分发的是独立文件，应用读取资源或把资源编入 APK 仍需自行适配。

## 测试与打包

- `eva build` 编译到 `build/<目标>/`，再把成品和声明过的资源写入 `dist/<目标>/`。
  只有新建的 `build/` 会写入 `.eva-build` 归属标记。
- `eva test` 先按目标检查入口，再按目录排序，递归运行 `tests/` 下每个非隐藏的 `.eva` 文件。
  测试在当前系统运行。辅助模块放在测试目录外。没有测试、编译错误、断言失败都会返回非零退出码。
- `eva pack` 先测试，再重新构建。ZIP 只含本次产物、声明过的资源和已有的 `README.md`。
  测试失败会保留上一次成功的 ZIP。再次成功打包同一产品时，会更新 `dist/packages/<产品名>.zip`。
  需要保留多个平台的包时，先把各平台的 ZIP 分开保存。
- 配置文件上限为 1 MiB，整个无压缩 ZIP 上限为 64 MiB。大体积媒体资源可单独分发。
- 只对可信项目运行测试和打包。这两个命令会执行项目中的测试代码，不自动执行 `scripts/` 下的脚本。

## 安卓原生应用

两种系统都可以执行 `eva pack Phone`，得到包含 `native/`、安卓宿主源码、`android.json`
和构建脚本的工程包。`app.json` 的 `android` 数组首项提供显示名称和包名。

```json
{"android": [{"id": "phone", "title": "Phone", "applicationId": "org.example.phone"}]}
```

使用 `--apk` 时，请保留 Windows 发行包中与 `eva.exe` 同级的 `android/` 目录。
编译器会将其中的文件与内置源码逐一核对，再调用随包提供的脚本。
按[安卓原生编译指南](android-native.zh-CN.md)准备 PowerShell 7.4+、JDK 17、
Android SDK 平台 36、Build Tools 36 和 NDK。设置 `JAVA_HOME` 和 `ANDROID_SDK_ROOT`，
自定义 NDK 路径可用 `ANDROID_NDK_HOME`。如果 PowerShell 安装在 `Program Files\PowerShell\7` 之外，
先执行 `$env:EVASCRIPT_PWSH = (Get-Command pwsh.exe).Source`。

运行 `eva pack Phone --apk`，会额外生成 `dist/android/Phone-debug.apk`。
拿到原生工程 ZIP 的人也可解压后在工程包根目录运行 `pwsh -File ./android/Pack-Project.ps1`
生成 `app-debug.apk`。两种方式都会生成带调试签名的包，不会安装到设备。正式签名和商店发布需要另行处理。
