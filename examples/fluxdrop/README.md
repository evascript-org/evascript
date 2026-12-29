# Flux Drop · 星落方阵

从[仓库根目录](../../README.zh-CN.md)运行 `.\eva.exe run --tools tools/build.eva`，即可在 `bin/v3.6.0-preview.1` 中找到桌面版、WebAssembly 模块和离线网页。

双击 `FluxDrop.exe` 运行 Windows 版。也可以在浏览器中打开 `FluxDrop.html` 离线玩。棋盘是 9 列 × 16 行，八种形状每轮各出现一次。首块是薄荷色拱门，深色圆点标出落点。准备状态直接按空格可以完成第一行并获得 128 分。

| 按键 | 操作 |
| --- | --- |
| ← → 或 A D | 左右移动 |
| ↑ 或 W、Z | 顺时针、逆时针旋转 |
| ↓ 或 S | 向下移动一格 |
| 空格 | 直接落到预览位置 |
| C | 暂存或取回，每块限一次 |
| X | 用三格能量清除最底行 |
| Enter 或 P | 开始、暂停、继续，结束后再来一局 |
| R | 回到开局，保留本次打开游戏以来的最高分 |

消除横行会让上方方块整体下移。一次消除 `n` 行可得 `100 × n² × 当前等级` 分。从第二次连续消行开始，每级连击多得 40 分。软降每格 1 分，直接落下每格 2 分。每消除六行升一级，下落会加快。每消一行充一格能量，最多三格。主动脉冲不计行数，也不加分。

新的方块没有位置出现时，本局结束。窗口失去焦点时自动暂停。最高分只保留在本次进程中。首局采用固定种子，重开时继承当前序列的种子。

## 代码

- `game.eva` 实现方块生成、旋转、碰撞、消行和计分。
- `layout.eva` 通过 EvaUI 构建网格、预览和按钮。
- `main.eva` 控制定时更新、落点、分数和颜色绑定。
- `zh-CN.eva` 保存中文界面文案。
- `../../evaui/ui.eva` 提供通用控件。构建时只会跟随导入读取这五个模块。

在仓库或 3.5.0 开发包的根目录运行。第一条直接启动游戏。第二条一次生成 EXE、WASM、HTML 和 ZIP。第三条核对二进制、浏览器接口和压缩包清单。

```powershell
.\eva.exe run examples/fluxdrop/main.eva
.\eva.exe run --tools tools/build.eva
.\eva.exe run --tools tools/verify.eva
.\eva.exe build --web examples/fluxdrop/main.eva -o bin/v3.6.0-preview.1/FluxDrop.html
```

离线页测试使用 Playwright 独立无头浏览器。在 Node 能找到 `playwright-core` 且安装了匹配版本的 Headless Shell 后，运行 `node examples/fluxdrop/web_test.cjs`。同一个浏览器进程会分别验证桌面和窄屏布局。旧包可用 `FLUX_OUT` 指定输出目录。测试工具不参与应用编译。
