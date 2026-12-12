"""Load Folio Studio into Codex Desktop over local CDP (one-shot, watch, or remove)."""
import argparse
import base64
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
import re
import signal
import socket
import struct
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener

try:
    import websocket as _ws_mod
except ImportError:
    _ws_mod = None


def _default_state_dir() -> Path:
    env_dir = os.environ.get("FOLIO_STATE_DIR")
    if env_dir:
        return Path(env_dir)
    legacy = Path(r"D:\CodexProgress")
    if legacy.exists():
        return legacy
    local = os.environ.get("LOCALAPPDATA")
    if local:
        return Path(local) / "CodexFolio"
    return Path.home() / ".codex-folio"


STATE_DIR = _default_state_dir()
WATCHER_PID_FILE = STATE_DIR / "folio-watcher.pid"
DAEMON_LOG_FILE = STATE_DIR / "folio-daemon.log"


class _StdlibWS:
    """Minimal RFC 6455 loopback WebSocket client so attach.py works with zero pip packages."""

    def __init__(self, url: str, timeout: float = 6.0):
        parsed = urlsplit(url)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or 80
        path = parsed.path or "/"
        if parsed.query:
            path += "?" + parsed.query
        self._sock = socket.create_connection((host, port), timeout=timeout)
        self._sock.settimeout(timeout)
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        )
        self._sock.sendall(req.encode("ascii"))
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self._sock.recv(4096)
            if not chunk:
                raise ConnectionError("WebSocket handshake failed")
            buf += chunk
        header, rest = buf.split(b"\r\n\r\n", 1)
        if b" 101 " not in header.splitlines()[0]:
            raise ConnectionError(f"WebSocket handshake rejected: {header.splitlines()[0]!r}")
        self._buf = bytearray(rest)

    def _read_exact(self, n: int) -> bytes:
        while len(self._buf) < n:
            chunk = self._sock.recv(max(4096, n - len(self._buf)))
            if not chunk:
                raise ConnectionError("WebSocket closed unexpectedly")
            self._buf.extend(chunk)
        out = bytes(self._buf[:n])
        del self._buf[:n]
        return out

    def send(self, text: str):
        payload = text.encode("utf-8")
        mask = os.urandom(4)
        length = len(payload)
        header = bytearray([0x81])
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask)
        masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
        self._sock.sendall(bytes(header) + masked)

    def recv(self) -> str:
        chunks = []
        while True:
            b1, b2 = self._read_exact(2)
            fin = bool(b1 & 0x80)
            opcode = b1 & 0x0F
            masked = bool(b2 & 0x80)
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._read_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._read_exact(8))[0]
            mask = self._read_exact(4) if masked else None
            data = self._read_exact(length) if length else b""
            if mask:
                data = bytes(b ^ mask[i & 3] for i, b in enumerate(data))
            if opcode == 0x8:
                raise ConnectionError("WebSocket close frame received")
            if opcode == 0x9:  # ping -> pong
                pong_mask = os.urandom(4)
                p = bytearray([0x8A, 0x80 | len(data)])
                p.extend(pong_mask)
                p.extend(b ^ pong_mask[i & 3] for i, b in enumerate(data))
                self._sock.sendall(bytes(p))
                continue
            if opcode == 0xA:  # pong
                continue
            chunks.append(data)
            if fin:
                return b"".join(chunks).decode("utf-8", errors="replace")

    def close(self):
        try:
            self._sock.close()
        except OSError:
            pass


def _ws_connect(url: str, timeout: float = 6.0):
    if _ws_mod is not None:
        return _ws_mod.create_connection(url, suppress_origin=True, timeout=timeout)
    return _StdlibWS(url, timeout=timeout)


def _dlog(msg: str):
    try:
        DAEMON_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        if DAEMON_LOG_FILE.exists() and DAEMON_LOG_FILE.stat().st_size > 65536:
            lines = DAEMON_LOG_FILE.read_text(encoding="utf8", errors="ignore").splitlines()[-120:]
            DAEMON_LOG_FILE.write_text("\n".join(lines) + "\n", encoding="utf8")
        ts = time.strftime("%Y-%m-%d %H:%M:%S")
        with DAEMON_LOG_FILE.open("a", encoding="utf8") as f:
            f.write(f"{ts} [PID={os.getpid()}] {msg}\n")
    except OSError:
        pass


class _UNICODE_STRING(ctypes.Structure):
    _fields_ = [
        ("Length", wintypes.USHORT),
        ("MaximumLength", wintypes.USHORT),
        ("Buffer", wintypes.LPWSTR),
    ]


def _current_desktop_name() -> str:
    if os.name != "nt":
        return ""
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        hdesk = user32.GetThreadDesktop(kernel32.GetCurrentThreadId())
        buf = ctypes.create_unicode_buffer(128)
        needed = ctypes.c_uint()
        if user32.GetUserObjectInformationW(hdesk, 2, buf, ctypes.sizeof(buf), ctypes.byref(needed)):
            return buf.value
    except Exception:
        pass
    return ""


def _enum_pids():
    if os.name != "nt":
        return set()
    psapi = ctypes.windll.psapi
    arr = (wintypes.DWORD * 4096)()
    needed = wintypes.DWORD()
    if not psapi.EnumProcesses(ctypes.byref(arr), ctypes.sizeof(arr), ctypes.byref(needed)):
        return set()
    count = min(4096, needed.value // ctypes.sizeof(wintypes.DWORD))
    return {int(arr[i]) for i in range(count) if arr[i]}


def _get_process_cmdline(pid: int):
    if os.name != "nt" or pid <= 4:
        return None
    kernel32 = ctypes.windll.kernel32
    ntdll = ctypes.windll.ntdll
    h = kernel32.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return None
    try:
        buf = ctypes.create_string_buffer(8192)
        ret_len = wintypes.ULONG()
        # ProcessCommandLineInformation = 60
        st = ntdll.NtQueryInformationProcess(h, 60, buf, len(buf), ctypes.byref(ret_len))
        if st != 0:
            return None
        us = _UNICODE_STRING.from_buffer(buf)
        if not us.Buffer or us.Length == 0:
            return ""
        return us.Buffer[: us.Length // 2]
    except Exception:
        return None
    finally:
        kernel32.CloseHandle(h)


def _process_age_seconds(pid: int):
    ct = _process_creation_time(pid)
    if ct is None:
        return None
    # FILETIME epoch 1601-01-01 -> Unix epoch 1970-01-01 delta in 100ns ticks
    unix_ts = (ct - 116444736000000000) / 1e7
    return max(0.0, time.time() - unix_ts)


def _terminate_pid(pid: int, wait_ms: int = 1000) -> bool:
    if os.name != "nt" or pid <= 4:
        return False
    kernel32 = ctypes.windll.kernel32
    SYNCHRONIZE = 0x00100000
    PROCESS_TERMINATE = 0x0001
    h = kernel32.OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, False, int(pid))
    if not h:
        return False
    try:
        kernel32.TerminateProcess(h, 0)
        kernel32.WaitForSingleObject(h, int(wait_ms))
        return True
    finally:
        kernel32.CloseHandle(h)


def _is_main_codex_browser_cmd(cmd: str) -> bool:
    if not cmd:
        return False
    low = cmd.lower()
    if "--type=" in low or "folio-isolated-profile" in low:
        return False
    return (
        ("openai.codex_" in low and "\\app\\chatgpt.exe" in low)
        or "chatgpt-desktop.exe" in low
    )


def _extract_forwarded_args(cmd: str):
    """Preserve protocol URIs (e.g. codex://threads/...) when handing off a cold launch."""
    return re.findall(r"codex://[^\s\"']+", cmd or "", flags=re.IGNORECASE)


def _has_running_cdp_codex(pids) -> bool:
    for pid in pids:
        cmd = _get_process_cmdline(pid)
        if cmd and _is_main_codex_browser_cmd(cmd) and "--remote-debugging-port=" in cmd.lower():
            return True
    return False


def _has_active_msix_update(profiles) -> bool:
    """Return True if Codex's windows-updates folder shows an update handoff within the last 30s."""
    now = time.time()
    for prof in profiles:
        upd = Path(prof) / "windows-updates"
        if not upd.exists():
            continue
        try:
            for src in upd.rglob("*.source.json"):
                st = src.stat()
                if 0 <= now - st.st_mtime <= 30.0:
                    dest = src.with_name(src.name.replace(".source.json", ".destination.json"))
                    if not dest.exists():
                        return True
        except OSError:
            continue
    return False


def _launch_cdp_codex(extra_args=None):
    local = Path(os.environ.get("LOCALAPPDATA", ""))
    roaming = Path(os.environ.get("APPDATA", ""))
    alias = local / "Microsoft" / "WindowsApps" / "chatgpt-desktop.exe"
    if not alias.exists():
        return None
    main_user_data = roaming / "Codex" / "web" / "Codex"
    args = [
        str(alias),
        f"--user-data-dir={main_user_data}",
        "--remote-debugging-port=0",
        "--remote-debugging-address=127.0.0.1",
    ]
    if extra_args:
        args.extend(extra_args)
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 1  # SW_SHOWNORMAL
    # Right after an MSIX package update, Windows briefly swaps the AppExecutionAlias reparse point.
    for attempt in range(4):
        try:
            proc = subprocess.Popen(args, startupinfo=si, close_fds=True)
            return proc.pid
        except OSError as exc:
            _dlog(f"launch attempt {attempt + 1} failed: {exc}")
            if attempt < 3:
                time.sleep(0.25)
    return None


def _clear_stale_port_files(profiles):
    for prof in profiles:
        pf = Path(prof) / "DevToolsActivePort"
        try:
            pf.unlink(missing_ok=True)
        except OSError:
            pass


def _process_creation_time(pid: int):
    """Return Windows process creation FILETIME (int) or None if process does not exist."""
    if os.name != "nt" or pid <= 0:
        return None
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not handle:
        return None
    try:
        ct = ctypes.c_uint64()
        et = ctypes.c_uint64()
        kt = ctypes.c_uint64()
        ut = ctypes.c_uint64()
        if not kernel32.GetProcessTimes(
            handle, ctypes.byref(ct), ctypes.byref(et), ctypes.byref(kt), ctypes.byref(ut)
        ):
            return None
        return ct.value
    finally:
        kernel32.CloseHandle(handle)


def _read_watcher_record():
    if not WATCHER_PID_FILE.exists():
        return None, None
    try:
        raw = WATCHER_PID_FILE.read_text(encoding="utf8").strip()
        if ":" in raw:
            p_str, ct_str = raw.split(":", 1)
            return int(p_str), int(ct_str)
        return int(raw), None
    except Exception:
        return None, None


def _write_watcher_record():
    WATCHER_PID_FILE.parent.mkdir(parents=True, exist_ok=True)
    pid = os.getpid()
    ct = _process_creation_time(pid)
    text = f"{pid}:{ct}" if ct is not None else str(pid)
    WATCHER_PID_FILE.write_text(text, encoding="utf8")
    return text


def default_profile_candidates():
    local = Path(os.environ.get("LOCALAPPDATA", ""))
    roaming = Path(os.environ.get("APPDATA", ""))
    cands = []
    packages = local / "Packages"
    if packages.exists():
        for pkg in sorted(packages.glob("OpenAI.Codex_*")):
            web_root = pkg / "LocalCache" / "Roaming" / "Codex" / "web"
            for name in ("Codex", "chatgpt-desktop"):
                p = web_root / name
                if p.exists():
                    cands.append(p)
    cands.append(roaming / "Codex" / "web" / "Codex")
    cands.append(roaming / "Codex" / "web" / "chatgpt-desktop")
    seen = set()
    uniq = []
    for p in cands:
        key = str(p).lower()
        if key not in seen:
            seen.add(key)
            uniq.append(p)
    return uniq


def _build_payload(base: Path, remove: bool):
    if remove:
        return "window.folioDispose?.()"
    css = (base / "native.css").read_text(encoding="utf8")
    parts = []
    for helper in ("crab-assets.js", "mascot-core.js"):
        hp = base / helper
        if hp.exists():
            parts.append(hp.read_text(encoding="utf8"))
    parts.append((base / "native.js").read_text(encoding="utf8").replace("FOLIO_STYLESHEET", json.dumps(css)))
    return "\n;\n".join(parts)


def _eval_ws(ws, expression: str, call_id: int):
    ws.send(json.dumps({
        "id": call_id,
        "method": "Runtime.evaluate",
        "params": {"expression": expression, "returnByValue": True},
    }))
    while True:
        reply = json.loads(ws.recv())
        if reply.get("id") == call_id:
            if "error" in reply or "exceptionDetails" in reply.get("result", {}):
                detail = reply.get("error") or reply.get("result", {}).get("exceptionDetails")
                raise RuntimeError(f"Folio could not mount on this client: {detail}")
            return reply.get("result", {}).get("result", {}).get("value")


def _find_targets(profiles, opener):
    ranked = []
    for prof in profiles:
        pf = Path(prof) / "DevToolsActivePort"
        if pf.exists():
            try:
                ranked.append((pf.stat().st_mtime, pf))
            except OSError:
                pass
    ranked.sort(key=lambda item: item[0], reverse=True)
    for _, pf in ranked:
        try:
            port = int(pf.read_text(encoding="utf8").splitlines()[0])
            origin = f"127.0.0.1:{port}"
            with opener.open("http://" + origin + "/json/list", timeout=1.0) as response:
                targets = json.load(response)
            pages = [
                t for t in targets
                if t.get("type") == "page"
                and t.get("url", "").split("?")[0].split("#")[0] == "app://-/index.html"
                and str(t.get("webSocketDebuggerUrl", "")).startswith("ws://" + origin + "/devtools/page/")
            ]
            if pages:
                return pages, pf.parent
        except Exception:
            continue
    return [], None


def stop_existing_watcher():
    pid, saved_ct = _read_watcher_record()
    if pid and pid > 0 and pid != os.getpid():
        try:
            cur_ct = _process_creation_time(pid)
            # Only terminate if the process still exists AND matches creation time (prevents killing recycled PIDs)
            if cur_ct is not None and (saved_ct is None or cur_ct == saved_ct):
                os.kill(pid, signal.SIGTERM)
        except Exception:
            pass
    try:
        WATCHER_PID_FILE.unlink(missing_ok=True)
    except OSError:
        pass


def attach(profiles, remove: bool = False, if_needed: bool = False):
    if remove:
        stop_existing_watcher()
    base = Path(__file__).resolve().parent
    expression = None
    opener = build_opener(ProxyHandler({}))
    max_attempts = 6 if (remove or if_needed) else 70
    for attempt in range(max_attempts):
        pages, _ = _find_targets(profiles, opener)
        if pages:
            mounted_any = False
            for idx, page in enumerate(pages):
                ws = _ws_connect(page["webSocketDebuggerUrl"], timeout=6)
                try:
                    if not remove:
                        for wait_i in range(60):
                            if _eval_ws(ws, "location.origin === 'app://-' && Boolean(document.head && document.body)", 10 + wait_i):
                                break
                            time.sleep(0.1)
                        if if_needed and _eval_ws(ws, "typeof window.folioDispose === 'function'", 90 + idx):
                            mounted_any = True
                            continue
                    if expression is None:
                        expression = _build_payload(base, remove)
                    _eval_ws(ws, expression, 100 + idx)
                    mounted_any = True
                finally:
                    ws.close()
            if mounted_any:
                return
        if attempt == max_attempts - 1:
            if remove:
                return
            raise RuntimeError("Codex workspace window unavailable")
        time.sleep(0.5)


def watch(profiles):
    """Single-instance lightweight watcher: keeps Folio mounted on reload & hot-reloads edits."""
    stop_existing_watcher()
    my_record = _write_watcher_record()

    base = Path(__file__).resolve().parent
    opener = build_opener(ProxyHandler({}))
    attached_once = False
    misses = 0
    page_hashes = {}

    try:
        while True:
            pages, _ = _find_targets(profiles, opener)
            if pages:
                misses = 0
                h = hashlib.sha256()
                for fname in ("native.css", "native.js", "crab-assets.js", "mascot-core.js"):
                    fp = base / fname
                    if fp.exists():
                        h.update(fp.read_bytes())
                cur_hash = h.hexdigest()
                payload = None
                active_ids = set()
                for page in pages:
                    pid = page.get("id") or page["webSocketDebuggerUrl"]
                    active_ids.add(pid)
                    try:
                        ws = _ws_connect(page["webSocketDebuggerUrl"], timeout=4)
                        try:
                            ready = _eval_ws(ws, "Boolean(document.querySelector('[data-app-shell-frame]'))", 1)
                            if not ready:
                                continue
                            mounted = _eval_ws(ws, "typeof window.folioDispose === 'function'", 2)
                            if not mounted or page_hashes.get(pid) != cur_hash:
                                if payload is None:
                                    payload = _build_payload(base, False)
                                _eval_ws(ws, payload, 3)
                                page_hashes[pid] = cur_hash
                                attached_once = True
                        finally:
                            ws.close()
                    except Exception:
                        pass
                for stale in list(page_hashes):
                    if stale not in active_ids:
                        page_hashes.pop(stale, None)
            else:
                misses += 1
                # Exit cleanly once Codex has been closed for ~20s (or never appeared in 90s)
                if (attached_once and misses >= 10) or (not attached_once and misses >= 45):
                    return
            time.sleep(2.0)
    finally:
        try:
            if WATCHER_PID_FILE.exists() and WATCHER_PID_FILE.read_text(encoding="utf8").strip() == my_record:
                WATCHER_PID_FILE.unlink(missing_ok=True)
        except OSError:
            pass


def _acquire_daemon_mutex():
    """Return Windows mutex handle if acquired uniquely, or None if already running."""
    if os.name != "nt":
        return 1
    kernel32 = ctypes.windll.kernel32
    kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_bool, ctypes.c_wchar_p]
    kernel32.CreateMutexW.restype = ctypes.c_void_p
    handle = kernel32.CreateMutexW(None, False, "Local\\CodexFolioDaemon")
    if not handle:
        return None
    ERROR_ALREADY_EXISTS = 183
    if kernel32.GetLastError() == ERROR_ALREADY_EXISTS:
        kernel32.CloseHandle(handle)
        return None
    return handle


def _release_daemon_mutex(handle):
    if os.name == "nt" and handle:
        try:
            ctypes.windll.kernel32.CloseHandle(handle)
        except Exception:
            pass


def _asset_signature(base: Path):
    sigs = []
    for fname in ("native.css", "native.js", "crab-assets.js", "mascot-core.js"):
        fp = base / fname
        try:
            st = fp.stat()
            sigs.append((fname, st.st_mtime_ns, st.st_size))
        except OSError:
            sigs.append((fname, 0, 0))
    return tuple(sigs)


def _port_file_entries(profiles):
    entries = []
    for prof in profiles:
        pf = Path(prof) / "DevToolsActivePort"
        try:
            st = pf.stat()
            entries.append((pf, (st.st_mtime_ns, st.st_size)))
        except OSError:
            continue
    entries.sort(key=lambda item: item[1][0], reverse=True)
    return entries


def _probe_port_file(pf: Path, opener):
    """Return ('ok', pages), ('warming', []), or ('dead', [])."""
    try:
        lines = pf.read_text(encoding="utf8").splitlines()
        if not lines:
            return "warming", []
        port = int(lines[0].strip())
    except Exception:
        return "warming", []
    origin = f"127.0.0.1:{port}"
    try:
        with opener.open("http://" + origin + "/json/list", timeout=0.6) as response:
            targets = json.load(response)
    except Exception:
        return "dead", []
    pages = [
        t for t in targets
        if t.get("type") == "page"
        and t.get("url", "").split("?")[0].split("#")[0] == "app://-/index.html"
        and str(t.get("webSocketDebuggerUrl", "")).startswith("ws://" + origin + "/devtools/page/")
    ]
    return ("ok", pages) if pages else ("warming", [])


def daemon(profiles, replace: bool = False):
    """Zero-CPU idle resident daemon: universally hands off any cold ChatGPT/Codex launch to CDP & injects Folio before first paint."""
    if replace:
        stop_existing_watcher()
        for _ in range(25):
            handle = _acquire_daemon_mutex()
            if handle:
                break
            time.sleep(0.1)
    else:
        handle = _acquire_daemon_mutex()
    if not handle:
        return

    my_record = _write_watcher_record()
    base = Path(__file__).resolve().parent
    opener = build_opener(ProxyHandler({}))
    cached_sig = None
    cached_payload = None
    page_hashes = {}
    dead_sigs = {}
    warming_since = {}

    desktop_name = _current_desktop_name()
    can_handoff = desktop_name.lower() == "default"
    seen_pids = _enum_pids()
    last_handoff_ts = 0.0
    _dlog(f"daemon started desktop={desktop_name!r} can_handoff={can_handoff}")

    try:
        while True:
            # Universal cold-start handoff: only active on WinSta0\Default when no CDP Codex is currently mounted
            if can_handoff and not page_hashes:
                cur_pids = _enum_pids()
                new_pids = cur_pids - seen_pids
                seen_pids = cur_pids
                if new_pids and (time.monotonic() - last_handoff_ts) > 5.0:
                    for npid in new_pids:
                        cmd = _get_process_cmdline(npid)
                        if not cmd or not _is_main_codex_browser_cmd(cmd):
                            continue
                        if "--remote-debugging-port=" in cmd.lower():
                            continue
                        age = _process_age_seconds(npid)
                        if age is None or age > 3.5:
                            continue
                        if _has_running_cdp_codex(cur_pids - {npid}):
                            _dlog(f"skip handoff pid={npid} (CDP Codex already running)")
                            continue
                        extra = _extract_forwarded_args(cmd)
                        if _has_active_msix_update(profiles):
                            # Let MSIX Store update finish post-install activation & alias swap before switching to CDP
                            _dlog(f"post-update handoff detected pid={npid}; waiting 2.2s for MSIX activation handshake")
                            time.sleep(2.2)
                        elif age < 0.18:
                            # Brief grace so Windows ShellExecute / MSIX CreateProcess activation never aborts with Access Denied
                            time.sleep(0.18 - age)
                        _dlog(f"universal handoff: non-CDP ChatGPT pid={npid} age={age:.2f}s -> relaunching with CDP")
                        _terminate_pid(npid, wait_ms=1200)
                        time.sleep(0.12)
                        _clear_stale_port_files(profiles)
                        dead_sigs.clear()
                        warming_since.clear()
                        new_cdp_pid = _launch_cdp_codex(extra)
                        last_handoff_ts = time.monotonic()
                        if new_cdp_pid:
                            seen_pids.add(new_cdp_pid)
                            _dlog(f"universal handoff spawned cdp pid={new_cdp_pid}")
                        break

            entries = _port_file_entries(profiles)
            live_pages = []
            any_warming = False
            now = time.monotonic()

            for pf, sig in entries:
                key = str(pf).lower()
                if dead_sigs.get(key) == sig:
                    continue
                status, pages = _probe_port_file(pf, opener)
                if status == "ok":
                    warming_since.pop(key, None)
                    dead_sigs.pop(key, None)
                    live_pages = pages
                    break
                elif status == "warming":
                    first_seen = warming_since.setdefault(key, now)
                    if now - first_seen < 25.0:
                        any_warming = True
                    else:
                        dead_sigs[key] = sig
                        warming_since.pop(key, None)
                else:
                    first_seen = warming_since.setdefault(key, now)
                    if now - first_seen < 1.2:
                        any_warming = True
                    else:
                        dead_sigs[key] = sig
                        warming_since.pop(key, None)

            if live_pages:
                cur_sig = _asset_signature(base)
                if cur_sig != cached_sig or cached_payload is None:
                    cached_payload = _build_payload(base, False)
                    cached_sig = cur_sig
                active_ids = set()
                all_mounted = True
                for page in live_pages:
                    pid = page.get("id") or page["webSocketDebuggerUrl"]
                    active_ids.add(pid)
                    try:
                        ws = _ws_connect(
                            page["webSocketDebuggerUrl"],
                            timeout=12 if pid not in page_hashes else 4,
                        )
                        try:
                            # Wait for actual app://- navigation commit + head/body (not initial about:blank!)
                            ready_expr = "location.origin === 'app://-' && Boolean(document.head && document.body)"
                            ready = False
                            if pid not in page_hashes:
                                for wait_i in range(60):
                                    if _eval_ws(ws, ready_expr, 10 + wait_i):
                                        ready = True
                                        break
                                    time.sleep(0.08)
                            else:
                                ready = _eval_ws(ws, ready_expr, 1)
                            if not ready:
                                all_mounted = False
                                continue
                            mounted = _eval_ws(ws, "typeof window.folioDispose === 'function'", 2)
                            if not mounted or page_hashes.get(pid) != cur_sig:
                                _eval_ws(ws, cached_payload, 3)
                                if _eval_ws(ws, "typeof window.folioDispose === 'function'", 4):
                                    page_hashes[pid] = cur_sig
                                    _dlog(f"mounted Folio on page={pid[:12]}..")
                                else:
                                    all_mounted = False
                        finally:
                            ws.close()
                    except Exception:
                        all_mounted = False
                for stale in list(page_hashes):
                    if stale not in active_ids:
                        page_hashes.pop(stale, None)
                if all_mounted:
                    seen_pids = _enum_pids()
                time.sleep(1.8 if all_mounted else 0.12)
            else:
                if page_hashes:
                    page_hashes.clear()
                    seen_pids = _enum_pids()
                if any_warming:
                    time.sleep(0.10)
                elif can_handoff:
                    time.sleep(0.10)
                else:
                    time.sleep(0.35)
    finally:
        try:
            if WATCHER_PID_FILE.exists() and WATCHER_PID_FILE.read_text(encoding="utf8").strip() == my_record:
                WATCHER_PID_FILE.unlink(missing_ok=True)
        except OSError:
            pass
        _release_daemon_mutex(handle)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("profile", nargs="?", type=Path, default=None)
    parser.add_argument("--remove", action="store_true")
    parser.add_argument("--watch", action="store_true")
    parser.add_argument("--daemon", action="store_true")
    parser.add_argument("--replace", action="store_true")
    parser.add_argument("--probe", action="store_true")
    parser.add_argument("--if-needed", action="store_true")
    options = parser.parse_args()
    profiles = [options.profile] if options.profile else default_profile_candidates()
    if options.probe:
        pages, prof = _find_targets(profiles, build_opener(ProxyHandler({})))
        print(json.dumps({"reachable": bool(pages), "pages": len(pages), "profile": str(prof) if prof else None}))
    elif options.daemon:
        daemon(profiles, replace=options.replace)
    elif options.watch:
        watch(profiles)
    else:
        attach(profiles, options.remove, options.if_needed)
