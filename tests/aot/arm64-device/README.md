# Android 升级、原生求解与 ABI 验收

以下命令在当前 EvaScript 源码树或含测试的 SDK 根目录执行。使用 Node.js 22、PowerShell 7.4、JDK 17、Visual Studio x64 C++ 生成工具、Windows SDK、Android 平台与构建工具 36、NDK 27。历史输入为已发布的 4.0.0 Windows x64 离线 SDK 原包。脚本在解压前核对整包 SHA-256，再校验包内编译器。请准备足够短、可写的本地临时目录，使用可信的当前编译器和工具。

## 默认离线运行

```powershell
node ./tests/aot/arm64-device/run.cjs --self-test
$test = './tests/aot/arm64-device/run.cjs'
$sdk = $env:ANDROID_SDK_ROOT
$ndk = Join-Path $sdk 'ndk/27.0.12077973'
$old = './EvaScript-4.0.0-x64.zip'
node $test ./eva.exe $old $sdk $ndk $env:JAVA_HOME
```

第一条只检查拒绝分支，使用合成的设备描述、ELF、安装状态和回执。第二种运行方式在 Windows 执行新旧 JNI 宿主、独立进程读档、Windows 与 Wasm 目标验证，构建两种架构的 APK 与测试程序。两种方式都不调用 ADB。成功时标准输出为单个 UTF-8 JSON，进度走标准错误流。失败时返回非零，不产生通过回执。

## 可选设备验证

仅使用经过授权、没有个人资料且已解锁的独占测试环境。自行提供已启动且只接入这一个目标的本机专用 ADB 服务。不要使用默认端口 5037。脚本不会启动或停止服务、连接或断开设备、修改设置、截取系统屏幕或复制现存应用的数据。设备会显示测试应用。所用输入全部是合成数据。

- 模拟器要求离线、飞行模式开启、无 IPv4 路由，启动时必须已经满足这些条件。将环境变量 `EVA_ARM_TEST_SERIAL` 设为该专用模拟器的序列号，将 `EVA_ARM_TEST_TARGET` 设为准确的 AVD 名。将 `$port` 设为它的私有 ADB 端口。

```powershell
node $test ./eva.exe $old $sdk $ndk $env:JAVA_HOME --emulator $port
node $test ./eva.exe $old $sdk $ndk $env:JAVA_HOME --emulator $port --arm-translation
```

- 第一条只验 x86_64。第二条再用同一组 APK 强制选择 `arm64-v8a`，只在系统声明该 ABI 且有 `libndk_translation.so` 时接受。两轮都核对已安装文件、包管理器 ABI、64 位进程及 JNI 实际编译架构。翻译执行只验证语义。
- 实体设备模式要求专门提供的 USB ARM64 测试机。只有设备所有者明确同意后，才将 `EVA_ARM_TEST_SERIAL` 设为其准确序列号，`EVA_ARM_TEST_TARGET` 设为 `authorized-dedicated-usb`，然后执行以下命令。不要将环境变量值写入报告或发往外部。

```powershell
node $test ./eva.exe $old $sdk $ndk $env:JAVA_HOME --usb $port
```

USB 模式要求唯一已授权 USB 传输、ARM64 主 ABI、aarch64 内核、无原生翻译桥及无已知模拟器标志，拒绝网络连接和身份变化。这些检查用于避免选错设备，不能替代硬件来源证明。设备只在全部实测成功后才可能标为 `physicalExecution:true`。本流程只支持 Android API 26 以上的主用户。脚本对测试包使用首次禁止替换的安装参数，后续升级与卸载均核对包名、已安装 APK 摘要及专用传输身份。断线或归属不明时拒绝卸载，报告清理失败。不得据此清除其他包或重置设备。

## 复核内容

1. 对比原始 4.0.0 与新版本的 [Pocket](../../../examples/pocket/page.eva) 依赖清单、生成的 Android C、JNI 和双 ABI 构建。Windows 侧由一个版本写入，另一个版本用独立 JVM 读取，并交换顺序。按 P1 文本格式和 EVCP v1 外层格式独立构造包含中文、emoji、完成标记及字面量 `delete1` 的 47 字节记录，核对两层 CRC 和 SHA-256。反向验证仅指读档，设备不会执行降级安装。
2. 正常调试构建使用一次性签名。为测试同一应用原地升级，脚本在临时目录内重打测试版本号 40000 与 50000，按原构建逐项比对清单之外的运行内容。两个应用版本和独立探针统一使用一把新生成、随即删除的临时测试密钥，核验 v2、v3、无额外权限、APK 内库对齐以及 ELF 可加载段的对齐与偏移同余关系。实际页大小见 `device.pageBytes`。在 4KB 页上通过并不代表在 16KB 页上运行过。
3. Android 上只启动随机包名的测试应用。探针通过实际 Activity、EditText 和按钮处理器写入清单。升级后先验证原始字节，启动并核对勾选项，提交新状态，强停后恢复，最后在本轮测试包内注入坏 CRC 并确认拒绝且不覆写。每次核对应用自身 ViewGroup 的非空绘制，回执只记录绘制摘要。这个流程没有测试输入法候选或真实手指触控。
4. 探针包另含独立的 JNI 目标程序。复用[两工位目标和独立判据](../goal-android/README.md)，在设备进程中从零求解、发现次优、修复并处理失败。比较 Windows、Wasm 和实际设备三方完整输出摘要。每轮 `stages` 的 `upgrade.goal` 必须等于 `goal.windows`。还可将 `goal.solver` 和 `goal.decisions` 与同一编译器的目标测试回执中 `android.solver` 和 `android.unit` 对照。
