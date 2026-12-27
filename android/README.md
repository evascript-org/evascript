# EvaScript 原生 Android 宿主

在 Windows x64 上离线将 EvaUI 入口编成双架构调试 APK。所有应用规则和界面状态由原始 EvaScript 生成的 C 执行。NDK Clang 生成 arm64-v8a 与 x86_64 两份 libeva_ui.so，JNI 把绘制指令交给 Android View 和 Canvas。安装包无需网络权限，不包含 WebView、JavaScript、WASM 或业务截图。原有 Web 构建入口保持独立。

## 本地工具

- PowerShell 7.4 或更高版本、JDK 17、Windows x64 版 EvaScript 3.3 编译器，需支持 `eva inspect` 与 `eva build --android`。
- Android SDK Platform 36、Build Tools 36.0.0 和 NDK 27.0.12077973。目标 Android API 36，最低 API 26。构建不使用 Gradle、Node、模拟器或下载器。
- JDK 路径来自 JAVA_HOME，Android SDK 来自 ANDROID_SDK_ROOT 或 ANDROID_HOME，NDK 来自 ANDROID_NDK_HOME 或 SDK 下的 ndk/27.0.12077973。可通过 `-Jdk`、`-Sdk`、`-Ndk` 传当前机器上的目录，无需改系统配置。
- 建议把 android/ 与发行包内的 eva.exe、examples/、evaui/ 放在同一级。独立放置时加 `-Compiler` 指定可信的 eva.exe，`-ProjectRoot` 指定包含所有相对模块的根目录。可选 `-CompilerSha256` 在调用前校验编译器。

## 从 SDK 根目录运行

```powershell
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/ui/counter.eva -ApplicationId org.evascript.demo.counter -Title 原生计数器
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/calculator/eva06.eva -ApplicationId org.evascript.demo.calculator -Title 原生计算器
pwsh -NoProfile -File ./android/Test-Build.ps1
```

独立项目可以在任意目录运行。下面以 SDK 根目录和另一个项目为例，变量分别指向本机实际目录。

```powershell
& "$sdkRoot/android/Build.ps1" -Compiler "$sdkRoot/eva.exe" -ProjectRoot $myProject -Source "ui/page.eva" -ApplicationId org.example.offline.demo -Title 我的应用 -OutputRoot $myOut -Sdk $androidSdk -Jdk $javaHome
```

入口路径相对于项目根目录，默认为当前目录。脚本利用编译器的导入分析收集实际引用的项目内相对 .eva 模块，保留父目录和子目录关系，拒绝缺失模块、越界路径及模块链接。跨项目依赖、外部包解析、系统服务和任意文件资源不在这个入口的支持范围内。请仅编译可信程序。Test-Build.ps1 使用 SDK 计数器验证依赖、错误摘要、缺模块诊断、APK 验签及临时密钥清理。加 `-GenerateOnly` 可只测试源码到 C，跳过 Android 工具链。

## 输出和复核

每次构建在当前目录 out/ 或指定的 OutputRoot 下新建独立目录，避免复用不完整的旧产物。返回值中的 Apk 是可安装的调试包，Report 和 SourceReport 是两份本地记录。

- source.json 记录入口、实际编译器及依赖摘要、生成 C 和头文件摘要、APK 与构建记录位置。指定 `-ExpectedC` 可校验预期的 C 文件 SHA-256。中间目录包含源码副本，仅供本机调试。
- build.json 记录宿主、NDK、双架构 ELF、签名、权限、APK 和包内各文件摘要。构建要求各 LOAD 段对齐 16384 字节，未压缩动态库通过 zipalign -P 16 校验。实际设备的页大小另行核实。
- 直接传入编译器输出时可使用 `./android/Build-Native.ps1 -NativeDir ./generated -ApplicationId org.example.offline.demo -Title 我的应用`。目录需要 ABI 1 的 eva_native.c 和与宿主字节相同的 eva_native.h。已有的包名应换成自己的独立标识。
- 每次构建都生成本地临时调试密钥，完成后删除。即使运行文件一致，两次签名和整包摘要也会不同。为保护既有数据，请使用独立测试包名或空白测试环境。脚本不会启动 adb、安装、卸载、联网或发布。

## 运行边界

每个 Activity 对应一个原生实例。更新按控件索引增量应用，触控、按键、读屏操作均交给该实例。横竖屏、热切尺寸及前后台切换保留当前实例，进入后台暂停定时事件。系统结束进程后按应用初始状态启动，通用 ABI 1 未提供持久化恢复协议。

画布按程序声明的逻辑宽高等比居中，留出系统栏和屏幕边缘。矮屏在宽度允许时保持每个逻辑单位至少 1dp，通过 Android 原生纵向滚动浏览其余内容。滑动会取消正在按下的按钮。超宽桌面画布仍会受可用宽度限制，移动项目应使用适合手机的 EvaUI 布局，实测小屏按钮大小。厂商字体、字距和辅助功能服务可能影响视觉表现。代码及内置许可见 LICENSE。
