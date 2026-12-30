# EVS1 在 Windows、Wasm 与 Android 原生进程之间接续

只使用合成数据。测试需要 Windows x64、Node.js 22 或更高版本和支持 `evolution` 的 EvaScript 5.0 编译器。在公开仓库或解压后的 SDK 根目录运行。

~~~powershell
node ./tests/aot/evolution-android/run.cjs ./eva.exe
~~~

默认命令使用编译器内置 SDK，分别生成并运行 Windows 程序和 Wasm 模块。它还生成两份 Android AOT C 源码，检查入口和 ABI 头文件。此时 `android.executed` 为 `false`。不需要浏览器、ADB、NDK 或模拟器。

## 可选的 Android 原生验证

仅供自己的离线测试模拟器使用。先在独立用户目录、独立端口启动专用 ADB 服务和空白 AVD，打开飞行模式并确认没有网络路由。测试会核对服务版本、模拟器身份和启动标记。它拒绝真机序列号、默认 ADB 端口 5037 和不完整的参数。不要把日常设备或个人 AVD 用作测试环境。

`$env:ANDROID_HOME` 和 `$env:ANDROID_NDK_HOME` 指向本机已安装的 SDK 和 NDK。将 `$serial` 设为该专用实例的 `emulator-数字端口`，`$adbPort` 设为该实例已经在用的专用 ADB 服务端口。控制台端口须为 5554 至 5682 范围的偶数。支持 x86_64、arm64-v8a 和 API 26 以上的离线模拟器。

~~~powershell
node ./tests/aot/evolution-android/run.cjs ./eva.exe --android $env:ANDROID_HOME $env:ANDROID_NDK_HOME $serial $adbPort
~~~

脚本按该模拟器的 ABI 用 NDK clang 编译两个独立的原生程序。每次调用都启动一个新进程，直接执行生成的 C 代码。它只向指定模拟器的随机临时目录传送这两个程序，核验 SHA-256 后运行，最后清除本次文件。不会安装 APK、下载工具或修改系统设置。模拟器与 ADB 的启动、关闭由调用者负责。

## 复核输出

[relay.eva](relay.eva) 在 Windows 生成第 2 次修订的整数状态。Android 和 Wasm 直接读取这份 EVS1，推演 14 条输入路径，将状态转换为带 `amount` 和 `lane` 字段的映射。独立的 [sink.eva](sink.eva) 只声明新版 `current` 和 `handoff`，用各端实际输出继续运行。Windows 接收进程会再次接续外部生成的快照。[receiver.c](receiver.c) 只负责 ABI 调用和转发宿主回调。

| 检查 | 预期 |
| --- | --- |
| 启动、提交、接收 | EVS1 依次为 82、132、143 字节，修订号依次为 2、4、5 |
| 正常投递 | 按顺序仅有 `evt-1`、`evt-3`、`evt-5`、`evt-6` |
| 两次重试 | 均为 `duplicate-effect`，无新增通知 |
| 恢复后再次保存 | 快照逐字节相同 |
| 复制身份向量、版本错误、坏帧 | 依次为 `stale`、`version`、`frame`，无投递 |
| 动态回调在迁移中尝试投递 | 运行时阻止调用，无投递，原生库返回 `-3` |
| 同一通道、版本和修订号，生产者从未发送通知 | 空账本的 v1 和 v2 帧分别为 60 和 99 字节。只读接收 v2 可原样保存 |
| 用上述空账本尝试切换或继续计数 | 两个入口均返回 `["invalid","ledger",[]]`，返回 0 字节，宿主收到 0 次投递 |

成功时标准输出只有一份 JSON，含 13 条记录。比较 `windows`、`wasm` 和启用设备时的 `android.rows`，三者应为相同的 SHA-256。用 Node 对 `JSON.stringify(report.rows)` 的 UTF-8 字节计算摘要即可复核。表中 `effects` 是宿主实际收到的内容。测试还会比较各端的原始快照与回执。失败时返回非零退出码。

空账本可以是合法的 EVS1 数据。本例要求当前计数对应的事件已经记账。`bridge` 与 `continue` 先用输入 0 试探，不投递试探结果。只有收到 `duplicate-effect`、会话未变且通知为空时，才从原会话前进。下一步通过检查并成功编码快照后才调用宿主。宿主收到 0 字节时应保留原快照。

防重只覆盖当前快照里已有的 ID。两个进程从同一份旧快照各自前进，仍可能产生相同的新通知。实际应用需由宿主管理可信的最新快照、单写者和按 ID 幂等投递。帧校验可以检测损坏，不能认证来源。

本测试验证离线数据接续与原生计算，不涉及移动界面、运行中替换机器码或真实外部服务。
