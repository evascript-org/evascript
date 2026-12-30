# 用两套离线应用验证字段发现与自动接线

第一套从出票机的行为发现公开屏幕上缺少的状态。第二套给两台印刷机相同的零件，要求从整机行为找出每个零件的状态列、执行顺序和传给下一段的输入。两套都只用合成数据。每个目标独立重建、提交、保存 EVS1，再交给没有旧实现的新进程或新 Wasm 实例继续工作。

## 运行

在 Windows x64 的公开仓库或解压后的 SDK 根目录执行，需要 Node.js 22 或更新版本和支持下列语法的 EvaScript 5.0 编译器。每次成功运行向标准输出写一份 JSON。检查失败时退出码非零。两套入口都用 `workspace.cjs` 的 `area()` 创建独占临时目录，退出前核对实际路径和目录身份并清理。

默认运行 Windows 程序和 Wasm 模块，生成 Android AOT C 并核对 ABI 头文件。无需浏览器、ADB、NDK 或模拟器。

```powershell
node ./tests/aot/discovery-android/run.cjs ./eva.exe
node ./tests/aot/pipeline-android.cjs ./eva.exe
```

加 `--host-c` 会用 Visual Studio x64 C++ 工具和 Windows SDK 把生成的 C 编译成本机程序，实际运行同一组检查。两套入口共用 `tests/aot/native-host.cjs`、`tests/aot/evolution-android/receiver.c` 和 `device.cjs`。只加此参数不会访问设备。

```powershell
node ./tests/aot/discovery-android/run.cjs ./eva.exe --host-c
node ./tests/aot/pipeline-android.cjs ./eva.exe --host-c
```

仅要建立旧侧对照时，可用 5.0.0-preview.2 或更新版本执行以下命令。只有出票机支持 `--prepare`，它会跳过自动发现、生成和接收。

```powershell
node ./tests/aot/discovery-android/run.cjs ./eva.exe --prepare
node ./tests/aot/discovery-android/run.cjs ./eva.exe --prepare --host-c
```

## 出票机为什么在同一块屏幕下有不同的下一笔

出票机先打印上一笔预约的数量，再预约下一批。动作 1 预约一张，动作 2 在甲机预约两张，在乙机预约三张。两台机器的公开投影都是 `[余票, 流水号]`。

[旧实现](quota.eva) 初始有 32 张票，已预约两张。开机操作 1 打印两张票，产生 `ticket-1`、`level-30`，并登记一次低库存提醒 `level-17`。这时公开状态为 `[30, 1]`。下表的历史都从这里开始。

| 历史 | 相同之处 | 可验证的差别 |
| --- | --- | --- |
| `[1]` 和 `[2]` | 余票 29，流水号 2，打印机计数、回复和通知相同 | 待打印的 `batch` 分别为 1 和 2 或 3。再输入 1，余票分别为 28 和 27 或 26 |
| `[1,2,1]` 和 `[2,1,1]` | 每台机器上的余票、流水号和待打印数量相同 | 打印机计数不同。再输入 1，两次的回复和有序通知相同 |

对照组只提供公开投影，零样本拟合应发现 `[[29,2],1]` 存在矛盾，返回 `conflict`。它不得交付程序、替换旧会话、改变快照或投递通知。脚本还会从保留的旧会话继续实际出票，记录完整轨迹。所有状态都由合法动作到达，无需干预旧字段。

### 发现字段并恢复

[生产端](rebuild.eva) 使用 `(discover 64)`、`(compose)` 和 `(rebuild :v2 :actions [] 500000)`，不传字段名或训练样本。每个目标先独立运行探测、重建、提交和保存。脚本核对隐藏字段只有 `batch`，完整向量为 `[30,1,1]`，投影仍为 `[30,1]`。五个输出分别是余票、流水号、下批张数、回复和有序通知。扣票同时读取旧余票和旧预约量，即坐标 0 和 2。

在每台机器的 `upgrades` 记录中，`experiments` 只计主动查询，`evidence` 的下标从 0 开始，先索引 `probes`，再索引 `refinements`。测试按索引还原原始历史，要求确实是上表中产生不同余票的 `[1,1]` 与 `[2,1]`。另有三项对照。

- `observation` 核对单独探测的隐藏字段、轨迹和证据。以探测结果直接申请提交必须返回 `stale`，保留原会话和空通知。
- `sparse` 只能主动查询两次。两次回复相同，此时还看不出 `batch`。检查器用验证中已执行的失败边修正推断，最终程序须与完整探测相同。
- `restricted` 只允许读取额外字段 `printer-jitter`，要求返回 `conflict` 和 `missing-state`，旧快照不变，无程序、无写出、无投递。

目标返回的源码和快照须与 Windows 参考输出逐字节相同，才会用目标这次返回的源码在构建机编译[独立接收器](receive.eva)。接收器输入目录只含生成模块、接收逻辑和入口适配。脚本核对 Windows 可执行文件、Wasm 和 Android C 的生产端与接收端专用字符串，并记录三者摘要。每次调用都使用新进程或新 Wasm 实例。

- 同一个切点分别执行动作 1 和 2。第一次回复和通知完全相同，两份快照必须不同，下一次扣票必须符合上表。
- 分别送入 v1、用真实编码器写出的缺字段 v2、另一台机器的同版本 v2、损坏的帧和未知操作。拒绝均要求输出 0 字节、调用宿主 0 次。Windows 也不创建空结果文件。
- 连续输入 2。甲机第 7 次、乙机第 5 次到达 17 张，均已超过四步检查范围。第二个通知与开机登记的 `level-17` 重复，必须整批拒绝，保留会话，首个出票通知也不得外发。

## 印刷机怎样找到唯一的接线

[整机与模块样本](../pipeline-android.eva) 为 A、B 各提供四条标量训练行，分别用 `sy/fit` 得到两个独立程序。设某段原计数为 `s`，收到的输入为 `x`。A 把计数更新为 `s+x`，回复 `2*x`。B 把计数更新为 `s+2*x`，回复 `s+x`。每段都以更新后的计数生成 `slip-数字` 通知，值是该段实际收到的输入。

两台整机的供给顺序均为 `(compose [b a])`，整机声明使用 `(rebuild :v2 :numeric [] 200000)` 和 `(discover 32)`，没有给整机训练行。开机输入 1 后，两台屏幕均显示 `[76,4]`，都已发过 `slip-76` 和 `slip-4`。[验收脚本](../pipeline-android.cjs) 独立枚举两种模块顺序、两种列分配，以及第二段接收上一段回复或直接使用外部输入的两种情况。用旧机输入 1 和 3 的输出筛选，八种组合中每台只能留一种。

| 整机 | 执行顺序 | `order`（供给下标） | 依次读写的状态列 | 恢复后输入 5 得到的屏幕和回复 | 再换进程输入 2 |
| --- | --- | --- | --- | --- | --- |
| 正向 `relay` | A → B | `[1,0]` | 0 → 1 | `[81,24]`，14 | `[83,32]`，28 |
| 反向 `sink` | B → A | `[0,1]` | 1 → 0 | `[85,14]`，18 | `[101,18]`，32 |

两台均要求第一段读取外部输入，第二段读取阶段 0 的回复。输入 5 未用于整机探测。脚本核对独立计算、旧机、`sy/step`、提交后会话和接收进程的结果。原会话的试走分支不投递，保存的字节必须和新进程首次推进后的快照完全相同。下面的拒绝用例各自从同一切点开始。

- 旧版快照返回 `version`，异机同版本、同投影的快照返回 `state`。
- 正向输入 24 时两段都申请 `slip-100`，反向输入 76 时都申请 `slip-156`。组合步返回 `nil`，接收器返回 `invalid-step`。
- 正向输入 18 会在第二段撞上已发的 `slip-76`，反向输入 36 会在第一段撞上。两者均返回 `duplicate-effect`，索引分别为 1 和 0。整批没有投递，正向第一段的新通知也不能外发。

## 如何复核实际查询与跨端结果

`discover` 的参数限制每轮对旧机的主动查询。实际次数见 `experiments`，应等于 `probes` 长度。接线仍有多个候选时，探测器可用 `:wire` 选择能区分候选的输入，JSON 中记录为 `reason: "wire"`。接线唯一时可提前停止。判定依据是 `0 < experiments <= 32`、接线唯一且完成历史验证。两套都检查两个输入、深度 4 的所有非空历史，共 `2 + 4 + 8 + 16 = 30` 步比较。`examined` 记录验证比较次数，和主动查询分开统计。

下表是当前样例在 Windows、Wasm 和本机 C 的每端结果。快照大小和实际查询量用于复核，可能随编译器实现变化。接收次数按独立进程或新实例计，未计生产端调用。

| 用例 | 主动查询上限 | 本次实际查询 | 每台主流程的 v2 快照 | 接收成功 / 拒绝 | 接收端实际通知 |
| --- | --- | --- | --- | --- | --- |
| 出票机甲、乙 | 各 64 | 各 30 | 1363 字节 | 16 / 12 | 32 |
| 印刷机正向、反向 | 各 32 | 各 1，均为 `cover` | 797 字节 | 4 / 8 | 8 |

出票机的 `sparse` 对照各用 2 次查询和 6 条回灌轨迹。`restricted` 上限各 64，本次各用 5 次确认缺字段。所有拒绝均应输出 0 字节且不调用投递回调。各分支使用独立的合成快照，不向真实系统投递。

顶层 `compiler`、`sources`、`producers` 和 `receivers` 分别记录工具、输入、生产端和接收端摘要。对下表的表达式使用 `JSON.stringify`，按 UTF-8 计算 SHA-256，可独立核对每个已执行目标的回执。不要重排对象键。

| 入口 | 生产端记录和摘要字段 | 接收记录和摘要字段 |
| --- | --- | --- |
| 出票机 | `[report.controls,report.upgrades]` → `report[target].rows` | `report.rows` → `report[target].resume` |
| 印刷机 | `report.proof` → `report[target].proof` | `report.rows` → `report[target].rows` |

`target` 取 `windows`、`wasm`、`hostC` 或 `android`。准备阶段只有 `report.controls` → `report[target].rows`。历史检查覆盖列出的边界，不保证其他库存、任意输入或并发写入下的等价性。EVS1 校验可检测损坏，不能认证来源。防重依赖所恢复的账本，真实系统仍需管理可信的最新快照、单写者和按通知 ID 幂等投递。

## 可选的专用 Android 模拟器

仅限自行启动、无个人数据、开启飞行模式且没有网络路由的测试模拟器。另需 Android SDK、NDK、专用 ADB 服务和明确指定的模拟器序列号，隔离要求见[公共宿主说明](../evolution-android/README.md)。`$serial` 是专用实例的 `emulator-端口`，`$adbPort` 是已启动的独立 ADB 服务端口，不能使用 5037。不要指定日常模拟器或真机。

```powershell
node ./tests/aot/discovery-android/run.cjs ./eva.exe --host-c --android $env:ANDROID_HOME $env:ANDROID_NDK_HOME $serial $adbPort
node ./tests/aot/pipeline-android.cjs ./eva.exe --host-c --android $env:ANDROID_HOME $env:ANDROID_NDK_HOME $serial $adbPort
```

可省略 `--host-c`。两条命令都不负责启动或关闭设备与服务。脚本先查模拟器身份、系统版本、飞行模式和路由，再按该实例的 ABI 用 NDK clang 构建 API 26 原生可执行文件。核对设备上的 SHA-256 后，每次调用都在新进程中运行，最后清除专有临时文件。接收端的 EvaScript 源码由目标进程生成并返回，在 Windows 构建机与参考结果逐字节核对后编译。

只有 `android.executed` 为 `true` 才能把 `android.abi` 列为已在模拟器执行。另一个 ABI 即使通过交叉编译、ELF 机器类型和 16 KB 段对齐检查，也不能据此宣称运行通过。该测试不安装 APK，不涉及界面、真机性能或在线替换机器码。
