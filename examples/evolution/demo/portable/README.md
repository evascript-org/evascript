# 双路队列跨目标接续验收

本项验证一个具体承诺。拿到同一份 56 字节队列快照，换一种内部布局，再换一个执行目标，接下来的出票顺序、返回值、通知、时刻和每步快照都应相同。

## 运行

从公开仓库根目录运行。需要 Node.js、EvaScript 4.0 编译器和本机 C 工具链。Windows 上使用 Visual Studio Build Tools 的 x64 C++ 工作负载与 Windows SDK。脚本复用仓库内的 [C 宿主构建助手](../../../../tests/aot/native-host.cjs)。

~~~powershell
node ./examples/evolution/demo/portable/run.cjs | ConvertFrom-Json | Select-Object -ExpandProperty summary | ConvertTo-Json
~~~

如需检查 Android 产物，可以显式传入已安装的 NDK 根目录。以下命令同时指定编译器和已存在的临时父目录。省略 `--ndk` 时只验收 Wasm 与本机 C 程序，结果中的 `android.compiled` 为 `false`。

~~~powershell
node ./examples/evolution/demo/portable/run.cjs ./eva.exe $env:TEMP --ndk $env:ANDROID_NDK_HOME
~~~

标准输出为一个 JSON 对象。脚本不安装工具、操作设备或生成 APK。试验在唯一临时目录内运行，全部完成或失败后均核对归属并清理。需留存时可以把标准输出重定向到自己的报告文件。

## 怎样接续

1. 先执行上级目录的[公开接管演示](../README.md)，取得真实策略结果、动作、交接时刻和原有回执。第 8 步原记录只有状态令牌，脚本从满队状态中找出唯一未列入动作表的入队票号，再用原令牌摘要校验。
2. [构建脚本](build.cjs) 直接读取 [linear.eva](../linear.eva)、[ring.eva](../ring.eva) 和 [protocol.eva](../protocol.eva)。每个布局和协议在临时目录里组成一个内核。它先复核源文件及 Wasm 与原演示的摘要，再用 `build --android --kernel` 从同一输入生成 C。生成的头文件必须与公开的 [EvaKernel ABI 1](../../../../runtime/eva_kernel.h) 相符。
3. 本机 C 编译器将生成的内核与[独立接收程序](receiver.c)一起编译。该程序通过标准输入接收十六进制快照和动作，冷启时使用 `-`。它只调用内核导出的函数并记录通知，不实现队列业务。每一行响应都携带完整的快照。
4. [验收脚本](run.cjs) 对比四条完整基线，并在时刻 10、12、20、22 分别从 Wasm 交给新建的原生进程，或从原生进程交给新建的 Wasm 实例。每次同时更换布局。恢复时必须没有通知，后续所有字节和事件均与未中断的参考执行对照。另做两次往返，时刻 10 从线性布局交给另一目标的环形布局，时刻 12 再交回。
5. 启用 NDK 时，为每个布局编译 Android API 26 的 arm64-v8a、x86_64 共享库，并分别链接一个依赖该库的 PIE 接收程序。检查 ELF 架构、动态依赖、ABI 符号、加载段对齐、RELRO 和不可执行栈。只读取生成物，不尝试执行 Android 程序。

## 复核要点

| 证据 | 预期 |
| --- | --- |
| `summary` | 4 条基线各 23 步，16 次跨目标接续、112 次后续调用、2 条往返 |
| `frames[0]` | 时刻 10 两队均满，56 字节，SHA-256 为 `217dc4229703d2f910f016aad8bab300ca068af6185e7a8e8300bb2a701e1abb` |
| `samples` | 时刻 10 两个方向的原始输入、13 次后续操作和 14 行响应，含恢复首行 |
| `roundTrips` | 时刻 12 连续运行的环形队头为 `[1,1]`，中途接管的为 `[0,1]`，交回线性布局后为 `[0,0]`。三份逻辑快照一致 |
| `refused` | 截短、加长、格式、时刻、负计数、窗口、容量、票号、空位填充共 9 类损坏。36 次拒绝后状态均保持初始值，未产生通知 |
| `android.builds` | 启用 NDK 时含 4 个共享库和 4 个接收程序的检查结果，全部 LOAD 段至少按 16 KiB 对齐。`run.cjs` 输出的 `android.executed` 始终为 `false` |

最终时刻 22，实际票号为 101、201、102、202、103、203、104、204、105、205、106。最后一次对空队列的调用返回 0，不推进时刻。`files` 记录本轮输入与生成物的摘要。本机可执行文件可能含链接器时间戳，跨次比较应以状态、事件和轨迹为准。

上述命令实跑 Node WebAssembly 与 Windows x64 本机进程。原生一侧每次都创建新进程并恢复逻辑状态。这里没有替换运行中进程的机器码。同进程原子切换与一次性路由预留由[上级演示](../README.md)单独验证。

## 另行选择的 Android 36 模拟器验收

只有 [android.cjs](android.cjs) 启动临时模拟器。默认的 `run.cjs` 即使传入 NDK 也只编译 Android 目标。请在 Windows 上准备 PowerShell 7.4 以上、Android SDK 的 platform-tools、emulator、已安装的 API 36 Google Play x86_64 镜像和 NDK，启用本机已有的虚拟化支持。下例中 `$consolePort` 为未占用的偶数端口，范围 5554 至 5682，下一端口也需空闲。`$adbPort` 必须是另一个空闲端口，禁止使用 5037。

~~~powershell
node ./examples/evolution/demo/portable/android.cjs ./eva.exe $env:TEMP $env:ANDROID_NDK_HOME $env:ANDROID_HOME $consolePort $adbPort
~~~

[启动脚本](isolated.ps1) 用新建用户目录、随机 AVD 名称、独立 ADB 服务及临时密钥。它禁用窗口、快照、音频、USB 设备选择和自动连接。脚本核对进程、端口、启动时间、AVD 名称与架构，开启飞行模式并检查路由为空。它只向这个临时实例传送接收器、共享库和合成输入，核对设备上的 SHA-256，直接以 shell 身份启动接收器，不安装应用。测试后关闭本轮进程并确认端口释放。若无法确认停机，保留目录并报错，避免误删仍在使用的镜像。

两种布局各接收对方的 Wasm 快照，分别从时刻 10、12、20、22 继续。`android.device.checks` 中每组都包含原始响应 `rows`、操作 `ops` 和输入文件摘要 `inputHash`。预期 8 组共 56 次 Android 后续调用，加上 8 行恢复回执共 64 行。每个时刻 10 的案例还会在时刻 12 把 Android 产生的快照交回新建的 Wasm 实例，合计再核对 22 次调用。

`android.executedAbis` 只列出实跑的架构。`android.device.session` 包含临时序列号、端口、受测文件摘要和停机记录。Windows 上遇到短暂的日志文件占用会限时重试，先处理日志，最后回收原始回执。`android.device.cleaned` 仅在清理完成后写入输出。此项验证 x86_64 原生进程的状态接续。arm64-v8a 仅完成交叉编译与 ELF 检查，未验证实体手机、APK 或应用内热更新。
