"""HTTP/1.1 adapter using only the Python standard library."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote
import sys

from booking import Service


class Server(ThreadingHTTPServer):
    request_queue_size = 256


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True
    wbufsize = 8192
    timeout = 15

    def handle_request(self):
        size = int(self.headers.get("Content-Length", "0"))
        if not 0 <= size <= 65536:
            self.close_connection = True
            self.send_error(413)
            return
        raw = self.rfile.read(size) if size else b""
        method = "GET" if self.command == "HEAD" else self.command
        path = unquote(self.path.partition("?")[0])
        code, payload = application.handle(method, path, self.headers.get("Content-Type", ""), raw)
        self.send_response_only(code)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    do_GET = do_POST = do_HEAD = do_PUT = do_DELETE = handle_request


if __name__ == "__main__":
    application = Service(int(sys.argv[1]) if len(sys.argv)>1 else 8, "--pool" in sys.argv)
    with Server(("127.0.0.1", 0), Handler) as server:
        print(f"LISTEN 127.0.0.1:{server.server_port}", flush=True)
        server.serve_forever()
