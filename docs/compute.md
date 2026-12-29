# SIMD、连续数据列与独立循环

## 普通求和

Windows 与 Linux x64 默认利用 SSE2 执行 `sum`、`reduce +` 以及可证明等价的加法回调。每批先检查四个整数标签，再符号扩展到 64 位。遇到混合类型时，从尚未处理的元素继续按序计算。输入长度达到 2²⁴ 或初值已是浮点数时，沿用原有顺序算法。此限制保证整数部分的精度。`--scalar` 关闭这两类 SIMD 循环，便于对照。Wasm 和 Android C 后端使用可移植代码。

## 记录按列读取

```eva
(import "std/compute" :as c)
(def rows (bytes 88 1 99 2 75 1))
(def score (c/column-u8 rows 2 0))
(def job (c/column-u8 rows 2 1))
(print (c/sum-u8 score) (c/count-u8 job 1))
```

`column-u8` 从等长记录中抽取一个字节字段。记录宽度为正，列偏移从零起算，输入长度必须为记录宽度的整数倍。首次抽列需要遍历原始记录，重复分析同一字段时可以复用紧凑的列。`sum-u8` 求无符号字节之和。`count-u8` 统计 0 到 255 中给定值的出现次数。`add-u8` 对两个等长字节串逐字节相加并对 256 取模，`xor-u8` 逐字节异或。两者均返回新的字节串。

原生向量路径每批处理 16 个字节，不要求输入对齐。最后不足一批的元素逐个处理。求和分块累加，避免 32 位溢出。`--stats` 的 `simd-folds` 和 `simd-columns` 统计所生成的循环实现，无法表示运行时有多少元素走了快速路径。

## 可选的自动并行

```powershell
.\eva.exe run examples/independent.eva
.\eva.exe run --auto-parallel examples/independent.eva
.\eva.exe build --auto-parallel --stats examples/independent.eva -o workload.exe
```

在已导入 `std/task` 或 `std/parallel` 的 Windows 或 Linux x64 控制台程序中，`--auto-parallel` 可将部分 `map` 交给工作组。需要显式选择使用工作组的能力。分析只接受静态可解析的具名单参数纯函数，表达式可包含参数、小整数、二元加减乘、取余和有界深度的直接调用。它排除闭包、全局读写、动态分派、递归和外部副作用。单独的 `numeric-inlines` 计数器表示已内联的短数值函数调用点。

输入项数在 32,768 到 262,144 之间、可用逻辑核多于一个、主区地址未超过 32 MiB 时，运行时才尝试分段。每个成员处理一段连续下标。只拼接全部成功且可直接传递的结果。出现装箱数值、语言错误或工作组无法建立时，回到按原输入顺序计算的路径，从而保留首个错误的位置和语义。工作组内部和意图查询不会再启动新组。按下标合并只保证结果顺序，耗时仍随负载变化。短的回调可能受创建工作组和复制输入的固定开销影响。

`independent-maps` 表示编译时发现的候选点。运行时的 `(p/auto-stats)`（`p` 代表 `std/parallel`）提供 `:groups`、`:items`、`:fallbacks` 和最近成功组的 `:workers`。普通的顺序执行不记入失败回退。启用意图求解器的程序保留原始执行次序和查询预算。编译器按词法作用域判断 `verify`、`predict`、`solve` 等名称。普通同名函数、参数和引用数据不会因此启用求解器。

`node tests/aot/compute.cjs ./eva.exe` 对照原生向量、原生标量及 Wasm，并逐项检查独立循环的输出和回退。`eva run --auto-parallel tests/aot/independent.eva` 单独运行分段测试。
