# Connect Translate

**A Polish–Thai phrasebook and translator for conversations on the go.** Open [Powiedz to](https://connect-translate.0xchristom.workers.dev/) on your phone to hear a Thai phrase, show it to someone in large type, or translate a reply. The interface is in Polish.

[Open the app](https://connect-translate.0xchristom.workers.dev/) · [Choose a translation model](#on-device-translation) · [Run locally](#development)

## What you can do

- **Find a phrase.** Search 165 entries across 10 categories, from ordering food and taking a taxi to asking for help. Star frequent phrases for quick access.
- **Practice pronunciation.** Tap individual words for meanings and tone hints. Switch speaker forms to change Thai polite endings. Playback uses a library of 452 audio clips, with browser speech synthesis as a fallback.
- **Hand over the phone.** Show Thai text full screen. Selected questions let the other person tap a reply or enter a price.
- **Translate in both directions.** Type Polish or Thai. The script suggests the direction; you can swap it manually. Translation starts only when you press the translate button. Choose online translation or download a local model.
- **Listen to a reply.** Whisper transcribes microphone audio on the device. The app can highlight numbers and suggest relevant phrases from the transcript.

<p align="center">
  <img src="docs/screenshots/phrasebook.png" width="320" alt="Selected Thai shopping phrase asking the price, with prominent Polish pronunciation and playback controls">
  &nbsp;&nbsp;
  <img src="docs/screenshots/translator.png" width="320" alt="Translation panel offering NLLB and TranslateGemma as local model downloads">
</p>

## On-device translation

Tap **Tłumacz** in the bottom navigation. Under **Model bez internetu**, pick an engine and download it over Wi-Fi. Start with **NLLB** for a CPU-only phone. Choose **TranslateGemma** to try a larger translation LLM on a WebGPU-capable device.

| Model | Parameters | ONNX precision | Execution | Approx. download |
| --- | ---: | --- | --- | ---: |
| [Meta NLLB-200 Distilled](https://huggingface.co/Xenova/nllb-200-distilled-600M) | 600M | Q8 | CPU via WebAssembly | 900 MB |
| [Google TranslateGemma](https://huggingface.co/onnx-community/translategemma-text-4b-it-ONNX) | 4B | Q4 | GPU via WebGPU, experimental | 3.1 GB |

NLLB is a dedicated sequence-to-sequence translation model. It translates directly between Polish and Thai, splitting longer input into sentences. TranslateGemma uses a text-generation pipeline with explicit language codes and a bounded output budget of 24–128 tokens per request. The app checks for WebGPU before offering the Gemma download. A compatible browser alone cannot guarantee enough GPU memory.

**Download size is not a RAM requirement.** Allow additional storage for runtime files, tokenizers and browser caches. Peak memory depends on the device, browser and input. There is no validated minimum RAM or phone chipset for this project.

### Speech recognition

Speech recognition uses Whisper Base by default, with Tiny available as a smaller option. Base weights are about 80 MB and Tiny about 44 MB. Both run locally through single-thread WASM. Recognition quality, especially Thai, varies; verify important text before using it. Recording stops after a short clip, and speech workers are released between jobs. Local browser voices provide TTS where available; missing local voices are reported rather than silently using a network voice.

#### Why Whisper Base is the default

We ran both models on the same ten Thai travel phrases in desktop Chrome. **Base cut the character error rate by 67% relative to Tiny** and matched five transcripts exactly. Tiny took about half as long per clip and remains available for users who prefer a smaller download.

| Model | Download | Exact matches | Character error rate ↓ | Median transcription time |
| --- | ---: | ---: | ---: | ---: |
| **Whisper Base** | ~80 MB | **5/10 (50%)** | **13.33%** (16/120) | 3.45 s |
| Whisper Tiny | ~44 MB | 2/10 (20%) | 40.83% (49/120) | 1.62 s |

We decoded the bundled recordings at 16 kHz and passed them directly to one single-threaded WASM worker per model with the language set to Thai. Timings exclude model loading. We normalized the transcripts to Unicode NFC and removed whitespace and the punctuation marks `.,!?`. Character error rate (CER) counts insertions, deletions and substitutions across all clips, divided by the 120 reference characters.

Even Base misheard the price question `เท่าไหร่ครับ`. For common questions, use the recorded phrase when available. For live speech, review the editable transcript before translating. This small sample covers clean Thai recordings only. It cannot predict Polish recognition, noisy microphone input or Snapdragon performance.

[Inspect the reference phrases, transcripts and timings](docs/whisper-thai-results.json) · [Review the test procedure](scripts/speech-smoke.py)

To repeat the comparison, start the [development server](#development) on port 8080. With Google Chrome and the Python Playwright package installed, run `python scripts/speech-smoke.py --download` from the repository root in a second terminal. The test downloads both models into a temporary browser profile and prints the results as JSON.

### Privacy and limits

**Local translation is the default on every app launch.** Without a downloaded model it fails closed: text is not sent to Google. Typing does not trigger translation. Choose Online explicitly to send submitted text to Google. Auto uses the downloaded local model; if none is available, a confirmation appears before that submitted text can go to Google. Audio recognition runs locally. Model files must still be downloaded over the network.

Model downloads come from pinned Hugging Face revisions and use OPFS caching when supported. Gemma uses a self-hosted compressed ONNX WebGPU runtime, decompressed in its worker. The app checks available storage and GPU adapter buffer limits before a new download, but these checks cannot prove that a model will fit or run reliably. Gemma is suggested only when an adapter with sufficient buffer limits and storage quota is available, no engine was chosen before, and NLLB has not been downloaded. Otherwise NLLB is selected. Gemma remains experimental. Cancel terminates the worker and releases its model. Loading and inference have timeouts, and output length is bounded to reduce resource use. Large models can still cause browser instability; no chipset, RAM minimum, or device performance has been validated.

The offline package in **Ustawienia** is opt-in and separate from translation and speech model downloads. It stores app resources; it does not download the selected models. Cold-start offline operation is not guaranteed: runtime and app resources may need network access. Test the selected model before travel. Clearing browser site data removes models, favorites and settings. A failed model cache write is reported as session-only availability and is never saved as a completed download. If model files are evicted, translating does not silently download them again; use the explicit download button. No Snapdragon benchmark or real-device freeze regression is claimed by this project.

## Development

Use Node.js 22.18+ and npm. Microphone access requires HTTPS or localhost. When testing from a phone, use an HTTPS origin.

~~~sh
npm ci
npm run dev
~~~

Open [localhost:8080](http://localhost:8080). The default configuration in [config/app-env.json](config/app-env.json) keeps sign-in disabled. Environment variables take precedence. No model download is needed to browse the phrasebook.

~~~sh
npm test
npm run typecheck
npm run build
~~~

The production build targets Cloudflare Workers through Nitro. It also runs the database migration script if `DATABASE_URL` is set. Leave that variable unset for a standalone build. Check the Worker name in [wrangler.toml](wrangler.toml) before deploying to your own account.

| Path | Responsibility |
| --- | --- |
| [src/components](src/components) | Phrase cards, full-screen answers, translation and listening controls |
| [src/data](src/data) | Phrase catalog, word readings, conversation cues and audio map |
| [src/lib/translate](src/lib/translate) | Google and on-device translation, model selection and OPFS storage |
| [src/lib/speech](src/lib/speech) | Microphone input, Whisper transcription, Thai readings and intent matching |
| [public/audio](public/audio) | Thai pronunciation clips |
| [scripts](scripts) | Build helpers, audio generation and automated checks |

React and TanStack Start render the interface. Transformers.js and ONNX Runtime Web run model inference in dedicated Web Workers.

### Social preview

The share card is [public/og.jpg](public/og.jpg). Keep the 1200 × 630 image under 600 KB and update [site.json](src/lib/og/site.json) when the title or card changes.
