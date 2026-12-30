# 从行为契约生成计数器并跨进程接管

在公开仓库或 SDK 根目录运行。依赖 Windows x64、Node.js 22 或更新版本，以及支持 `eva synth`、`std/synthesis` 和 `rebuild` 的 EvaScript 编译器。全程使用合成数据和临时目录。

~~~powershell
node ./tests/aot/synthesis-android/run.cjs ./eva.exe --prepare
node ./tests/aot/synthesis-android/run.cjs ./eva.exe
node ./tests/aot/synthesis-android/run.cjs ./eva.exe --other 3
~~~

`--prepare` 可在 5.0.0-preview.1 运行。它在 Windows 上执行旧实现，核对两组训练行、未训练状态的行为和未知动作，成功时输出 `stage: "prepared"`。这个阶段未调用合成器。

默认命令连续跑有样本和零样本两套验收，逐条比较 Windows 和 Wasm 的真实回执，并生成 Android C。每次请求使用新进程或新 Wasm 实例。成功时输出一份 JSON，`stage` 为 `synthesized`。默认共 44 条回执，`--other 3` 共 36 条。两种命令都不访问设备。

## 从给定样本生成

编译器直接从 [contract.json](contract.json) 生成模块。第二组只修改动作 2 的训练结果，默认从加 2 改成加 1，`--other 3` 则改成加 3。训练只提供计数为 9、13、21、34 的样本，接管从 1 开始。

| 操作 | 第一组 | 默认第二组 | 第二组使用 `--other 3` |
| --- | --- | --- | --- |
| Windows 旧程序执行动作 1 | 1 | 1 | 1 |
| 生成模块执行动作 2 | 3 | 2 | 4 |
| 另一个实例执行动作 1 | 4 | 3 | 5 |

每次成功前进只投递一条 `evt-计数`。动作 0 会尝试重复当前通知，应被已发账本拒绝。动作 9 没有训练行，也必须拒绝。旧版本快照和另一组程序生成的同版本快照分别检查版本和状态校验。所有拒绝都要求零输出字节和零宿主投递。

[send.eva](send.eva) 在 Windows 上调用[旧实现](legacy.eva)。12 条样本应一次拟合成功。报告核对表达式搜索次数与 CLI 一致，并检查动作 1、2 在三步以内的 14 条轨迹。动作 0 单独提供训练行，用于重试已经发出的通知。它不会加入正常前进的轨迹。报告根节点 `rows` 有 18 条接收回执。

脚本还在 Windows 单独调换第一组通知的 `id` 和 `value` 键序，验证两份生成程序的值相同、输出键序各自保留，且双向拒绝对方的包装状态。结果见 `eventOrder`。正常接收回执的每次宿主调用都检查键序。

## 从零样本生成并继续到检查深度之外

[zero.eva](zero.eva) 声明 `(rebuild :v2 :actions [] 50000)`。发送进程在空目录启动，仅用参数选择旧程序的增量。合成器从实际行为取样，再用检查发现的反例补充样本。每组的 `zero.variants[].provided` 为 0。查看 `sender.receipt` 最后一项可见拟合轮数、样本数、反例轨迹、搜索次数和轨迹检查次数。此时只学到动作 1 和 2，动作 0 和 9 都应返回 `invalid-step`。

旧程序在计数为 1 时已经投递 `evt-1` 和 `evt-13`。即使每步加 3，三步检查也只能到 10。接收端只用普通动作 2 反复恢复、前进和保存，到达 13 时必须拒绝旧通知，保留输入会话，不回调宿主，也不生成新快照。

| 每步增量 | 第几次前进遇到旧通知 | 此前成功次数 |
| --- | --- | --- |
| 2 | 6 | 5 |
| 1 | 12 | 11 |
| 3 | 4 | 3 |

两组最后一条回执都应为 `["invalid","duplicate-effect","evt-13",true,[]]`。默认 `zero.rows` 有 26 条，`--other 3` 有 18 条。

## 怎样验证接收端只依赖生成结果

[handoff.eva](handoff.eva) 是两套测试共用的 Windows 交接入口。它执行旧程序的第一步、保存 v1、投递已有通知，再用 `evolve-rebuild` 接管并保存 v2。接管本身必须没有新通知。脚本从已提交程序取出 `sy/source`，有样本时还与独立 CLI 生成的源码逐字节比较。每套均要求两个增量版本的 v1 相同、生成源码和 v2 不同。

[接收端](receive.eva) 单独编译，输入目录只有生成源码、接收模块和两个入口适配文件。旧状态带有专用标记。脚本检查它存在于 v1，消失于 v2、生成源码、Wasm 和 Android C。每份 EVS1 都检查长度，`maxFrameBytes` 必须在测试宿主的 4,096 字节缓冲区内。`windows` 和 `wasm` 是对应 `rows` 的 SHA-256。默认 `android.executed` 与 `zero.android.executed` 均为 `false`。

## 可选的 Android 原生检查

仅使用自己已启动的空白离线测试模拟器与独立 ADB 服务。配置和隔离要求见[现有 Android 验收说明](../evolution-android/README.md)。不要指定个人设备或日常模拟器。

~~~powershell
node ./tests/aot/synthesis-android/run.cjs ./eva.exe --android $env:ANDROID_HOME $env:ANDROID_NDK_HOME $serial $adbPort
~~~

复用 [device.cjs](../evolution-android/device.cjs) 与 [receiver.c](../evolution-android/receiver.c)，在同一专用模拟器依次验证两套接收端。每套的两个设备程序分别使用第一组和第二组的生成源码。Android 独立核对第一次动作 2，然后直接使用 Wasm 在该步产生的快照。此后的连续前进都读取上一个 Android 进程实际输出的快照。回执、真实通知和快照字节均与 Windows 对照。只有 `android.executed` 和 `zero.android.executed` 同为 `true` 才代表两套都完成了 Android 原生执行。命令不启动模拟器、不安装 APK。

防重范围是快照中已有的通知 ID。实际应用仍需由宿主保存最新快照并按 ID 幂等投递。该测试不提供并发写入保护或来源认证。

## 让目标端自己重建

[on-device.cjs](on-device.cjs) 复用上面的基线和设备宿主。第一条命令让 Wasm 自身完成拟合和接管。第二条还会用本机 C 编译器执行 Android AOT 生成的 C，需要 Visual Studio 的 x64 C++ 构建工具与 Windows SDK。第三条在以上检查通过后使用指定的专用离线模拟器。仅需 Wasm 和模拟器时可省略 `--host-c`。

~~~powershell
node ./tests/aot/synthesis-android/on-device.cjs ./eva.exe
node ./tests/aot/synthesis-android/on-device.cjs ./eva.exe --host-c
node ./tests/aot/synthesis-android/on-device.cjs ./eva.exe --host-c --android $env:ANDROID_HOME $env:ANDROID_NDK_HOME $serial $adbPort
~~~

1. 在空目录运行原 Windows 发送程序，取得加 2 和加 1 两种行为的参考源码、v1 和 v2 快照。
2. 在独立的临时副本中把旧程序的命令行参数固定为相应增量，把文件写入入口换成[库适配器](on-device.eva)。`zero.eva` 的旧逻辑、零样本声明、范围和预算都保留。目标进程调用 `rebuild` 时收到 0 字节，自己执行第一步、拟合、反例修正、提交和保存。输入中没有训练行、候选程序或参考快照。
3. 将目标进程返回的源码和两份 EVS1 与 Windows 原件逐字节比较。只有完全相同才在构建机上用 EvaScript 编译器编译**本次目标进程返回的源码**。Android 机器码由构建机的 NDK 生成。模拟器内部执行合成和接管，不需要安装编译器。
4. 在独立进程或 Wasm 实例中，只用刚生成的模块和接收入口，读取该目标产生的快照。逐步核对版本错误、另一程序的同版本状态、未知动作和第 6、12 次前进遇到的历史通知。每个目标都要与基线的 26 条记录相同。

报告中 `rebuilds` 含两次重建的源码与快照摘要、实际通知、拟合轮数和反例。各端的 `rebuilds` 摘要对应 `JSON.stringify(report.rebuilds)`，`rows` 摘要对应 `JSON.stringify(report.rows)`，均按 UTF-8 计算 SHA-256。`android.executed` 为 `true` 才表示两阶段都在 Android 执行，`android.files.solver` 与 `android.files.receiver` 分别记录重建进程和接收进程的 ELF 摘要。本机 C 的结果独立记入 `hostC`。
