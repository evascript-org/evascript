# 在 Docker Desktop 试用 EvaScript 运费 API

服务启动后，直接打开[接口列表](http://127.0.0.1:8787/)、[健康检查](http://127.0.0.1:8787/health)或[计费规则](http://127.0.0.1:8787/policy)。浏览器会显示 JSON。金额取 0 到 100 的整数，币种为 CNY。

| 试算 | 包邮门槛 | 运费 | 合计 |
| --- | ---: | ---: | ---: |
| [会员，订单 42 元](http://127.0.0.1:8787/shipping?amount=42&member=true) | 40 | 0 | 42 |
| [普通用户，订单 42 元](http://127.0.0.1:8787/shipping?amount=42&member=false) | 50 | 8 | 50 |
| [普通用户，订单 50 元](http://127.0.0.1:8787/shipping?amount=50&member=false) | 50 | 0 | 50 |

在 Windows PowerShell 中也可以提交 JSON 订单。

```powershell
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8787/shipping' -ContentType 'application/json' -Body '{"amount":42,"member":false}'
```

## 构建与复测

在仓库根目录执行，使用本机 Docker Desktop 的 Linux x86-64 引擎。首次启动前请确保本机 8787 端口空闲。编译需要本仓库的源码和自举编译器。脚本会重新构建服务，使用 Compose 启动或更新容器，等待健康检查通过，再从 Windows 发起 HTTP 请求。

```powershell
.\examples\server\docker\start.ps1
```

已有服务时只需运行复测命令。它逐个核对 101 个订单金额和两种会员状态下的 GET、POST 结果，另查健康状态、两条门槛和五种错误请求。测试脚本见 [verify.eva](verify.eva)。

```powershell
.\examples\server\docker\start.ps1 -VerifyOnly
```

如需验证交叉编译器，先构建上面的本地镜像，再执行 `.\tests\aot\linux.ps1`。它在禁用外部网络的临时容器中比较 11 个程序的 Linux 和 Windows 输出，检查不受支持的模块和服务空闲退出行为，不占用宿主机端口。

只编译时运行 `.\examples\server\docker\start.ps1 -BuildOnly`。交叉编译器位于 `bin/docker/eva.exe`，服务程序位于 `bin/docker/image/shipping.elf`。脚本不会覆盖根目录的编译器。修改 [main.eva](../main.eva)、[routes.eva](../routes.eva) 或 [policy.eva](../policy.eva) 后，重新运行不带参数的启动脚本。

## 管理本机服务

```powershell
docker ps --filter name=evascript-shipping
docker logs --tail 20 evascript-shipping
docker stop evascript-shipping
docker start evascript-shipping
```

容器没有空闲退出时间和请求数上限，重启策略为 `no`。现有容器停止后可用最后一条命令启动。若要移除此项目的容器和网络，执行 `docker compose -p evascript-shipping -f examples/server/docker/compose.yaml down`。

## 运行边界

- [Compose](compose.yaml) 只发布 `127.0.0.1:8787`，用于本机明文 HTTP 测试。请求使用 `127.0.0.1` 或 `localhost` 作为主机名。不要把这个示例直接暴露到公网。[Docker 端口发布说明](https://docs.docker.com/engine/network/port-publishing/)
- [Dockerfile](Dockerfile) 从 `scratch` 构建，只复制一个可执行文件。容器以 UID 65532 运行，根文件系统只读。健康检查由同一个文件执行 `/shipping --probe 8787`，经容器内回环地址请求 `GET /health` 并检查 HTTP 200。应用运行不需要 Go、Python、Node.js 或 libc。
- [Linux HTTP 运行时](../../../runtime/http-linux.eva) 使用一个父进程和 8 个工作进程，合计最多 128 个活跃客户端。默认绑定容器内回环地址，镜像通过 `--container` 参数改为监听容器内所有 IPv4 接口。宿主机发布范围由 Compose 单独控制。Windows 版沿用原有线程和 IOCP 实现。
- [交叉编译后端](../../../compiler/src/elf.eva) 生成静态的 [ELF64](https://man7.org/linux/man-pages/man5/elf.5.html) 文件，按 [Linux x86-64 系统调用约定](https://man7.org/linux/man-pages/man2/syscall.2.html)和[内核调用号表](https://raw.githubusercontent.com/torvalds/linux/master/arch/x86/entry/syscalls/syscall_64.tbl)调用内核。此实验目标支持控制台、JSON、路由和 HTTP 服务。`std/http/client`、`std/parallel`、桌面 UI 和 `--tools` 仍未移植到 Linux。

## 离线转移

可将本机镜像保存为一个文件。目标机器需要同架构的 Linux 容器引擎。

```powershell
docker image save -o bin/docker/evascript-shipping-1.6-linux-amd64.tar evascript-shipping:1.6-local
```

将文件复制到目标机器，在文件所在目录执行以下命令。若目标机器已有同名服务或已占用 8787 端口，请先确认使用哪个实例。

```powershell
docker image load -i evascript-shipping-1.6-linux-amd64.tar
docker run -d --name evascript-shipping --init --read-only --cap-drop ALL --security-opt no-new-privileges=true --pids-limit 32 --memory 192m -p 127.0.0.1:8787:8787 evascript-shipping:1.6-local
```
