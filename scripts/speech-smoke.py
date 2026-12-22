"""Ten bundled travel phrases, one real Whisper worker per model; opt-in download."""
import sys
import argparse
import base64
import json
import re
import tempfile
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
async ({model,samples}) => {const worker=new Worker('/src/lib/speech/asr.worker.ts',{type:'module'});
let pending;
const receive=()=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('watchdog')),120000);
pending=data=>{clearTimeout(timer);
data.type==='error'?reject(new Error(data.message)):resolve(data);
};
});
worker.onmessage=({data})=>{if(['ready','result','error'].includes(data.type))pending(data);
};
try {
let ready=receive();
worker.postMessage({type:'load',model});
await ready;
const results=[];
for(let i=0;
i<samples.length;
i++){let result=receive();
worker.postMessage({type:'transcribe',id:i+1,model,audio:new Float32Array(samples[i].pcm),language:'thai'});
results.push(await result);
}return results;
}finally {
worker.terminate();
}}
"""

sys.stdout.reconfigure(encoding='utf-8', errors='replace')

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url', default='http://127.0.0.1:8080')
parser.add_argument('--download', action='store_true', required=True)
args = parser.parse_args()
repo = Path(__file__).resolve().parents[1]
rows = dict(re.findall('"([^"\\n]+)": "([^"\\n]+\\.mp3)"', (repo / 'src/data/audio-map.ts').read_text(encoding='utf-8')))
choices = ['สวัสดีครับ', 'ขอบคุณครับ', 'ขอโทษครับ', 'เท่าไหร่ครับ', 'ไม่เผ็ดครับ', 'จองไว้แล้วครับ', 'ไปสนามบินครับ', 'กินที่นี่ครับ', 'กลับบ้านครับ', 'ขอกุญแจหน่อยครับ']
selected = [(text, rows[text]) for text in choices]

def norm(text):
    return re.sub('[\\s.,!?]', '', unicodedata.normalize('NFC', text))

def distance(a, b):
    previous = list(range(len(b) + 1))
    for i, x in enumerate(a):
        current = [i + 1]
        for j, y in enumerate(b):
            current.append(min(current[-1] + 1, previous[j + 1] + 1, previous[j] + (x != y)))
        previous = current
    return previous[-1]
with tempfile.TemporaryDirectory(prefix='ct-multi-') as temp, sync_playwright() as pw:
    context = pw.chromium.launch_persistent_context(temp, channel='chrome', headless=True)
    page = context.pages[0]
    page.goto(args.url, wait_until='domcontentloaded')
    page.set_default_timeout(240000)
    decoded = []
    for expected, file in selected:
        pcm = page.evaluate(DECODE_AUDIO, base64.b64encode((repo / 'public/audio' / file).read_bytes()).decode())
        decoded.append({'expected': expected, 'pcm': pcm})
    all_results = {}
    for model in ['tiny', 'base']:
        results = page.evaluate(TRANSCRIBE_SAMPLES, {'model': 'onnx-community/whisper-' + model, 'samples': decoded})
        errors = total = exact = 0
        report = []
        for sample, result in zip(decoded, results):
            expected = norm(sample['expected'])
            actual = norm(result['text'])
            err = distance(expected, actual)
            errors += err
            total += len(expected)
            exact += expected == actual
            report.append({'expected': sample['expected'], 'actual': result['text'], 'errors': err, 'characters': len(expected), 'ms': result['ms']})
        all_results[model] = {'exact': exact, 'samples': len(results), 'CER': errors / total, 'results': report}
        print(model, json.dumps(all_results[model], ensure_ascii=False), file=sys.stderr, flush=True)
    print(json.dumps(all_results, ensure_ascii=False, indent=2))
    context.close()
