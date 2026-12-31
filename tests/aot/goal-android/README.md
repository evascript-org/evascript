# 两个工位分配四个工时

甲、乙各申请 0 到 4 个工时。给两个工位的总数最多为 4，各自不能超过申请量。先使两边未满足需求的平方和最小，若有并列，再优先满足指定工位。

[目标声明](workshop.eva) 提供整数范围、约束和目标，没有历史程序、答案表或训练样本。两个目标只有最后一项优先级不同。例如两地申请 `[1,4]` 时，优先满足甲得到 `[1,3]`，优先满足乙得到 `[0,4]`。两者都满足硬约束，且缺口平方和均为 1。这个差别让测试能检测只检查可行性、忽略优先级的实现。

## 本机运行

在公开仓库或离线 SDK 根目录运行，使用 Node.js 22 或更高版本。首条命令只运行独立判据。第二条在 Windows x64 和 Wasm 上检查输入传递，兼容 preview.3，输出 `mode: "transport"`。其余命令需要支持 `goal` 和 `std/goal` 的编译器。

```powershell
node ./tests/aot/goal-android/oracle.cjs
node ./tests/aot/goal-android/run.cjs ./eva.exe --prepare
node ./tests/aot/goal-android/run.cjs ./eva.exe
node ./tests/aot/goal-android/run.cjs ./eva.exe --text
node ./tests/aot/goal-android/run.cjs ./eva.exe --host-c
```

默认完整验收只运行 Windows 程序与 Wasm，无需 Visual Studio 或 Android 工具。仅在指定 `--host-c`、`--arm64` 或 `--android` 时才生成 Android AOT C。`--host-c` 用 Visual Studio x64 C++ 工具和 Windows SDK 编译并实际运行上述 C。各轮使用 `workspace.cjs` 在临时目录下新建独占目录，退出前核对目录身份并清理。命令成功时标准输出为一份 JSON，失败时退出码非零。

## 复核目标与修复

1. [独立 JS 判据](oracle.cjs) 遍历 25 个输入、每个输入 25 个输出，共有 190 个可行组合。它先选用满可用工时的方案，再比较两个工位的缺口差。总缺口给定时，缺口差最小等价于平方和最小。判据还对每个可行输出复算平方和与优先级。两种优先级在 6 个输入上产生不同答案。
2. 每端都试验两种切换方向。`g/maintain` 从空起点创建程序，再用相反优先级的目标执行 `g/check`。它应在 `[1,4]` 报告第二项目标次优，`g/checked-source` 拒绝导出。接着按新优先级调用 `g/maintain`，验证结果与 `g/repair` 相同，重新检查全域后才导出。三次维护依次返回 `created`、`repaired`、`kept`。最后一次搜索量为零。JS 判据还逐条复核学习时收到的反例和分数。
3. 另验超额分配、缺失输入、不可行目标、优先级不明确、零搜索预算，以及联合枚举限额 624 小于所需 625 的情况。两种切换都在拒绝后再调用旧程序。无解的修复失败时不得交出程序或决策，旧程序仍需处理两个请求，且重新通过原目标的全域检查。
4. 每端的生成源码须与 Windows 的结果逐字节一致。将最后一端实际返回的源码放入独立目录重新编译。这个目录只有生成模块和传入测试点的入口。它不导入求解器、原始目标或 JS 判据。再次在每个目标执行全部 25 项有效输入及 8 项越界、非整数或长度错误的输入，后者应返回 `nil`。
5. 每个已执行平台的 `solver` 摘要可用 `SHA256(JSON.stringify({trials:r.trials,failures:r.failures}))` 复算。`unit` 摘要对应 `SHA256(JSON.stringify(r.decisions))`，均使用 UTF-8 字节。报告中的源文件和二进制摘要用于核对构建输入。

## 观察一笔结果能说明什么

`r.failures.observation` 记录同一个无总量上限的程序在两笔申请上的表现。第一笔申请 `[2,2]` 得到正确分配，`g/observe` 只核对这 1 个输入的 25 个候选输出，返回 `observed / kept`，不生成程序。下一笔申请 `[1,4]` 时，它分配了 5 个工时。监测器报告超额，以这一反例开始重建。零预算时没有替代程序和决策，原程序仍可调用。给足预算后，替代程序须通过全部 625 个输入输出组合，交付 `[1,3]`，并接受 JS 对全部 33 个测试点的复查。

## 可选中文目标

[`workshop.goal`](workshop.goal) 用中文写出相同的甲优先目标。`--text` 在电脑上调用 `eva goal`，覆盖 `--run`、`--check`、`--repair`、`--observe`、`-o` 和 `--explain`。正确观察不写文件，超额观察后生成的替代模块还要通过独立检查。用有效程序头配上不同的函数体时，检查和修复均应拒绝，且不得写出修复文件。

脚本在 Windows 与 Wasm 分别执行从中文目标直接生成、由乙优先修复得到的两个模块。每个模块都要在 33 项输入上与甲优先的 EvaScript 版本逐项一致。可用 `SHA256(JSON.stringify(r.text.decisions))` 核对两个平台的 `textUnits` 摘要。只想试一次输入时可以运行以下命令。

```powershell
.\eva.exe goal .\tests\aot\goal-android\workshop.goal --run "[1,4]" --explain
```

## 可选 Android 验收

Windows 上指定本地 Android NDK 可以单独交叉编译 ARM64。只有显式传入 `--android` 才会调用 ADB。仅使用已启动、独占、无个人数据的离线模拟器、独立 ADB 服务及其端口。两个命令中的变量由调用者设置。

```powershell
node ./tests/aot/goal-android/run.cjs ./eva.exe --arm64 $ndk
node ./tests/aot/goal-android/run.cjs ./eva.exe --host-c --arm64 $ndk --android $sdk $ndk $serial $privatePort
```

准备好飞行模式并等路由表清空后再运行。入口复用 [设备检查](../evolution-android/device.cjs)，只接受显式的 `emulator-端口` 序列号和独立服务端口，拒绝默认 5037。它核对模拟器身份、离线状态、设备端 ELF 摘要与加载段对齐，运行结束移除本轮接收器。不会启动模拟器、修改设备设置、安装 APK 或下载工具。

`android.executed` 指示是否实际执行设备程序。`arm64.compiled` 只说明交叉编译和 16 KB 加载段对齐检查通过。设备上的真实页大小见 `android.pageBytes`。
