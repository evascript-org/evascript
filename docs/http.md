# EvaScript 3.4 · HTTP、路由和 JSON

`eva.exe` 内嵌下列网络与数据模块。导入使用标准名称，用户模块继续使用带 `.eva` 后缀的相对路径。所有构建命令均可在项目根目录执行。

| 模块 | Windows x64 | Linux x86-64 | WASM | 用途 |
| --- | --- | --- | --- | --- |
| `std/json` | 支持 | 支持 | 支持 | UTF-8 JSON 解码与编码 |
| `std/router` | 支持 | 支持 | 支持 | 纯函数路由、参数解码、构造响应 |
| `std/http` | 控制台 | 控制台 | 不支持 | HTTP/1.1 监听器 |
| `std/http/client` | 控制台、原生 UI | 不支持 | 不支持 | 基于 WinHTTP 的同步请求 |

[预约桌面端](../examples/appointments/desktop.eva)使用同步客户端查询本机工作区，服务端通过单独进程访问数据库。耗时请求会阻塞调用者。只读[组件预览](evaui.md)使用内存状态。

HTTP 功能由显式导入启用。服务端、客户端及纯路由分别链接所需的运行时。仅导入 JSON 或路由不会带入网络 DLL。编译和运行这些模块都不需要 `--host`，也不需要 `--tools`。运行他人提供的脚本前应检查其导入和行为。

## 写一个服务

把下面的代码存为 `hello-http.eva`。

```eva
(import "std/http" :as http)
(import "std/router" :as web)
(import "std/json" :as json)

(fn hello [request]
  (let [name (get (get request :params) "name")]
    (web/reply 200 {:hello name})))

(fn echo [request]
  (let [parsed (json/parse (get request :body))]
    (if (get parsed :ok)
      (web/reply 200 (get parsed :value))
      (web/reply 400 {:error (get parsed :error) :offset (get parsed :offset)}))))

(def app (web/routes [["GET" "/hello/:name" hello]
                      ["POST" "/echo" echo]]))

(http/serve (http/options 8787) app)
```

```powershell
.\eva.exe build hello-http.eva -o out/hello.exe
.\out\hello.exe 8787 2 60
```

在另一个终端发送下面两条请求。第二个响应结束后服务退出。

```powershell
curl.exe --noproxy "*" "http://127.0.0.1:8787/hello/Eva"
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8787/echo" -ContentType "application/json" -Body '{"id":42,"paid":false}'
```

完整的[运费 API](../examples/server/README.md)包含输入校验、意图求解、原生客户端和离线检查。

## 路由就是一个函数

`(web/routes specs)` 在初始化时登记规则，返回一个接收请求映射的函数。每条规则包含方法字符串、路径模板和单参数处理器。可以直接调用 `(app {:method "GET" :target "/hello/Eva"})`，无需监听任何端口。

| 请求键 | 值 |
| --- | --- |
| `:method` | HTTP 方法字符串，区分大小写 |
| `:target` | 原始路径和查询串，如 `"/orders/a%20b?locale=en"` |
| `:headers` | 小写字符串键到字符串值的映射 |
| `:body` | 字节序列。文本可用 `decode-utf8`，JSON 可直接传给 `json/parse` |
| `:path` | 路由解析后的路径，如 `"/orders/a b"` |
| `:params` | 命名路径段，对 `"/orders/:id"` 得到 `{"id" "a b"}` |
| `:query` | 字符串键值，如 `{"locale" "en"}` |

最后三项由路由器补充。静态路径优先，多个动态模板按声明顺序匹配，命名参数只能匹配一个非空段。重复注册同方法与路径、同一模板中重名的参数、仅参数名不同的等价模板都会在登记时失败。路径存在而方法不支持时返回 405 和 `Allow`，路径不存在时返回 404。HEAD 优先使用显式规则，否则使用 GET，传输层保留原内容长度并省略正文。

- `web/parse-target` 返回含 `:path` 与 `:query` 的映射，非法输入返回 `nil`。`web/encode-component` 对单个 UTF-8 参数进行百分号编码。
- 先按 `?`、`&` 和首个 `=` 分割，再解码 `%HH`。查询串中的 `+` 表示空格，路径中的 `+` 保持原样。无值参数对应空字符串。
- 目标最多 1,024 字节，查询最多 64 项。拒绝非法转义、非法 UTF-8、空键、解码后重名的键、裸片段标记、控制字符和路径中编码的斜线或反斜线。路由不做文件路径解析。
- `(web/content-type? request "application/json")` 比较媒体类型时忽略大小写、两端水平空白和分号后的参数。应用仍需自行决定支持的类型和字符集。

| 构造器 | 响应 |
| --- | --- |
| `(web/reply 200 data)` | 默认 JSON，由 HTTP 层编码一次。预先编码的字符串会变成 JSON 字符串 |
| `(web/text 201 "Created")` | UTF-8 纯文本 |
| `(web/binary 200 data)` | `application/octet-stream` 和原始字节 |
| `(web/with-headers response {"X-Id" "42"})` | 为响应设置自定义头映射 |

处理器也可直接返回 `{:status 200 :body data}`，可选 `:format` 为 `:json`、`:text` 或 `:bytes`，`:headers` 为字符串映射。传输层写入内容类型、长度、连接状态和 `Cache-Control: no-store`。自定义头不允许覆盖这些字段、Host 或传输控制字段。非法响应头、错误的响应外形或超长正文会产生 500 并关闭连接。204 与 304 省略正文。应用仍须保证 JSON 值可序列化。

## 监听与连接

以下工作线程和 I/O 完成端口细节适用于 Windows。Linux 服务采用多进程模型。参阅[平台支持与跨主机测试](targets.md)。

`http/serve` 阻塞调用者直至工作线程退出，返回本次处理的请求总数。配置既可由命令行生成，也可以直接使用映射。

```eva
(http/serve {:port 8787 :workers 4 :max-clients 64 :request-timeout-ms 3000
             :max-requests 0 :idle-seconds 0} app)
```

| 选项 | 直接传映射的默认值 | 范围与含义 |
| --- | ---: | --- |
| `:port` | 8787 | 0 至 65535。0 请求操作系统分配 |
| `:workers` | 0 | 0 自动取逻辑处理器数与 8 的较小值，手动可选 1 到 32。实际线程数不会超过连接上限 |
| `:max-clients` | 32 | 1 至 256，所有工作线程共有的连接额度。每个槽位保留 86,016 字节，首次提交 12 KiB。预约和运费示例显式设置为 128 |
| `:request-timeout-ms` | 3000 | 100 至 60000。接收与发送阶段分别计时，包含等待下一个请求的时间 |
| `:max-requests` | 0 | 0 至 1,000,000，0 不限。包括返回 HTTP 错误的请求 |
| `:idle-seconds` | 0 | 0 至 86400，0 关闭空闲退出。最后一条连接关闭后开始计时 |
| `:sqlite-file` | 无 | Windows `--storage` 服务可指定一个已经初始化的本地 SQLite 文件。对路径完全匹配的连接按工作线程复用 |
| `:sqlite-reuse` | 启用文件时为 true | 仅与 `:sqlite-file` 一起使用。设为 false 时每次关闭连接，保留进程内写事务互斥 |

`(http/options 8787)` 从控制台读取位置参数 `[port] [max-requests] [idle-seconds] [workers]`。省略时使用 `8787 0 60 0`，适合本地示例。服务输出 `LISTEN 127.0.0.1:<port>` 后即可接收请求。正常退出时输出请求总数、连接数、并发峰值、超时数和请求临时内存统计。`workers` 统计已启动的线程，`busyWorkers` 统计处理过请求的线程，`handlerErrors` 统计回调期间抛出的普通语言错误。主动返回错误状态码不会增加这个计数。

- 只绑定 `127.0.0.1`。接受 HTTP/1.1、以 `/` 开头的请求目标，Host 为 `127.0.0.1` 或 `localhost`，可带实际端口。字段名不区分大小写，重复请求头被拒绝。头部和请求行合计上限 8 KiB，最多 64 个字段，采用 ASCII 与 CRLF。
- 一条连接按顺序最多处理 1,024 次。请求与响应正文各限 64 KiB。支持 Content-Length 和基本分块上传，禁止同时声明两种长度。分块帧连同头部和正文上限 80 KiB。GET 和 HEAD 要求空正文。
- 超限分别返回 413、414、431。Expect 返回 417。无 HTTP 流水线、分块扩展与尾部字段、升级协议、TLS 监听、HTTP/2 或公网绑定。连接读写超时直接关闭。
- 主线程接纳新连接，在仍有额度的线程中优先选择连接数较少的线程，同等负载轮换。每个工作线程拥有独立的 Windows I/O 完成端口和请求内存。连接在整个存续期内绑定到同一个工作线程，单条连接不会并行运行多个处理器。
- 只有设置了总请求数上限时，完成报文解析的线程才会竞争全局请求名额。名额耗尽后停止接纳新请求，允许在途响应完成，仍受超时限制。超额请求可能直接断开。未完成报文超时不占用名额。
- 慢计算或同步出站调用会占用所在工作线程。读写超时不会抢占正在执行的 EvaScript 代码。避免在处理器内同步访问自身。回调发生除零、`fail`、内存额度不足等普通语言错误时返回 500 并关闭对应连接。该机制不隔离系统故障、死循环或栈溢出。详见[并发模型](parallel.md)。
- 输入和输出按连接保留。处理器完成后，响应复制到槽位，运行时回退请求临时分配指针，路由表和启动时选出的意图规则继续有效。持久业务状态应独立存储。`arenaGrowth` 表示分配指针净变化，不能用作系统工作集或私有提交量。

自 v3.1 起，响应的套接字计时从同步处理器返回时开始。一个工作线程处理慢请求时，其他连接的数据可能已经到达，仍在完成端口排队。工作线程先标记超时的等待操作，再把检查消息排到同一队列末尾。排在前面的完成事件会撤销旧标记。检查消息到达时，线程只关闭仍带标记的连接。每个工作线程最多保留一条检查消息。同步阻塞仍会拉高延迟，客户端也有自己的超时设置。

[并发回归检查](../tests/aot/worker-storage.cjs)用一个工作线程、16 条长连接和 600 毫秒超时验证这一点。一条连接执行 1,400 毫秒的回调，其余 15 条在此期间提交请求。33 次请求全部通过，连接没有重建。另一个用例让两条连接分别保持空闲和只发出部分请求头，确认两者超时后都可把位置让给新连接。关闭服务器时取消的读取单独处理。

[不使用数据库的用例](../tests/aot/completion-queue.eva)把超时设为 500 毫秒，让一个请求停留 1,050 毫秒。每轮保留 24 条活跃连接，另外添加 8 条故意停滞的连接。[测试客户端](../tests/aot/completion-queue.cjs)轮换慢回调所在的连接，并检查空位能否再次使用。常规检查跑两轮。以下命令跑 20 轮，期望 505 次请求成功，恰好 160 条停滞连接过期。

```powershell
node tests/aot/completion-queue.cjs .\eva.exe --extended
```

预约服务先初始化文件，再用 `(assoc (assoc (http/options 8794) :max-clients 128) :sqlite-file path)` 监听。每个工作线程最多保留一条只读和一条读写连接。正常退出时看 `SQLITE` 一行，比较 `opened` 和 `closed`。它们统计的是数据库连接。套接字另看 `connections`。复用范围、写锁和状态限制见 [SQLite 说明](storage.md#worker-connections)。

## JSON 约定

```eva
(import "std/json" :as json)
(def result (json/parse "{\"paid\":false,\"items\":[1,null]}"))
(if (get result :ok)
  (print (json/encode (get result :value)))
  (print (get result :error) (get result :offset)))
```

- `json/parse` 接受字符串或 UTF-8 字节。成功返回 `{:ok true :value ...}`，错误返回 `{:ok false :error message :offset n}`。位置按零起点的 UTF-8 字节计，非法数字指向数字开头。应读取 `:ok`，以区分合法的 `false`、`null` 和错误。
- `json/decode` 直接返回值，失败时终止执行。只用于可信输入。`json/encode` 与内建 `json` 使用同一编码器。
- 对象键解码为普通字符串，数组变为向量，`null` 变为 `nil`。编码时关键字键去掉冒号，因此 `{:id 42}` 解码后为 `{"id" 42}`。同时含有 `:id` 和 `"id"` 的映射不能编码。解析时拒绝解码后重复的对象键、未配对的代理项、非有限数和尾随输入。
- 采用有限 binary64 数值语义，精确的小整数采用立即值。支持指数、次正规数和按最近偶数舍入。负零归一为 0。需要保留超大整数标识或固定十进制精度时使用字符串。编码会检查回读结果，必要时使用 17 位有效数字。
- 单次解析上限为 1 MiB、64 层容器、65,536 个值、每个对象 4,096 个字段、每个数字 1,024 字节。HTTP 传输上限另计。

## 原生 HTTP 客户端

```eva
(import "std/http/client" :as client)
(import "std/json" :as json)
(def r (client/post-json "http://127.0.0.1:8787/shipping" {:amount 42 :member true}))
(if (get r :ok)
  (print (get r :status) (json/parse (get r :body)))
  (print (get r :error) (get r :code)))
```

`client/get` 接收 URL。`client/post-json` 接收 URL 与待编码的值。更一般的请求使用 `client/request`。

```eva
(client/request {:url "http://127.0.0.1:8787/health"
                 :method "GET" :headers {"Accept" "application/json"}
                 :timeout-ms 3000})
```

- `:url` 为 HTTP 或 HTTPS 的绝对 URL，长度上限 8,192 个 ASCII 字节。非 ASCII 参数可用 `web/encode-component` 编码。`:method` 默认 GET，`:body` 可为字符串或字节，请求与响应正文各限 1 MiB。超时参数为 1 至 60,000 毫秒，默认 3,000 毫秒，应用于各网络阶段。
- 收到 HTTP 响应时返回 `{:ok true :status code :headers fields :body bytes}`，包括 4xx 和 5xx。响应头使用小写键，重名保留末值，最多 128 个不同字段。请求失败返回 `{:ok false :error message :code n}`，本地参数错误代码为 0。
- 客户端通过系统 WinHTTP 直连，禁用自动重定向、自动认证和 Cookie。HTTPS 由系统处理。本版互测仅覆盖本机明文 HTTP，未用外部 TLS 服务做联网验证。
