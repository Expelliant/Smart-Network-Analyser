from fastapi import FastAPI
from fastapi import Request
from fastapi.responses import StreamingResponse
import subprocess
import statistics
import threading
import time
import platform
import re

import requests
import os
from typing import List, Dict
import uuid
import json
from pathlib import Path
from threading import Lock
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
from queue import Queue, Empty
from typing import Any

# Optional imports
try:
    from ping3 import ping
except Exception:
    ping = None
try:
    import psutil
except Exception:
    psutil = None

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Global cache for bandwidth results so /realmetrics stays fast and non-blocking
speedtest_cache = {
    "download": None,
    "upload": None,
    "error": None,
    "updated_at": 0
}

# In-memory store for full model replies (id -> full text). Thread-safe for simple demo use.
full_responses: Dict[str, str] = {}
full_responses_lock = Lock()

# File persistence for full responses so ids survive restarts
FULL_RESPONSES_FILE = Path(__file__).resolve().parent / 'full_responses.json'

def load_full_responses():
    try:
        if FULL_RESPONSES_FILE.exists():
            with FULL_RESPONSES_FILE.open('r', encoding='utf-8') as f:
                data = json.load(f)
                if isinstance(data, dict):
                    with full_responses_lock:
                        full_responses.clear()
                        for k, v in data.items():
                            if isinstance(k, str) and isinstance(v, str):
                                full_responses[k] = v
    except Exception as e:
        print(f"Failed to load full_responses from disk: {e}")

def save_full_responses():
    try:
        with full_responses_lock:
            tmp = FULL_RESPONSES_FILE.with_suffix('.tmp')
            with tmp.open('w', encoding='utf-8') as f:
                json.dump(full_responses, f, ensure_ascii=False, indent=2)
            tmp.replace(FULL_RESPONSES_FILE)
    except Exception as e:
        print(f"Failed to save full_responses to disk: {e}")


def detect_default_gateway() -> str:
    try:
        if platform.system().lower().startswith('win'):
            ipconfig = subprocess.run(["ipconfig"], capture_output=True, text=True, timeout=5)
            m = re.search(r'Default Gateway[\s.:]*([0-9]{1,3}(?:\.[0-9]{1,3}){3})', ipconfig.stdout)
            if m:
                return m.group(1)
        else:
            ipr = subprocess.run(["ip", "route"], capture_output=True, text=True, timeout=5)
            m = re.search(r'default via ([0-9]{1,3}(?:\.[0-9]{1,3}){3})', ipr.stdout)
            if m:
                return m.group(1)
    except Exception:
        pass
    return None


def run_speedtest_once() -> Dict[str, object]:
    result = {"download": None, "upload": None, "error": None}
    errors = []
    # Try speedtest python module first
    try:
        import speedtest as st
        s = st.Speedtest()
        s.get_best_server()
        d = s.download()
        u = s.upload(pre_allocate=False)
        result["download"] = round(d / 1e6, 2)
        result["upload"] = round(u / 1e6, 2)
        return result
    except Exception as e:
        errors.append(f"speedtest module error: {e}")

    # Fallback: speedtest CLI (if available)
    try:
        proc = subprocess.run(["speedtest", "--simple"], capture_output=True, text=True, timeout=60)
        out = proc.stdout or ""
        dl = None
        ul = None
        for line in out.splitlines():
            if line.startswith("Download"):
                try:
                    dl = float(line.split()[1])
                except Exception:
                    pass
            if line.startswith("Upload"):
                try:
                    ul = float(line.split()[1])
                except Exception:
                    pass
        if dl is not None:
            result["download"] = round(dl, 2)
        if ul is not None:
            result["upload"] = round(ul, 2)
        if result["download"] is not None or result["upload"] is not None:
            return result
        errors.append("speedtest CLI produced no values")
    except Exception as e:
        errors.append(f"speedtest CLI error: {e}")

    # Last-resort fallback: measure throughput to a reliable file via HTTP streaming (short sample)
    try:
        test_url = "http://ipv4.download.thinkbroadband.com/5MB.zip"
        start = time.time()
        r = requests.get(test_url, stream=True, timeout=30)
        read_bytes = 0
        max_bytes = 1024 * 512  # read up to 512 KB to estimate
        for chunk in r.iter_content(chunk_size=8192):
            if not chunk:
                break
            read_bytes += len(chunk)
            if read_bytes >= max_bytes:
                break
        elapsed = time.time() - start
        if elapsed > 0 and read_bytes > 0:
            mbps = (read_bytes * 8) / elapsed / 1e6
            result["download"] = round(mbps, 2)
            return result
        errors.append("HTTP fallback produced no bytes")
    except Exception as e:
        errors.append(f"HTTP fallback error: {e}")

    result["error"] = " | ".join(errors)
    return result


def speedtest_worker(interval_seconds: int = 120):
    while True:
        try:
            attempt = 0
            res = None
            while attempt < 3:
                res = run_speedtest_once()
                if res.get("download") is not None or res.get("upload") is not None:
                    break
                attempt += 1
                time.sleep(3)
            speedtest_cache["download"] = res.get("download")
            speedtest_cache["upload"] = res.get("upload")
            speedtest_cache["error"] = res.get("error")
            speedtest_cache["updated_at"] = time.time()
        except Exception as e:
            speedtest_cache["error"] = str(e)
        time.sleep(interval_seconds)


def extract_short_answer(text: str, max_sentences: int = 2) -> str:
    """Return the first up to `max_sentences` complete sentences from text.
    If text has fewer sentences, return the whole trimmed text (up to a reasonable length).
    """
    try:
        if not text:
            return ""
        # Normalize whitespace
        s = ' '.join(text.split())
        # Find sentence endings (.?! followed by space or end)
        matches = list(re.finditer(r'.+?[\.\!\?](?:\s|$)', s))
        if not matches:
            # No clear sentence boundaries, return up to 300 chars
            return s[:300].strip()
        parts = [m.group(0).strip() for m in matches]
        selected = parts[:max_sentences]
        out = ' '.join(selected).strip()
        # Fallback to truncated if empty
        return out if out else s[:300].strip()
    except Exception:
        return (text or '')[:300].strip()


def remove_trailing_questions(text: str) -> str:
    """Remove trailing sentences that are questions (likely clarifying follow-ups).
    This will keep the main answer but strip final lines that end with a question mark.
    """
    try:
        if not text:
            return ''
        s = ' '.join(text.split())
        # Split into sentences (preserve punctuation)
        parts = re.findall(r'[^.!?]+[.!?]?', s)
        if not parts:
            return s
        # Remove trailing sentences that end with a question mark
        while parts and parts[-1].strip().endswith('?'):
            parts.pop()
        return ' '.join(p.strip() for p in parts).strip()
    except Exception:
        return text


def remove_clarifying_sentences(text: str) -> str:
    """Remove sentences that look like clarifying requests or follow-ups (e.g., asking the user to provide metrics).
    Keeps the main answer sentences and strips sentences containing common clarifying keywords. Ensures at least
    one sentence is returned; if all are removed, returns the first original sentence.
    """
    try:
        if not text:
            return ''
        s = ' '.join(text.split())
        # Split into sentences with punctuation
        parts = re.findall(r'[^.!?]+[.!?]?', s)
        if not parts:
            return s
        bad_patterns = [
            r"\bplease\b",
            r"\bprovide\b",
            r"\brequest\b",
            r"\bsend\b",
            r"\bcan't\b",
            r"\bcannot\b",
            r"\bunable\b",
            r"\bneed\b",
            r"\bwould you\b",
            r"\bcan you\b",
            r"\bfor me to\b",
            r"\bto assess\b",
        ]
        filtered = []
        for p in parts:
            low = p.lower()
            is_bad = False
            for pat in bad_patterns:
                if re.search(pat, low):
                    is_bad = True
                    break
            if not is_bad:
                filtered.append(p.strip())
        if filtered:
            return ' '.join(filtered).strip()
        # If everything was filtered out, fallback to first sentence
        return parts[0].strip()
    except Exception:
        return text


def prettify_text(text: str) -> str:
    """Do light normalization on model output: decode unicode escapes, replace smart
    quotes with ascii, strip surrounding quotes and extra whitespace, and collapse
    repeated spaces. Returns cleaned text.
    """
    try:
        if not text:
            return ''
        t = str(text)
        # Try to decode common escaped unicode sequences (e.g., \u0027)
        try:
            t = t.encode('utf-8').decode('unicode_escape')
        except Exception:
            pass
        # Replace smart quotes and dashes
        t = t.replace('\u2019', "'").replace('\u2018', "'")
        t = t.replace('\u201c', '"').replace('\u201d', '"')
        t = t.replace('\u2014', '-')
        # Replace any literal smart sequences that escaped through
        t = t.replace('â€™', "'").replace('â€œ', '"').replace('â€”', '-')
        # Remove surrounding quotes if whole text is wrapped
        t = t.strip()
        if (t.startswith('"') and t.endswith('"')) or (t.startswith("'") and t.endswith("'")):
            t = t[1:-1].strip()
        # Collapse whitespace
        t = ' '.join(t.split())
        return t
    except Exception:
        return text



@app.post("/run-speedtest")
def run_speedtest_now():
    """Run a speedtest synchronously (on-demand) and update cache. Returns latest values."""
    try:
        res = run_speedtest_once()
        speedtest_cache["download"] = res.get("download")
        speedtest_cache["upload"] = res.get("upload")
        speedtest_cache["error"] = res.get("error")
        speedtest_cache["updated_at"] = time.time()
        return {"download": speedtest_cache["download"], "upload": speedtest_cache["upload"], "error": speedtest_cache["error"], "updatedAt": speedtest_cache.get("updated_at")}
    except Exception as e:
        return {"download": None, "upload": None, "error": str(e)}


@app.on_event("startup")
def start_background_workers():
    t = threading.Thread(target=speedtest_worker, args=(120,), daemon=True)
    t.start()
    # Load persisted full responses
    load_full_responses()


@app.get("/realmetrics")
def get_real_network_metrics():
    """
    Measures real network metrics: latency, bandwidth, packet loss, jitter.
    Latency/Jitter/Packet Loss: via ping to gateway/8.8.8.8/1.1.1.1
    Bandwidth: cached from background speedtest worker
    """
    result = {
        "latency": None,
        "jitter": None,
        "packetLoss": None,
        "bandwidth": None,
        "upload": None,
        "error": None
    }

    # Prepare ping targets
    targets = ["8.8.8.8", "1.1.1.1"]
    gateway = detect_default_gateway()
    if gateway:
        targets.insert(0, gateway)

    ping_errors: List[str] = []
    def measure_packet_loss(targets: List[str], count: int = 10, timeout_sec: int = 2):
        """Measure packet loss and RTT samples for the provided targets.
        Prefer ping3 when available; otherwise fall back to system `ping` and parse output.
        Returns a tuple (samples_ms_list, loss_pct_or_none, error_msgs)
        """
        samples = []
        total_sent = 0
        total_lost = 0
        errors = []

        # First try ping3 if available
        if ping:
            try:
                for t in targets:
                    for _ in range(count):
                        total_sent += 1
                        try:
                            r = ping(t, timeout=timeout_sec)
                        except Exception:
                            r = None
                        if r is None:
                            total_lost += 1
                        else:
                            try:
                                samples.append(float(r) * 1000.0)
                            except Exception:
                                pass
                loss_pct = round(total_lost / total_sent * 100, 2) if total_sent > 0 else None
                return samples, loss_pct, errors
            except Exception as e:
                errors.append(f"ping3 error: {e}")

        # Fallback: use system ping command and parse output
        for t in targets:
            try:
                if platform.system().lower().startswith('win'):
                    # Windows ping: -n count, -w timeout(ms)
                    timeout_ms = int(timeout_sec * 1000)
                    args = ["ping", "-n", str(count), "-w", str(timeout_ms), t]
                else:
                    # Unix-like ping: -c count, -W timeout (timeout is per-packet in seconds for many implementations)
                    args = ["ping", "-c", str(count), "-W", str(timeout_sec), t]
                proc = subprocess.run(args, capture_output=True, text=True, timeout=(count * (timeout_sec + 1)))
                out = (proc.stdout or "") + "\n" + (proc.stderr or "")

                # Try Windows-style parse: 'Lost = X (Y% loss)'
                m_win = re.search(r'Lost =\s*(\d+).*?\((\d+)%\s*loss\)', out)
                if m_win:
                    lost = int(m_win.group(1))
                    pct = float(m_win.group(2))
                    sent = count
                else:
                    # Try unix style: 'X% packet loss' or 'N packets transmitted, M received'
                    m_unix_pct = re.search(r'(\d+)%\s*packet loss', out)
                    if m_unix_pct:
                        pct = float(m_unix_pct.group(1))
                        sent = count
                        lost = int(round(pct / 100.0 * sent))
                    else:
                        m_tx = re.search(r'(\d+) packets transmitted,\s*(\d+) received', out)
                        if m_tx:
                            sent = int(m_tx.group(1))
                            received = int(m_tx.group(2))
                            lost = max(0, sent - received)
                        else:
                            # As a last resort assume all were sent and none received
                            sent = count
                            # If we see any 'time=' occurrences, treat those as received
                            received = len(re.findall(r'time[=<]\s*([0-9]+(?:\.[0-9]+)?)\s*ms', out))
                            lost = max(0, sent - received)

                total_sent += sent
                total_lost += lost

                # parse RTT times (time=xx ms)
                for m in re.finditer(r'time[=<]\s*([0-9]+(?:\.[0-9]+)?)\s*ms', out):
                    try:
                        samples.append(float(m.group(1)))
                    except Exception:
                        pass
            except Exception as e:
                errors.append(str(e))

        loss_pct = round(total_lost / total_sent * 100, 2) if total_sent > 0 else None
        return samples, loss_pct, errors

    # Use the helper to measure packet loss and RTT samples
    try:
        all_samples, loss_pct, measure_errors = measure_packet_loss(targets, count=10, timeout_sec=2)
        if measure_errors:
            ping_errors.extend(measure_errors)
        if all_samples:
            result["latency"] = round(statistics.mean(all_samples), 2)
            result["jitter"] = round(statistics.stdev(all_samples), 2) if len(all_samples) > 1 else 0.0
        # Only set packetLoss when we were able to calculate it
        result["packetLoss"] = loss_pct
    except Exception as e:
        ping_errors.append(str(e))

    # Use cached speedtest result to keep endpoint fast
    result["bandwidth"] = speedtest_cache.get("download")
    result["upload"] = speedtest_cache.get("upload")
    # include camelCase updatedAt for frontend
    result["updatedAt"] = speedtest_cache.get("updated_at")
    if speedtest_cache.get("error"):
        ping_errors.append(speedtest_cache.get("error"))

    if ping_errors:
        result["error"] = "; ".join(ping_errors)

    return result


class Metrics(BaseModel):
    latency: float
    bandwidth: float
    packetLoss: float
    jitter: float
    history: List[Dict[str, float]] = []


def compute_metric_scores(metrics: Dict[str, float]) -> Dict[str, int]:
    """Compute deterministic per-metric scores (0-100) using the rubric used by frontend."""
    latency = metrics.get('latency')
    bandwidth = metrics.get('bandwidth') if metrics.get('bandwidth') is not None else metrics.get('download')
    packetLoss = metrics.get('packetLoss')
    jitter = metrics.get('jitter')

    def latency_score(v):
        try:
            if v is None:
                return 50
            v = float(v)
            if v <= 50:
                return 100
            if v <= 100:
                return 80
            if v <= 200:
                return 50
            return 20
        except Exception:
            return 50

    def bandwidth_score(v):
        try:
            if v is None:
                return 50
            v = float(v)
            if v >= 100:
                return 100
            if v >= 50:
                return 80
            if v >= 10:
                return 50
            return 20
        except Exception:
            return 50

    def packet_loss_score(v):
        try:
            if v is None:
                return 50
            v = float(v)
            if v <= 0.5:
                return 100
            if v <= 1.0:
                return 90
            if v <= 3.0:
                return 50
            return 20
        except Exception:
            return 50

    def jitter_score(v):
        try:
            if v is None:
                return 50
            v = float(v)
            if v <= 5:
                return 100
            if v <= 10:
                return 80
            if v <= 20:
                return 50
            return 20
        except Exception:
            return 50

    return {
        'latency': latency_score(latency),
        'bandwidth': bandwidth_score(bandwidth),
        'packetLoss': packet_loss_score(packetLoss),
        'jitter': jitter_score(jitter)
    }


@app.post('/analyze')
def analyze(metrics: Metrics):
    """Return deterministic analysis JSON for the AI Analysis page.
    Uses the same rubric the frontend expects and returns strict JSON.
    """
    m = metrics.dict()
    breakdown = compute_metric_scores(m)
    # Weighted average: latency 30%, bandwidth 30%, packetLoss 25%, jitter 15%
    score = round(breakdown['latency'] * 0.30 + breakdown['bandwidth'] * 0.30 + breakdown['packetLoss'] * 0.25 + breakdown['jitter'] * 0.15)
    if score >= 80:
        label = 'Excellent'
    elif score >= 60:
        label = 'Good'
    else:
        label = 'Needs Attention'

    # Use existing helpers for anomalies/root causes/recs by reusing local logic
    # We'll create simple lists consistent with frontend helpers
    history = m.get('history', []) or []
    anomalies = []
    try:
        if len(history) > 1:
            def get_trend(arr, key):
                try:
                    last = arr[-1].get(key)
                    prev = arr[-2].get(key)
                    if last is None or prev is None:
                        return 'stable'
                    if float(last) > float(prev) * 1.2:
                        return 'spike'
                    if float(last) < float(prev) * 0.8:
                        return 'drop'
                    return 'stable'
                except Exception:
                    return 'stable'
            if get_trend(history, 'latency') == 'spike':
                anomalies.append('Sudden spike in latency')
            if get_trend(history, 'packetLoss') == 'spike':
                anomalies.append('Sudden spike in packet loss')
            if get_trend(history, 'bandwidth') == 'drop':
                anomalies.append('Sudden drop in bandwidth')
            if get_trend(history, 'jitter') == 'spike':
                anomalies.append('Sudden spike in jitter')
    except Exception:
        pass

    # Static thresholds
    if m.get('latency') is not None and m.get('latency') > 100:
        anomalies.append('High latency detected')
    if m.get('packetLoss') is not None and m.get('packetLoss') > 1:
        anomalies.append('Packet loss above normal')
    if (m.get('bandwidth') is None and m.get('download') is None) or (m.get('bandwidth') is not None and m.get('bandwidth') < 10):
        anomalies.append('Low bandwidth detected')
    if m.get('jitter') is not None and m.get('jitter') > 10:
        anomalies.append('High jitter detected')

    # Root causes and recommendations (simple deterministic rules)
    root_causes = []
    recs = []
    if m.get('latency') is not None and m.get('latency') > 100:
        root_causes.append('Possible congestion or long network path')
        recs.append('Check for bandwidth-heavy apps, restart router, or use wired connection')
    if m.get('packetLoss') is not None and m.get('packetLoss') > 1:
        root_causes.append('Unstable connection or hardware issues')
        recs.append('Inspect cables, update drivers, or contact ISP')
    if (m.get('bandwidth') is not None and m.get('bandwidth') < 10) or (m.get('bandwidth') is None and m.get('download') is not None and m.get('download') < 10):
        root_causes.append('ISP throttling or high usage')
        recs.append('Limit device usage or upgrade your plan')
    if m.get('jitter') is not None and m.get('jitter') > 10:
        root_causes.append('Network instability or interference')
        recs.append('Reduce WiFi interference, use 5GHz, or move closer to router')
    if not recs:
        recs.append('Your network is healthy!')

    summary = f"Network score {score}/100. {label}."

    # Create pointwise arrays for frontend consumption. These are deterministic and
    # derived from the diagnostics lists above so the UI can render bullets per section.
    summary_points = [f"Network score {score}/100 ({label})"]
    # Add a short issues line if anomalies exist
    if anomalies:
        summary_points.append('Issues: ' + '; '.join(anomalies[:3]))
    else:
        summary_points.append('No major anomalies detected.')

    anomalies_points = anomalies[:] if anomalies else []
    root_causes_points = root_causes[:] if root_causes else []
    recommendations_points = recs[:] if recs else []

    return {
        'score': int(max(0, min(100, score))),
        'label': label,
        'breakdown': breakdown,
        'summary': summary,
        'summary_points': summary_points,
        'anomalies': anomalies,
        'anomalies_points': anomalies_points,
        'root_causes': root_causes,
        'root_causes_points': root_causes_points,
        'recommendations': recs,
        'recommendations_points': recommendations_points
    }


@app.get('/rubric')
def get_rubric():
    """Return the deterministic scoring rubric as JSON so UI can display it."""
    rubric = {
        'latency': [
            {'threshold': 50, 'score': 100, 'op': '<='},
            {'threshold': 100, 'score': 80, 'op': '<='},
            {'threshold': 200, 'score': 50, 'op': '<='},
            {'score': 20}
        ],
        'bandwidth': [
            {'threshold': 100, 'score': 100, 'op': '>='},
            {'threshold': 50, 'score': 80, 'op': '>='},
            {'threshold': 10, 'score': 50, 'op': '>='},
            {'score': 20}
        ],
        'packetLoss': [
            {'threshold': 0.5, 'score': 100, 'op': '<='},
            {'threshold': 1.0, 'score': 90, 'op': '<='},
            {'threshold': 3.0, 'score': 50, 'op': '<='},
            {'score': 20}
        ],
        'jitter': [
            {'threshold': 5, 'score': 100, 'op': '<='},
            {'threshold': 10, 'score': 80, 'op': '<='},
            {'threshold': 20, 'score': 50, 'op': '<='},
            {'score': 20}
        ],
        'weights': {'latency': 0.30, 'bandwidth': 0.30, 'packetLoss': 0.25, 'jitter': 0.15}
    }
    return rubric


class Feedback(BaseModel):
    suggestion: str
    helpful: bool


@app.post("/feedback")
def feedback(feedback: Feedback):
    print(f"Feedback received: {feedback.suggestion} - Helpful: {feedback.helpful}")
    return {"status": "received"}


class ChatRequest(BaseModel):
    question: str
    context: str = ""
    # Optional per-request overrides (validated and clamped server-side)
    num_predict: int = None
    timeout: int = None


@app.post("/chat")
def chat_endpoint(req: ChatRequest):
    import json as pyjson
    try:
        # Quick local greeting handling: keep greetings short and avoid backend generation
        if isinstance(req.question, str) and req.question.strip().lower() in ('hello', 'hi', 'hey', 'greetings'):
            return {"answer": "Hello! How can I help you today?"}

        metrics = {}
        metrics_history = None
        measured_at = None
        if req.context:
            try:
                # Accept either a JSON string or pre-parsed dict
                metrics_obj = pyjson.loads(req.context) if isinstance(req.context, str) else req.context
                if isinstance(metrics_obj, dict):
                    # Extract common fields but tolerate missing keys
                    metrics = metrics_obj
                    # optional history and timestamp fields
                    metrics_history = metrics_obj.get('history') or metrics_obj.get('metrics_history')
                    measured_at = metrics_obj.get('updatedAt') or metrics_obj.get('updated_at') or metrics_obj.get('measured_at')
                else:
                    metrics = {}
            except Exception as e:
                print(f"Failed to parse context as JSON: {e}. Raw context: {req.context}")
                metrics = {}

        # Human-readable timestamp for measured_at if available
        measured_at_str = None
        try:
            if measured_at:
                measured_at_val = float(measured_at)
                measured_at_str = time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(measured_at_val))
        except Exception:
            measured_at_str = str(measured_at)

        metrics_str_lines = [
            f"Latency: {metrics.get('latency', 'N/A')} ms",
            f"Bandwidth: {metrics.get('bandwidth', metrics.get('download', 'N/A'))} Mbps",
            f"Upload: {metrics.get('upload', 'N/A')} Mbps",
            f"Packet Loss: {metrics.get('packetLoss', 'N/A')}%",
            f"Jitter: {metrics.get('jitter', 'N/A')} ms",
        ]
        if measured_at_str:
            metrics_str_lines.append(f"Measured At: {measured_at_str}")
        if metrics_history and isinstance(metrics_history, list):
            # include a compact history summary (last 5 samples)
            try:
                hist_lines = []
                for h in metrics_history[-5:]:
                    ts = h.get('t') or h.get('timestamp') or h.get('time')
                    val = h.get('bandwidth') or h.get('download') or h.get('value')
                    if ts and val is not None:
                        try:
                            ts_str = time.strftime('%H:%M:%S', time.localtime(float(ts)))
                        except Exception:
                            ts_str = str(ts)
                        hist_lines.append(f"{ts_str}: {val} Mbps")
                if hist_lines:
                    metrics_str_lines.append("Recent Bandwidth History:")
                    metrics_str_lines.extend(hist_lines)
            except Exception:
                pass

        metrics_str = "\n".join(metrics_str_lines)

        # Build a clearer system prompt with explicit answer sections
        from system_prompts import GREETING_PROMPT, NETWORK_ANALYSIS_PROMPT
        
        # Check if this is a greeting
        greeting_words = ['hello', 'hi', 'hey', 'greetings']
        is_greeting = any(word in req.question.lower() for word in greeting_words)
        
        system_prompt = GREETING_PROMPT if is_greeting else NETWORK_ANALYSIS_PROMPT
        
        # Only include metrics if this isn't a simple greeting
        if not is_greeting:
            system_prompt += f"\n\nCurrent network metrics:\n{metrics_str}\n"
        prompt = f"{system_prompt}\nUser: {req.question}\nAI:"
        print(f"Sending prompt to Ollama:\n{prompt}")
        # Do not short-circuit bandwidth questions; include metrics in the system prompt and let the model answer using them
        qlow = (req.question or '').lower()
        # Default generation parameters (env can override)
        try:
            default_num_predict = int(os.getenv('CHAT_NUM_PREDICT', '2000'))
        except Exception:
            default_num_predict = 2000
        try:
            default_timeout = int(os.getenv('CHAT_TIMEOUT', '120'))
        except Exception:
            default_timeout = 120

        # Apply per-request overrides if provided, with safe clamps
        num_predict = default_num_predict
        if getattr(req, 'num_predict', None):
            try:
                np = int(req.num_predict)
                # clamp to reasonable range
                num_predict = max(50, min(np, 8000))
            except Exception:
                pass

        chat_timeout = default_timeout
        if getattr(req, 'timeout', None):
            try:
                ct = int(req.timeout)
                chat_timeout = max(10, min(ct, 600))
            except Exception:
                pass

        print(f"Using num_predict={num_predict}, timeout={chat_timeout}")

        payload = {
            "model": os.getenv('OLLAMA_MODEL', 'phi3'),
            "prompt": prompt,
            "stream": False,
            "options": {"num_predict": num_predict}
        }

        try:
            response = requests.post(
                "http://localhost:11434/api/generate",
                json=payload,
                timeout=chat_timeout
            )
        except Exception as e:
            print(f"Error connecting to Ollama: {e}. Payload: {payload}")
            return {"answer": f"AI backend error: {e}"}
        print(f"Ollama response status: {response.status_code}")
        print(f"Ollama response text: {response.text}")
        # Decide whether the user explicitly requested details
        detail_triggers = ['detail', 'details', 'in detail', 'explain more', 'full', 'verbose', 'tell me more']
        wants_details = any(t in qlow for t in detail_triggers)

        if response.status_code == 200:
            try:
                data = response.json()
                raw = data.get("response", data.get('answer', ''))
                # Remove trailing clarifying questions so the assistant only answers the user's question
                raw = remove_trailing_questions(raw)
                # Remove common clarifying/request sentences (e.g., 'please provide ...')
                raw = remove_clarifying_sentences(raw)
                # Respect callers who asked for longer outputs by allowing num_predict to be large,
                # or when the user explicitly asked for details.
                if (num_predict and int(num_predict) > 2000) or wants_details:
                    # Store full response and return id so frontend can fetch full text if needed
                    resp_id = str(uuid.uuid4())
                    with full_responses_lock:
                        full_responses[resp_id] = prettify_text(raw)
                    save_full_responses()
                    return {"answer": extract_short_answer(raw, max_sentences=1), "full_id": resp_id}
                # Default: return a single concise sentence
                short = extract_short_answer(raw, max_sentences=1)
                # Also store full raw text so frontend can request it when user wants more
                resp_id = str(uuid.uuid4())
                with full_responses_lock:
                    full_responses[resp_id] = prettify_text(raw)
                save_full_responses()
                return {"answer": short, "full_id": resp_id}
            except Exception as e:
                print(f"Error parsing Ollama response JSON: {e}")
                return {"answer": f"AI backend error: Could not parse Ollama response."}
        else:
            return {"answer": f"AI backend error: {response.status_code} {response.text}"}
    except Exception as e:
        print(f"General error in /chat endpoint: {e}")
        return {"answer": f"AI backend error: {e}"}


@app.post("/chat/stream")
def chat_stream_endpoint(req: ChatRequest):
    """Stream partial responses from the AI. The endpoint will proxy Ollama's streaming API
    and yield Server-Sent Events (text/event-stream) with data: <chunk>. The client should
    concatenate the chunks to show the full answer as it arrives.
    """
    import json as pyjson

    try:
        # Quick local greeting handling for streaming endpoint as well
        if isinstance(req.question, str) and req.question.strip().lower() in ('hello', 'hi', 'hey', 'greetings'):
            # Return a single SSE event and close
            return StreamingResponse(iter([f"data: Hello! How can I help you today?\n\n"]), media_type="text/event-stream")

        # Reuse same parsing logic from /chat
        metrics = {}
        metrics_history = None
        measured_at = None
        if req.context:
            try:
                metrics_obj = pyjson.loads(req.context) if isinstance(req.context, str) else req.context
                if isinstance(metrics_obj, dict):
                    metrics = metrics_obj
                    metrics_history = metrics_obj.get('history') or metrics_obj.get('metrics_history')
                    measured_at = metrics_obj.get('updatedAt') or metrics_obj.get('updated_at') or metrics_obj.get('measured_at')
                else:
                    metrics = {}
            except Exception as e:
                print(f"Failed to parse context as JSON (stream): {e}. Raw context: {req.context}")
                metrics = {}

        measured_at_str = None
        try:
            if measured_at:
                measured_at_val = float(measured_at)
                measured_at_str = time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(measured_at_val))
        except Exception:
            measured_at_str = str(measured_at)

        metrics_str_lines = [
            f"Latency: {metrics.get('latency', 'N/A')} ms",
            f"Bandwidth: {metrics.get('bandwidth', metrics.get('download', 'N/A'))} Mbps",
            f"Upload: {metrics.get('upload', 'N/A')} Mbps",
            f"Packet Loss: {metrics.get('packetLoss', 'N/A')}%",
            f"Jitter: {metrics.get('jitter', 'N/A')} ms",
        ]
        if measured_at_str:
            metrics_str_lines.append(f"Measured At: {measured_at_str}")
        metrics_str = "\n".join(metrics_str_lines)

        system_prompt = (
            "You are a helpful and precise network analysis expert. Provide structured answers.\n"
            "Use the supplied metrics and be thorough.\n"
            f"{metrics_str}\n"
            "Stream only plaintext chunks; do not include JSON or code blocks in the stream.\n"
        )

        prompt = f"{system_prompt}\nUser: {req.question}\nAI:"

        # Determine generation params
        try:
            default_num_predict = int(os.getenv('CHAT_NUM_PREDICT', '2000'))
        except Exception:
            default_num_predict = 2000
        try:
            default_timeout = int(os.getenv('CHAT_TIMEOUT', '120'))
        except Exception:
            default_timeout = 120

        num_predict = default_num_predict
        if getattr(req, 'num_predict', None):
            try:
                np = int(req.num_predict)
                num_predict = max(50, min(np, 8000))
            except Exception:
                pass

        chat_timeout = default_timeout
        if getattr(req, 'timeout', None):
            try:
                ct = int(req.timeout)
                chat_timeout = max(10, min(ct, 600))
            except Exception:
                pass

        payload = {
            "model": os.getenv('OLLAMA_MODEL', 'phi3'),
            "prompt": prompt,
            "stream": True,
            "options": {"num_predict": num_predict}
        }
        # Do not short-circuit bandwidth questions on the streaming endpoint; include metrics in the system prompt and let the model answer
        qlow = (req.question or '').lower()

        # Determine if user wants detailed output
        detail_triggers = ['detail', 'details', 'in detail', 'explain more', 'full', 'verbose', 'tell me more']
        wants_details = any(t in qlow for t in detail_triggers)

        # Proxy the streaming response from Ollama
        try:
            upstream = requests.post("http://localhost:11434/api/generate", json=payload, stream=True, timeout=chat_timeout)
        except Exception as e:
            print(f"Error connecting to Ollama stream: {e}")
            return StreamingResponse(iter([f"data: AI backend error: {e}\n\n"]), media_type="text/event-stream")

        def event_stream():
            try:
                # Ollama streaming format may be newline-delimited JSON; we will yield 'data: <text>\n\n' SSE events
                # We'll accumulate the raw text while streaming so we can store the full reply at the end
                full_text_builder = []
                for line in upstream.iter_lines(decode_unicode=True):
                    if line is None:
                        continue
                    line = line.strip()
                    if not line:
                        continue
                    # Attempt to parse JSON per-line; if fails, forward as-is
                    try:
                        obj = pyjson.loads(line)
                        # Expecting obj to contain 'response' or 'token' depending on model
                        if isinstance(obj, dict):
                            text = obj.get('response') or obj.get('token') or obj.get('text')
                            if text:
                                # Light-clean the chunk but do NOT truncate into a single sentence here.
                                clean_chunk = remove_trailing_questions(text)
                                clean_chunk = remove_clarifying_sentences(clean_chunk)
                                # accumulate cleaned chunk
                                full_text_builder.append(clean_chunk)
                                # forward the cleaned chunk as-is to allow client-side incremental stitching
                                yield f"data: {clean_chunk}\n\n"
                                continue
                    except Exception:
                        pass
                    # Fallback: yield raw line and accumulate
                    full_text_builder.append(line)
                    yield f"data: {line}\n\n"
            finally:
                try:
                    # On stream end, store the full assembled reply and emit a final event with its id
                    upstream.close()
                    full_text = ' '.join(full_text_builder).strip()
                    # Remove trailing clarifying questions from the assembled full text as a final pass
                    full_text = remove_trailing_questions(full_text)
                    # Remove clarifying/request sentences from the assembled full text as a final pass
                    full_text = remove_clarifying_sentences(full_text)
                    # Prettify before storing
                    full_text = prettify_text(full_text)
                    if full_text:
                        resp_id = str(uuid.uuid4())
                        with full_responses_lock:
                            full_responses[resp_id] = full_text
                        save_full_responses()
                        # final SSE event containing the id (client can fetch /chat/full/{id})
                        yield f"data: __FULL_ID__:{resp_id}\n\n"
                except Exception:
                    pass

        return StreamingResponse(event_stream(), media_type="text/event-stream")
    except Exception as e:
        print(f"General error in /chat/stream: {e}")
        return StreamingResponse(iter([f"data: AI backend error: {e}\n\n"]), media_type="text/event-stream")


@app.get("/systemmetrics")
def get_system_metrics():
    """Return basic system resource usage. Requires `psutil` for accurate values.
    If psutil isn't installed, returns a helpful error message and placeholder values.
    """
    result = {
        "cpu": None,
        "memory": None,
        "disk": None,
        "network_mbps": None,
        "network_percent": None,
        "uptime_seconds": None,
        "load_avg": None,
        "error": None
    }
    if not psutil:
        result["error"] = "psutil not installed on server"
        return result
    try:
        # CPU, memory, disk
        cpu = psutil.cpu_percent(interval=0.5)
        mem = psutil.virtual_memory().percent
        disk = psutil.disk_usage('/').percent

        # Network: sample bytes over 1 second to estimate Mbps
        net1 = psutil.net_io_counters()
        t1 = time.time()
        time.sleep(1)
        net2 = psutil.net_io_counters()
        t2 = time.time()
        sent_per_s = (net2.bytes_sent - net1.bytes_sent) / max(0.0001, (t2 - t1))
        recv_per_s = (net2.bytes_recv - net1.bytes_recv) / max(0.0001, (t2 - t1))
        total_bps = (sent_per_s + recv_per_s) * 8
        mbps = round(total_bps / 1e6, 2)

        # Try to detect interface link speed via psutil.net_if_stats()
        link_speed = None
        try:
            stats = psutil.net_if_stats()
            # choose highest non-zero speed from interfaces that are up
            speeds = [getattr(s, 'speed', 0) for s in stats.values() if getattr(s, 'isup', False) and getattr(s, 'speed', 0)]
            if speeds:
                link_speed = max(speeds)
        except Exception:
            link_speed = None
        if not link_speed or link_speed <= 0:
            # fallback if detection not available
            link_speed = 100.0
        network_percent = min(100.0, round((mbps / float(link_speed)) * 100.0, 2))

        # Uptime
        uptime = time.time() - psutil.boot_time()

        # Load avg when available
        try:
            if hasattr(os, 'getloadavg'):
                load = os.getloadavg()
            else:
                load = None
        except Exception:
            load = None

        result.update({
            "cpu": round(cpu, 1),
            "memory": round(mem, 1),
            "disk": round(disk, 1),
            "network_mbps": mbps,
            "network_percent": network_percent,
            "uptime_seconds": int(uptime),
            "load_avg": load
        })
    except Exception as e:
        result["error"] = str(e)
    return result


@app.get("/chat/full/{resp_id}")
def get_full_chat_response(resp_id: str):
    """Return the full stored model reply for the given id, or 404-like message if missing."""
    with full_responses_lock:
        text = full_responses.get(resp_id)
    if text is None:
        return {"error": "not_found"}
    return {"id": resp_id, "text": text}


# --- Alerts pub/sub and SSE support ---
alerts_store: Dict[str, Dict[str, Any]] = {}
alerts_lock = Lock()
subscribers: List[Queue] = []


def publish_alert_to_subscribers(payload: Dict[str, Any]):
    # push payload to all subscriber queues (non-blocking)
    with alerts_lock:
        for q in list(subscribers):
            try:
                q.put_nowait(payload)
            except Exception:
                # if queue is closed/broken, ignore
                pass


def add_alert_to_store(alert: Dict[str, Any]):
    with alerts_lock:
        aid = str(alert.get('id') or str(uuid.uuid4()))
        alert_entry = {
            'id': aid,
            'type': alert.get('type', 'info'),
            'title': alert.get('title', 'Alert'),
            'message': alert.get('message', ''),
            'timestamp': alert.get('timestamp') or time.time(),
            'acknowledged': False
        }
        alerts_store[aid] = alert_entry
    # publish to subscribers
    publish_alert_to_subscribers({'event': 'new', 'alert': alert_entry})
    return alert_entry


def ack_alert_in_store(aid: str):
    with alerts_lock:
        if aid in alerts_store:
            alerts_store[aid]['acknowledged'] = True
            publish_alert_to_subscribers({'event': 'ack', 'alert': alerts_store[aid]})
            return True
    return False


def dismiss_alert_in_store(aid: str):
    with alerts_lock:
        if aid in alerts_store:
            alert = alerts_store.pop(aid)
            publish_alert_to_subscribers({'event': 'dismiss', 'alert': alert})
            return True
    return False


@app.post('/alerts/push')
def push_alert(payload: Dict[str, Any]):
    """Push a new alert into the in-memory store and notify subscribers. Accepts JSON with type/title/message/id/timestamp."""
    try:
        entry = add_alert_to_store(payload or {})
        return {'status': 'ok', 'alert': entry}
    except Exception as e:
        return {'status': 'error', 'error': str(e)}


@app.post('/alerts/ack')
def ack_alert(req: Dict[str, Any]):
    aid = req.get('id')
    if not aid:
        return {'status': 'error', 'error': 'missing id'}
    ok = ack_alert_in_store(str(aid))
    return {'status': 'ok' if ok else 'not_found'}


@app.post('/alerts/dismiss')
def dismiss_alert(req: Dict[str, Any]):
    aid = req.get('id')
    if not aid:
        return {'status': 'error', 'error': 'missing id'}
    ok = dismiss_alert_in_store(str(aid))
    return {'status': 'ok' if ok else 'not_found'}


@app.get('/alerts')
def list_alerts():
    with alerts_lock:
        return {'alerts': list(alerts_store.values())}


@app.get('/alerts/stream')
def alerts_stream(request: Request):
    """Server-Sent Events endpoint that streams alert events as JSON.
    Clients should connect with EventSource and will receive messages like:
    data: {"event":"new","alert":{...}}\n\n
    The implementation uses a per-connection Queue.
    """
    q: Queue = Queue()
    with alerts_lock:
        subscribers.append(q)

    def event_generator():
        try:
            # send existing alerts snapshot once on connect
            with alerts_lock:
                for a in list(alerts_store.values()):
                    yield f"data: {json.dumps({'event':'snapshot','alert': a, 'timestamp': time.time()})}\n\n"
            # then stream new events
            while True:
                if await_disconnect(request):
                    break
                try:
                    item = q.get(timeout=15)
                    yield f"data: {json.dumps(item)}\n\n"
                except Empty:
                    # heartbeat to keep connection alive
                    yield 'data: {"event":"heartbeat"}\n\n'
                    continue
        finally:
            # cleanup subscriber
            with alerts_lock:
                try:
                    subscribers.remove(q)
                except ValueError:
                    pass

    return StreamingResponse(event_generator(), media_type='text/event-stream')


def await_disconnect(request: Request):
    # In synchronous generator contexts we must not await the coroutine returned by
    # Request.is_disconnected(); calling it directly yields a coroutine and can
    # produce runtime warnings. For now return False (we rely on upstream timeouts
    # and the StreamingResponse to handle disconnects). If needed this can be
    # reworked to use an async generator and await request.is_disconnected().
    try:
        return False
    except Exception:
        return False