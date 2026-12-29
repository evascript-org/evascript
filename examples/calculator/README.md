# EvaCalc · EvaScript 桌面计算器

[编译器入门](../../README.zh-CN.md) · [查看器](../viewer/README.md) · [原生工具链](../../docs/native.md)

## 从源码启动

```powershell
.\eva.exe run examples/calculator/eva06.eva
.\eva.exe --view examples/calculator/arithmetic.eva
.\eva.exe run --tools tools/build.eva -- examples/calculator/eva06.eva bin/v3.6.0-preview.1/EvaCalc
```

应用沿用 [eva06.eva](eva06.eva) 作为入口。它和 [panels.eva](panels.eva) 通过 [EvaUI](../../evaui/ui.eva) 描述控件与局部更新。[model.eva](model.eva) 处理按键，[session.eva](session.eva) 负责会话历史和回放，[arithmetic.eva](arithmetic.eva) 实现四则和百分比规则，[number.eva](number.eva) 负责数字读取和显示。[zh-CN.eva](zh-CN.eva) 保存本地化文案。

## 试一笔

点「演示 200 + 10%」，或按 `2 0 0 + 1 0 % =`。百分号先把 10% 换成 200 的 10%，得到 20，最终结果为 220。选择「渲染架构」查看本次输入如何改变屏幕。绿色标记指出上一步更新的控件。用「上一步」「下一步」或「回放」检查状态转换。

在 EvaView 中点击「计算器示例」，选择同一笔运算。按 Ctrl+1、Ctrl+2、Ctrl+3 对照 [calculate](arithmetic.eva) 的原文、简洁视图和分支图解。切换至 `100 ÷ 0`，可看到第 9 行提前返回 `nil`。

这是连续计算器，`3 + 4 × 2 =` 会得到 14。加减的百分比相对左值计算，乘除直接使用比例。数字采用双精度浮点，最多键入 12 位，显示 12 位有效数字。会话退出后历史清空。

仓库中还保留早期 WPF 入口和项目审查用的示例数据。旧窗口、Go 字节码运行时和旧审查工具已归档。当前版本使用原生编译器和 EvaUI。
