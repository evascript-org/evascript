# EvaScript 原生 Android 宿主

在 Windows x64 上离线将 EvaUI 入口编成双架构调试 APK。所有应用规则和界面状态由原始 EvaScript 生成的 C 执行。NDK Clang 生成 arm64-v8a 与 x86_64 两份 libeva_ui.so，JNI 把绘制指令交给 Android View 和 Canvas。安装包无需网络权限，不包含 WebView、JavaScript、WASM 或业务截图。原有 Web 构建入口保持独立。

## 本地工具

- PowerShell 7.4 或更高版本、JDK 17、Windows x64 版 EvaScript 3.5 编译器，需支持 `eva inspect` 与 `eva build --android`。调试包的版本名为 `3.5-native-debug`。
- Android SDK Platform 36、Build Tools 36.0.0 和 NDK 27.0.12077973。目标 Android API 36，最低 API 26。构建不使用 Gradle、Node、模拟器或下载器。
- JDK 路径来自 JAVA_HOME，Android SDK 来自 ANDROID_SDK_ROOT 或 ANDROID_HOME，NDK 来自 ANDROID_NDK_HOME 或 SDK 下的 ndk/27.0.12077973。可通过 `-Jdk`、`-Sdk`、`-Ndk` 传当前机器上的目录，无需改系统配置。
- 建议把 android/ 与发行包内的 eva.exe、examples/、evaui/ 放在同一级。独立放置时加 `-Compiler` 指定可信的 eva.exe，`-ProjectRoot` 指定包含所有相对模块的根目录。可选 `-CompilerSha256` 在调用前校验编译器。

## 从 SDK 根目录运行

```powershell
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/pocket/page.eva -ApplicationId org.evascript.demo.pocket -Title 随手清单
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/ui/counter.eva -ApplicationId org.evascript.demo.counter -Title 原生计数器
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/calculator/eva06.eva -ApplicationId org.evascript.demo.calculator -Title 原生计算器
pwsh -NoProfile -File ./android/Test-Build.ps1
```

独立项目可以在任意目录运行。下面以 SDK 根目录和另一个项目为例，变量分别指向本机实际目录。

```powershell
& "$sdkRoot/android/Build.ps1" -Compiler "$sdkRoot/eva.exe" -ProjectRoot $myProject -Source "ui/page.eva" -ApplicationId org.example.offline.demo -Title 我的应用 -OutputRoot $myOut -Sdk $androidSdk -Jdk $javaHome
```

入口路径相对于项目根目录，默认为当前目录。脚本使用编译器的导入分析收集实际引用的项目内相对 .eva 模块，并支持内置的 `std/ui`。每次扫描都以被扫描入口的目录解释归一化路径。子目录模块可用 `../` 引入同一工程的公共模块。缺模块、越界路径和链接会报错。外部包解析、系统服务和任意文件资源不在这个入口的支持范围内。请仅编译可信程序。

## 单行输入与恢复

参见 [随手清单](../examples/pocket/page.eva) 和 [模型](../examples/pocket/model.eva)。输入「买牛奶🥛」，点添加并勾选，关闭进程后重新打开。清单和勾选应恢复，未确认的草稿与撤销历史由这个样例明确排除。删除最后一项会清空存档。

1. 在视图中声明 `(ui/input "draft" "写下一件小事" 17)`。Android 使用原生 EditText，保留输入法组合区、选择和粘贴。组合文本提交后，update 收到完整替换事件 `[:input "draft" "新文本"]`。清空时第三项是空串。拒绝 NUL、CR、LF、非法编码和超过 1023 个 UTF-8 字节的整次编辑，不截断选区。
2. 在 bind 的 `:nodes` 中为 `"draft"` 返回 `:text`。应用可原样接受、改写或拒绝输入。宿主按绑定值回显，即使这次没有控件重绘。禁用或隐藏的输入不可编辑。完成键可收起输入法，聚焦编辑框时按键由编辑器处理。
3. 选择保存时，在 bind 顶层返回 `:checkpoint` 字符串。缺失或 nil 跳过存储，空串清除，非空内容允许换行，禁止 NUL，最多 1023 个 UTF-8 字节。`:copy` 与持久化互相独立。首次渲染结束后，只有已加入的应用才读取私有记录，若存在就将 `[:restore "原文"]` 交给 update。应用负责校验和迁移，拒绝未知格式时应保持 `:checkpoint nil`，直至用户提交新内容。恢复成功后的绑定可以返回新版本或显式清除。
4. 存档位于应用的 `getNoBackupFilesDir()/eva-checkpoint.bin`，清单关闭系统备份。文件为大端 EVCP 标识、16 位版本 1、16 位字节长度、32 位 CRC32 及原文 UTF-8。它不提供加密。宿主仅在绑定内容改变时写入同目录临时文件，刷盘后原子替换。中断的临时文件不会用来恢复。坏档、读写失败和旧窗口的写冲突会显示提示，启动读档不会用空白首帧覆盖原文件。同一进程内多个窗口各有自己的原生实例，发生写冲突时请重新打开并核对最新记录。

## 本地测试

```powershell
./android/Test-Build.ps1 -GenerateOnly
./android/Test-Host.ps1
./android/Test-Host.ps1 -Native -Pocket
```

- `Test-Build.ps1` 检查计数器依赖、编译器摘要、五个文件的嵌套跨目录导入、无关文件排除、缺模块行列和越界拒绝。不带 `-GenerateOnly` 时还构建双架构 APK，验证签名并检查临时密钥清理。
- `Test-Host.ps1` 默认只需 PowerShell 和 JDK 17，在新目录检验文字、文件和前后台计时。可用 `-OutputRoot` 指定输出位置。记录见返回值 Report 所指的 host.json。
- `-Native` 在 Windows x64 上以真实生成的 C 和 JNI 检查编辑、绑定回显、多实例和旧应用。加 `-Pocket` 使用五次独立 JVM 启动验证实际清单。可另用 `-LegacyCompiler` 指定可信本地 3.3 编译器复测旧计数器。这些测试还需 NDK、Visual Studio C++ x64 生成工具和 Windows SDK。它们不启动 adb 或设备。输入法组合、手势、旋转及 Android 进程恢复仍需在隔离设备上实测。

## 输出和复核

每次构建在当前目录 out/ 或指定的 OutputRoot 下新建独立目录，避免复用不完整的旧产物。返回值中的 Apk 是可安装的调试包，Report 和 SourceReport 是两份本地记录。

- source.json 记录入口、实际编译器及依赖摘要、生成 C 和头文件摘要、APK 与构建记录位置。指定 `-ExpectedC` 可校验预期的 C 文件 SHA-256。中间目录包含源码副本，仅供本机调试。
- build.json 记录宿主、NDK、双架构 ELF、签名、权限、APK 和包内各文件摘要。构建要求各 LOAD 段对齐 16384 字节，未压缩动态库通过 zipalign -P 16 校验。实际设备的页大小另行核实。
- 直接传入编译器输出时可使用 `./android/Build-Native.ps1 -NativeDir ./generated -ApplicationId org.example.offline.demo -Title 我的应用`。目录需要 ABI 1 的 eva_native.c 和生成时配套的 eva_native.h。仅接受已核验的 3.4 与 3.3 头文件，profile 记录实际接口版本。3.3 编译输出沿用原有按键、绘制和计时接口，不提供编辑及存档。已有的包名应换成自己的独立标识。
- 每次构建都生成本地临时调试密钥，完成后删除。即使运行文件一致，两次签名和整包摘要也会不同。为保护既有数据，请使用独立测试包名或空白测试环境。脚本不会启动 adb、安装、卸载、联网或发布。

## 运行边界

每个 Activity 对应一个原生实例。更新按控件索引增量应用，触控、按键、读屏操作均交给该实例。横竖屏、热切尺寸及前后台切换保留当前实例，进入后台暂停定时事件。系统结束进程后按应用初值启动，再按上面的约定恢复已提交内容。

画布按程序声明的逻辑宽高等比居中，留出系统栏和屏幕边缘。矮屏在宽度允许时保持每个逻辑单位至少 1dp，通过 Android 原生纵向滚动浏览其余内容。滑动会取消正在按下的按钮。超宽桌面画布仍会受可用宽度限制，移动项目应使用适合手机的 EvaUI 布局，实测小屏按钮大小。厂商字体、字距和辅助功能服务可能影响视觉表现。代码及内置许可见 LICENSE。
