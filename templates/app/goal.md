# @NAME@

Edit `assets/dispatch.goal` to specify the business rules. The equivalent
Chinese example is `assets/dispatch.zh-CN.goal`. Select it by changing the
`goal` field in `app.json`. The application accepts stock and demand, then
returns the shipment quantity and remaining stock.

```text
eva test
eva build
eva pack
eva goal assets/dispatch.goal --run "[5,3]"
eva goal assets/dispatch.goal --check build/goal/decision.eva
```

Each project command runs the embedded solver or verifies the existing
decision against all allowed inputs. Change `maximize sent` to
`minimize sent` and rebuild to see a different verified decision. Invalid
or ambiguous goals stop the build before the old module is replaced.

Keep the generated `build/goal/decision.eva` out of version control. The
executable calls only its `decide` function. Your entry point and application
tests own the input and output interface. When changing tuple widths,
update both and start from a clean generated module.

## 中文说明

把 `app.json` 的 `goal` 改成 `assets/dispatch.zh-CN.goal`，即可直接修改中文规则。
输入依次是库存、需求，输出依次是发货量、剩余库存。将“最大化 发货量”改为
“最小化 发货量”后运行 `eva build`，查看修复后的分配结果。
如果约束冲突、最优解不唯一或预算不足，工程命令会停止，保留原决策。
生成文件只在 `build/goal/` 下，应用本身无需运行求解器。
