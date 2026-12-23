"""Start the local Windows tea preview, reusing healthy services."""
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import ProxyHandler, build_opener
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
WEB = "http://127.0.0.1:5182"
API = "http://127.0.0.1:8002"
http = build_opener(ProxyHandler({}))


def ready(url, marker):
    try:
        with http.open(url, timeout=1) as response:
            return marker in response.read(65536)
    except OSError:
        return False


def ensure(name, cwd, args, url, marker):
    if ready(url, marker):
        return
    log = ROOT / ".local" / f"tea-{name}.log"
    log.parent.mkdir(exist_ok=True)
    print(f"正在启动{name}…", flush=True)
    with log.open("ab") as out:
        process = subprocess.Popen(
            args, cwd=cwd, env={**os.environ, "EGGHERO_DEV_API": API},
            stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if ready(url, marker):
            return
        if process.poll() is not None:
            break
        time.sleep(0.3)
    sys.exit(f"{name}启动失败，请检查端口或查看日志 {log}")


if __name__ == "__main__":
    ensure("后端", ROOT, [sys.executable, "-m", "uvicorn", "backend.app:app",
           "--host", "127.0.0.1", "--port", "8002", "--no-access-log"],
           API + "/api/health", b'"rehearsal"')
    ensure("前端", ROOT / "frontend", ["node", "node_modules/vite/bin/vite.js",
           "--host", "127.0.0.1"], WEB, b"egghero")
    if not ready(WEB + "/api/health", b'"rehearsal"'):
        sys.exit("页面无法连接预演服务，请检查 5182 端口的代理设置。")
    url = WEB + "/?preview=tea"
    print(url)
    if "--no-open" not in sys.argv:
        webbrowser.open(url)
