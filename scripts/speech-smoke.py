"""Ten bundled travel phrases, one real Whisper worker per model; opt-in download."""

import sys
import argparse
import base64
import json
import re
import tempfile
import statistics
import unicodedata
from pathlib import Path
from playwright.sync_api import sync_playwright

DECODE_AUDIO = """
async encoded => {const ctx=new AudioContext({sampleRate:16000});
try { const data=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
const audio=await ctx.decodeAudioData(data.buffer);
return Array.from(audio.getChannelData(0).slice(0,128000));
}finally {
await ctx.close();
}}
"""

TRANSCRIBE_SAMPLES = """
async ({model,samples,language="thai"}) => {const worker=new Worker('/src/lib/speech/asr.worker.ts',{type:'module'});
let pending;
const receive=()=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('watchdog')),600000);
pending=data=>{clearTimeout(timer);
data.type==='error'?reject(new Error(data.message)):resolve(data);
};
});
worker.onmessage=({data})=>{if(['ready','result','error'].includes(data.type))pending(data);
};
try {
let ready=receive();
worker.postMessage({type:'load',model,allowDownload:true});
const loadStarted=performance.now();
const readyData=await ready;
const loadMs=performance.now()-loadStarted;
const results=[];
for(let i=0;
i<samples.length;
i++){let result=receive();
worker.postMessage({type:'transcribe',id:i+1,model,allowDownload:true,audio:new Float32Array(samples[i].pcm),language});
const item=await result; results.push(item); console.log("SAMPLE", i+1, item.text, item.ms);
}return {results,loadMs,ready:readyData};
}finally {
worker.terminate();
}}
"""

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--url", default="http://127.0.0.1:8134")
parser.add_argument("--download", action="store_true", required=True)
args = parser.parse_args()
repo = Path(__file__).resolve().parents[1]
rows = dict(
    re.findall(
        '"([^"\\n]+)": "([^"\\n]+\\.mp3)"',
        (repo / "src/data/audio-map.ts").read_text(encoding="utf-8"),
    )
)
choices = [
    "สวัสดีครับ",
    "ขอบคุณครับ",
    "ขอโทษครับ",
    "เท่าไหร่ครับ",
    "ไม่เผ็ดครับ",
    "จองไว้แล้วครับ",
    "ไปสนามบินครับ",
    "กินที่นี่ครับ",
    "กลับบ้านครับ",
    "ขอกุญแจหน่อยครับ",
]
selected = [(text, rows[text]) for text in choices]


def norm(text):
    return re.sub("[\\s.,!?]", "", unicodedata.normalize("NFC", text))


def distance(a, b):
    previous = list(range(len(b) + 1))
    for i, x in enumerate(a):
        current = [i + 1]
        for j, y in enumerate(b):
            current.append(
                min(current[-1] + 1, previous[j + 1] + 1, previous[j] + (x != y))
            )
        previous = current
    return previous[-1]


with tempfile.TemporaryDirectory(prefix="ct-multi-") as temp, sync_playwright() as pw:
    context = pw.chromium.launch_persistent_context(
        temp, channel="chrome", headless=True, service_workers="block"
    )
    page = context.pages[0]
    page.on(
        "console",
        lambda msg: print("BROWSER", msg.type, msg.text, file=sys.stderr, flush=True),
    )
    page.on(
        "requestfailed",
        lambda req: print(
            "FETCH", req.url.split("?")[0], req.failure, file=sys.stderr, flush=True
        ),
    )
    page.route(
        "**/benchmark.html",
        lambda route: route.fulfill(
            status=200,
            content_type="text/html",
            body="<!doctype html><title>Speech benchmark</title>",
            headers={
                "Cross-Origin-Opener-Policy": "same-origin",
                "Cross-Origin-Embedder-Policy": "require-corp",
            },
        ),
    )
    page.goto(args.url.rstrip("/") + "/benchmark.html", wait_until="networkidle")
    page.wait_for_timeout(3000)
    page.set_default_timeout(240000)
    decoded = []
    for expected, file in selected:
        pcm = page.evaluate(
            DECODE_AUDIO,
            base64.b64encode((repo / "public/audio" / file).read_bytes()).decode(),
        )
        decoded.append({"expected": expected, "pcm": pcm})
    all_results = {
        "environment": {
            "browser": context.browser.version,
            "platform": page.evaluate("navigator.userAgent"),
            "crossOriginIsolated": page.evaluate("crossOriginIsolated"),
            "logicalProcessors": page.evaluate("navigator.hardwareConcurrency"),
        },
        "method": {
            "revisions": dict(
                re.findall(
                    r'id: "([^"]+)",\s+revision: "([^"]+)"',
                    (repo / "src/lib/speech/asr-protocol.ts").read_text(
                        encoding="utf-8"
                    ),
                )
            ),
            "dtype": "q8",
            "language": "thai",
            "latency": "Worker performance.now around pipeline inference only, excluding load, decode and transport",
            "load": "Fresh temporary Chrome profile: cold download plus initialization",
            "warm": "Two consecutive passes in the same loaded worker; first pass includes first inference",
            "normalization": "NFC; remove whitespace and .,!?",
        },
    }
    for model in ["phagehunter/whisper-th-small-onnx"]:
        run = page.evaluate(
            TRANSCRIBE_SAMPLES, {"model": model, "samples": decoded + decoded}
        )
        results = run["results"]
        warm = results[len(decoded) :]
        results = results[: len(decoded)]
        errors = total = exact = 0
        report = []
        for sample, result in zip(decoded, results):
            expected = norm(sample["expected"])
            actual = norm(result["text"])
            err = distance(expected, actual)
            errors += err
            total += len(expected)
            exact += expected == actual
            report.append(
                {
                    "expected": sample["expected"],
                    "actual": result["text"],
                    "errors": err,
                    "characters": len(expected),
                    "ms": result["ms"],
                }
            )
        all_results[model] = {
            "exact": exact,
            "samples": len(results),
            "CER": errors / total,
            "results": report,
            "median_ms": statistics.median(r["ms"] for r in results),
            "warm_median_ms": statistics.median(r["ms"] for r in warm),
            "warm_results": warm,
            "cold_load_ms": run["loadMs"],
            "ready": run["ready"],
        }
        print(
            model,
            json.dumps(all_results[model], ensure_ascii=False),
            file=sys.stderr,
            flush=True,
        )
    polish = repo / "docs/polish-smoke.wav"
    if polish.exists():
        pcm = page.evaluate(
            DECODE_AUDIO, base64.b64encode(polish.read_bytes()).decode()
        )
        all_results["polish_smoke"] = page.evaluate(
            TRANSCRIBE_SAMPLES,
            {
                "model": "onnx-community/whisper-base",
                "samples": [{"pcm": pcm}],
                "language": "polish",
            },
        )
        all_results["polish_smoke"]["reference"] = "Dzień dobry, poproszę wodę."
        all_results["polish_smoke"][
            "source"
        ] = "Local Windows Microsoft Paulina Desktop synthetic speech; functional smoke, not accuracy benchmark"
    print(json.dumps(all_results, ensure_ascii=False, indent=2))
    context.close()
