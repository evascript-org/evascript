# Android 原生编译

[English](android-native.md) · [EvaUI](evaui.md) · [编译与自举](native.md)

同一个 EvaUI 工程可以共用状态、布局、事件处理和绑定函数。应用决定哪些控件变化，宿主接收触摸和按键，按控件索引局部更新，并负责计时和绘制。

## 一条命令构建调试 APK

在 Windows x64 上安装 PowerShell 7.4 或更高版本、JDK 17、Android SDK Platform 36、Build Tools 36.0.0 和 NDK 27.0.12077973。设置 `JAVA_HOME` 与 `ANDROID_SDK_ROOT`，或用 `-Jdk`、`-Sdk`、`-Ndk` 参数传本机目录。放在 SDK 的 `ndk/27.0.12077973` 下时，脚本会自动找到 NDK。

在解压后的便携 SDK 根目录执行，也可以在已经编译出 `eva.exe` 的源码根目录执行。

```powershell
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/pocket/page.eva -ApplicationId org.evascript.demo.pocket -Title 随手清单
```

计算器入口为 `examples/calculator/eva06.eva`，另选独立应用标识即可。[构建脚本](../android/Build.ps1)收集相对导入的模块，调用编译器，把原生实现与 [JNI 桥接](../android/native/bridge.c)链接起来。Android 的 View 和 Canvas 负责绘制。APK 最低支持 API 26，目标为 API 36，含 arm64-v8a 和 x86_64 两种架构，不申请 Android 权限。

命令返回 `Apk`、`SourceReport` 和 `Report`。每次在 `out/` 下新建目录，生成临时调试密钥并在结束时删除。两次签名和整包摘要会有差异，可分别比较 C、头文件和两份原生库。使用独立测试包名，脚本不会安装或卸载应用。

运行 `pwsh -NoProfile -File ./android/Test-Build.ps1` 检查输入摘要、缺失模块、双架构原生库、对齐和签名。加 `-GenerateOnly` 可跳过 Android 工具链。其他项目用 `-ProjectRoot` 指定根目录，并给出相对入口。当前构建脚本支持项目内相对模块，自定义内核另需适配器。详见[宿主说明](../android/README.md)和[许可](../android/LICENSE)。

## 生成 C 源码

在 Windows x64 便携 SDK 的解压根目录运行。两个输出目录都应为新目录。

```powershell
.\eva.exe check --android --json examples/ui/counter.eva
.\eva.exe build --android examples/ui/counter.eva -o bin/counter-native
.\eva.exe build --kernel --android examples/systems/kernel.eva -o bin/kernel-native
```

第一条命令只检查源码，返回的目标名是 `android`。检查不会执行应用或写出文件。后两条命令各输出一对源码和头文件。编译器内置了模板，这一步可以清空 PATH，无需安装 NDK、Go、Python 或浏览器。Linux x86-64 宿主可使用 `./eva-linux.elf`。

| 输入 | 输出 | 宿主调用 |
| --- | --- | --- |
| 普通 EvaUI 项目 | `eva_native.c` 和 [eva_native.h](../runtime/eva_native.h) | 创建、启动、传入事件 |
| 加上 `--kernel` 的内核项目 | `eva_kernel.c` 和 [eva_kernel.h](../runtime/eva_kernel.h) | 显式绑定导入，按原名调用函数 |

编译器自动识别包含 `:view`、`:bind`、`:update` 的入口映射。入口通过表达式生成时可显式加 `--ui`，实际结果还要经过运行时检查。单次构建只选一个目标。Android 源码目标不接受 `--host`、`--tools`、`--storage` 或 Windows 系统调用。原有的 `--web`、`--wasm` 构建仍可使用。

## 用 NDK 编译核心库

在 Windows 上把环境变量 `ANDROID_NDK_HOME` 指向已安装的 NDK。以下命令生成供 C 宿主调用的两个核心库。自定义 Java 宿主需要将 JNI 适配代码与生成的 C 文件链接进同一个共享库。

```powershell
$cc = Join-Path $env:ANDROID_NDK_HOME 'toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe'
foreach ($cpu in 'aarch64','x86_64') {
    & $cc "--target=$cpu-linux-android26" -std=c99 -O2 -ffp-contract=off -fPIC -shared `
        '-Wl,--no-undefined,-z,max-page-size=16384' bin/counter-native/eva_native.c `
        -o "bin/counter-native/$cpu.so"
    if ($LASTEXITCODE) { throw "NDK build failed for $cpu" }
}
```

编译器复用现有可移植后端的函数级指令表示。它沿用 WebAssembly 指令编码，在构建期间把每个操作静态翻译为 C 表达式、局部变量、分支与调用。生成的常量区只存放初始数据。NDK Clang 再为目标 CPU 生成机器码。运行时使用系统 C 库、虚拟内存和错误处理，不加载 Wasm 模块、解释器、JIT、JavaScript 或 WebView。

## 接入 EvaUI ABI 1

1. 向 `eva_native_create` 提供 ABI 版本、用户指针和 `open`、`paint`、`frame` 回调。可选回调 `write` 接收输出。创建时复制宿主字段，不运行应用。
2. 调用一次 `eva_native_start`。用 `open` 给出的逻辑尺寸布局。按索引保留每个 `EvaPaint` 的 15 个字段，并在回调返回前复制需要保存的字符串。后续一帧可能只更新几个控件，叠绘顺序按索引排列。
3. 将按钮索引传给 `eva_native_click`。按键通过 `eva_native_key` 传入 1 至 1023 字节标准 UTF-8 和 0 或 1 的重复标志。传输非 BMP 字符时使用标准 UTF-8 字节数组，避免 JNI 修改版 UTF-8 改变字符编码。帧延迟为零时取消定时器，`keep` 为真时保留已有定时器，到期调用 `eva_native_tick`。
4. 非负返回值包含忽略输入的情况。负值表示出错，用 `eva_native_error` 读取错误。参数错误可更正后重试。程序运行时出错后销毁并重建该实例，其他实例可继续运行。`eva_native_heap` 只统计事件结束后活动值区已使用的字节，图形、系统栈和未使用的虚拟页另计。

### 3.4 的编辑与恢复

打开[随手清单](../examples/pocket/README.md)，输入「买牛奶🥛」并添加，勾选完成。再输入一条草稿，直接关闭进程并重新打开同一安装包。已勾选的条目会恢复，尚未确认的草稿不会写入。卸载会移除本机数据。每次构建都使用新的临时调试密钥，无法直接更新用另一把密钥签名的应用。对照测试请使用独立的应用标识。

升级时一起重建原生库和 JNI 宿主。ABI 1 保留 `EvaHost` 和 `EvaPaint` 的布局。`kind` 为 4 时，`id` 是输入框标识，`text` 是绑定值，`action` 是占位提示。`flags` 的位掩码 8 和 16 分别表示禁用和隐藏。

1. 编辑时用 `eva_native_edit(app, index, text, bytes)` 传入完整新值，清空时也要提供非空指针。内容为 0 至 1023 字节标准 UTF-8，不含 NUL、回车或换行。`update` 收到 `[:input id text]`，界面以 `bind` 返回的文本为准。返回 1 表示事件已分发，0 表示已忽略，−1 表示出错。
2. 首帧结束后调用 `eva_native_checkpoint(app, dst, 1024)` 判断应用是否选择保存。先读取原存档，避免首帧的空值清除已有数据。用 `eva_native_restore(app, text, bytes)` 将 `[:restore text]` 交给应用。应用负责识别版本并完整校验。存档允许换行，同样限制为 1023 字节且不能含 NUL。
3. 后续事件结束后在回调外读取存档。返回的字节数不含尾零。正数表示有数据，内容变化时原子替换。零表示主动清除。`:checkpoint` 缺失或为 `nil` 时返回 −1，状态、内容或容量有误时返回 −2。两个负值均不会写入目标缓冲区，宿主应保留原文件。

Android 宿主使用应用私有目录并关闭备份。存档与 `:copy` 剪贴板字段相互独立。其他宿主自行决定存储方式。Wasm 测试宿主通过 `eva-input()` 取得交换区，调用 `eva-edit(index, n)`、`eva-restore(n)` 和 `eva-checkpoint()`。可参考[对照测试](../tests/aot/android-edit.cjs)。

在 Windows 上用 Node 22 或更高版本和 Visual Studio C++ Build Tools 执行 `node tests/aot/pocket.cjs ./eva.exe`，对照清单应用的 Wasm 与原生回调。加 `--portable` 可跳过 C 编译。装好上述开发工具后，执行 `pwsh -NoProfile -File ./android/Test-Host.ps1 -Native -Pocket`，用独立 JVM 进程检查 Java、JNI 和重启恢复，无需连接设备。

## 接入内核 ABI 1

用 `eva_kernel_import_count` 和 `eva_kernel_import` 查询所需宿主接口。用 `eva_kernel_export_count` 和 `eva_kernel_export` 查询导出。所有已定义函数保留原始 UTF-8 名称，包括连字符。外部函数只列入导入表。

宿主按声明的模块名、函数名和参数个数逐一绑定回调。漏项、重复、多给或参数个数不符都会导致创建失败。仅零导入内核可传空宿主。实例会复制回调和用户指针，指针引用的数据须在使用期间有效。

创建实例不会自动运行 `main`。显式调用 `eva_kernel_call`，给出函数名、0 至 32 个有符号 32 位整数和结果指针。调用成功状态为 0，结果自身可以为负。失败时不改结果。上面的示例显式调用零参数 `main` 得到 47。没有 `main` 的函数库也可按名称调用。

读写之前用 `eva_kernel_memory` 检查整个小端字节区间。图像长度须先用宽整数计算宽 × 高 × 每像素字节数，避免乘法溢出。宿主回调期间可访问内存和错误信息。回调返回非零或访问非法区间时，等宿主返回后再结束这次调用，以免跨越外部栈帧。

## 运行边界和复测

- 每个实例拥有独立的 128 MiB 逻辑地址空间。EvaUI 在事件之间用两个 63 MiB 半区回收值。内核自行管理偏移量。同一实例串行访问，回调期间禁止重入和销毁。
- 除法异常、越界和过深的非尾递归只终止出错实例。直接自尾调用复用栈帧。编译器限制单帧估算值为 32 KiB，运行时按 192 KiB 预算检查调用深度。实际栈用量取决于宿主与 C 编译器。死循环仍可阻塞线程。原生程序及其宿主必须可信，错误保护无法替代进程隔离。
- 单份源码上限为 8 MiB，生成的 C 文件缓冲上限为 16 MiB。先确认编译和链接成功，再单独验证 APK 的启动和实际绘制。构建和签名文件应留在源码清单之外。
- Windows 开发环境安装 Visual Studio C++ Build Tools 和 Windows SDK 后，可执行 `node tests/aot/android.cjs ./eva.exe`。添加 `--ndk <目录>`，额外核对 API 26 两种架构及 16 KiB 段对齐。使用 `--portable` 仅检查源码复建和错误诊断。Node 只在独立测试中运行参考后端和比较结果。
- [4.0 升级到 5.0 的测试](../tests/aot/arm64-device/README.md)覆盖旧存档兼容、冷启动、坏档拒绝和目标修复。运行 `node tests/aot/arm64-device/run.cjs --self-test` 可离线检查测试工具。连接模拟器或专用 USB 测试机时需显式传参。报告会标明 ARM64 是否经转译执行，并分别记录系统页大小和 ELF 段对齐。
