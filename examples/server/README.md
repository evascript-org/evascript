# EvaScript 1.8 · 运费 API

从源码开始时，先按[项目首页](../../README.zh-CN.md)编译 `eva.exe`，再运行 `.\eva.exe run --tools tools/build-server.eva` 生成 `bin/v3.6.0-preview.1/Shipping.zip`。也可直接试用 [Linux 容器版本](docker/README.md)。

订单金额为 0 到 100 的整数元。会员满 40 元免运费，普通用户满 50 元免运费，其余订单收 8 元。下面用同一笔 42 元订单分别验证两种身份。

运行 `.\eva.exe run examples/shipping-review/demo.eva`，可以查看改动这条规则时，错误版和修正版各自给出了什么报价。详见[自动验收演示](../shipping-review/README.md)。

## 直接看结果

解压 `Shipping.zip`，在解压目录打开两个 PowerShell 窗口。在第一个窗口运行服务。

```powershell
.\EvaLocal.exe 8787 2 60 0
```

看到 `LISTEN 127.0.0.1:8787` 后，在第二个窗口运行客户端。

```powershell
.\EvaClient.exe
```

客户端先发 GET，再发 POST。两个响应完成后，服务进程会打印统计并退出。

```text
200 {"amount":42,"member":true,"shipping":0,"total":42,"currency":"CNY"}
200 {"amount":42,"member":false,"shipping":8,"total":50,"currency":"CNY"}
```

在完整开发包中，两个 EXE 位于 `bin/v3.6.0-preview.1`。它们可以独立运行。示例客户端使用固定端口 8787。服务端的四个可选参数依次是端口、请求数上限、无连接时自动退出的秒数和工作线程数，默认 `8787 0 60 0`。请求数 0 表示不限次数，空闲秒数 0 表示持续监听。线程数 0 会按逻辑处理器数量自动选择，最多 8 个。手动指定时可填 1 至 32。

## 看源码和重新构建

下面的命令在完整开发包或仓库的根目录运行。第一条离线检查所有订单。第二条启动服务。第三条在另一个窗口运行客户端。

```powershell
.\eva.exe run examples/server/check.eva
.\eva.exe run examples/server/main.eva -- 8787 2 60 0
.\eva.exe run examples/server/client.eva
```

单独编译服务端只需一条命令。最后两条会打包服务端、客户端、WASM 业务验证程序和源码，并检查服务端的原生导入表。

```powershell
.\eva.exe build examples/server/main.eva -o bin/v3.6.0-preview.1/EvaLocal.exe
.\eva.exe run --tools tools/build-server.eva
.\eva.exe run --tools tools/verify.eva -- bin/v3.6.0-preview.1 EvaLocal
```

## 观察多核调度

```powershell
.\bin\v3.6.0-preview.1\EvaLocal.exe 8787 0 60 8
```

服务用 8 个原生线程处理最多 128 条已接纳的连接。每条连接固定由同一线程处理。一个客户端在一条长连接上串行请求时，只会占用一个工作线程。多条连接可在不同核心上同时执行。最后一条连接关闭后空闲 60 秒，服务输出 `STOP` 行，`workers` 显示已启动的线程数，`busyWorkers` 显示处理过请求的线程数。

## 请求流程

[main.eva](main.eva) 只需导入 `std/http` 与业务路由。标准库负责监听、连接复用、分段读取和响应写入。[routes.eva](routes.eva) 声明路径，检查参数和媒体类型。两个报价入口都调用 `price-order`，再由 [policy.eva](policy.eva) 的 `quote-order` 计算运费。`web/reply` 返回数据，传输层统一编码为 JSON。

| 方法与路径 | 处理内容 |
| --- | --- |
| GET `/` | 列出示例入口 |
| GET `/health` | 返回 `{"status":"ok"}` |
| GET `/policy` | 查看已验证门槛、校验组合数和错误规则的反例 |
| GET `/policy/member` 或 `/policy/regular` | 读取动态参数 `:group`，返回对应包邮门槛 |
| GET `/shipping?amount=42&member=true` | 通过查询串报价 |
| POST `/shipping` | 使用 `Content-Type: application/json` 与正文 `{"amount":42,"member":false}` 报价 |

GET 需要恰好两个参数，顺序不限，金额不带前导零。POST 要求查询为空，正文对象恰好包含数值 `amount` 和布尔值 `member`。拒绝字符串金额、重复字段、不在范围内的金额与非整数。输入错误返回 400，未知路径返回 404，方法不支持返回 405 并带 `Allow`，媒体类型错误返回 415。

要手动尝试多个请求，可使用默认参数启动服务。以下命令在另一个终端执行。

```powershell
curl.exe --noproxy "*" "http://127.0.0.1:8787/shipping?amount=42&member=true"
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8787/shipping" -ContentType "application/json" -Body '{"amount":42,"member":false}'
curl.exe --noproxy "*" "http://127.0.0.1:8787/policy"
```

## 为什么可以审查运费规则

启动时，意图求解器在四组候选包邮门槛中选择唯一符合要求的一组，验证 101 个金额和两种会员身份。任一约束不成立或没有唯一解时，程序在监听前退出。每次报价只执行已选规则。

将两组门槛都改成 40 元会使普通用户在 40 元时少付 8 元。`GET /policy` 中的 `counterexample` 返回这个反例。验证范围限于声明的 202 个组合。[check.eva](check.eva) 另用独立的期望值核对两种请求方式的全部 404 份报价。

## 适用范围

Windows 服务监听本机 IPv4，支持单条连接多次顺序请求和基本分块上传。请求头上限 8 KiB，正文上限 64 KiB。处理器同步执行，慢任务会影响同一线程上的其他连接。未捕获的普通语言错误返回 500 并关闭对应连接。适合桌面应用、本机自动化和小型规则服务。Linux 容器使用工作进程，Compose 只向宿主机回环地址发布端口。示例未提供服务端 TLS、身份认证或数据库层。

[client.eva](client.eva) 演示原生客户端。Windows 服务端使用系统 Winsock，客户端使用系统 WinHTTP。编译与运行均无需 Go、Python、Node 或浏览器。详细接口见 `docs/http.md`。在仓库根目录运行 `node tests/aot/server.cjs bin/v3.6.0-preview.1/EvaLocal.exe --bench` 可在本机测量吞吐量和延迟。
