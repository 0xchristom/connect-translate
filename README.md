# Connect Translate

**Connect Translate** is a mobile Polish–Thai phrasebook and translator. The Polish interface, **Powiedz to**, pairs Thai text with pronunciation guides for Polish speakers. Speech recognition and translation can run directly on the device.

[Open the app](https://connect-translate.0xchristom.workers.dev/) · [Choose a translation model](#on-device-translation) · [Run locally](#development)

## Features

- **Find a phrase.** Search 165 entries across 10 categories, from ordering food and taking a taxi to asking for help. Star frequent phrases for quick access.
- **Practice pronunciation.** Tap individual words for meanings and tone hints. Switch speaker forms to change Thai polite endings. Playback uses a library of 452 audio clips, with browser speech synthesis as a fallback.
- **Hand over the phone.** Show Thai text full screen. Selected questions let the other person tap a reply or enter a price.
- **Translate in both directions.** The app detects the writing system and suggests a translation direction. Switch languages manually if needed, then tap **Przetłumacz** to translate.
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

Whisper Base is the default speech recognition model. Whisper Tiny offers a smaller download. Both run locally on a single WebAssembly thread. Each recording lasts up to eight seconds. The app releases the speech worker after transcription and lets the speaker correct the text before translation.

Text-to-speech playback uses voices installed on the device. If a local voice is unavailable, the app displays a message and leaves network speech synthesis disabled.

#### Why Whisper Base is the default

On the same ten Thai recordings in desktop Chrome, **Whisper Base produced 67% fewer character errors than Tiny**. Base matched five reference transcripts exactly, compared with two for Tiny. The lower error rate motivated the choice of Base as the default. Tiny transcribed clips in roughly half the time.

| Model | Download | Exact matches | Character error rate ↓ | Median transcription time |
| --- | ---: | ---: | ---: | ---: |
| **Whisper Base** | ~80 MB | **5/10 (50%)** | **13.33%** (16/120) | 3.45 s |
| Whisper Tiny | ~44 MB | 2/10 (20%) | 40.83% (49/120) | 1.62 s |

**Method.** The benchmark decodes the bundled recordings at 16 kHz and sends the audio directly to a dedicated single-threaded WebAssembly worker for each model. The recognition language is fixed to Thai. Timings exclude model loading.

**Scoring.** The benchmark normalizes reference and recognized text to Unicode NFC and removes whitespace and the punctuation marks `.,!?`. Character error rate (CER) is the total number of insertions, deletions and substitutions divided by the 120 reference characters.

**Limitations.** Both models misrecognized the price question `เท่าไหร่ครับ`. The sample covers ten clean Thai recordings. It does not measure Polish recognition, microphone performance in noisy environments or inference speed on Snapdragon phones.

[Inspect the reference phrases, transcripts and timings](docs/whisper-thai-results.json) · [Review the test procedure](scripts/speech-smoke.py)

To repeat the comparison, start the [development server](#development) on port 8080. With Google Chrome and the Python Playwright package installed, run `python scripts/speech-smoke.py --download` from the repository root in a second terminal. The test downloads both models into a temporary browser profile and prints the results as JSON.

### Privacy and limits

**Every session starts in local mode.** Typing alone never triggers translation. Speech recognition runs on the device in all three modes.

| Mode | How the app handles submitted text |
| --- | --- |
| Local | Uses a model on the device. If the model is missing, the app prompts for a download and keeps the text on the device. |
| Online | Sends the submitted text to Google Translate. |
| Auto | Uses the local model when available. Otherwise, the app asks for confirmation before sending the text to Google. |

### Model selection and storage

The app remembers the selected engine. On first use, it suggests TranslateGemma only if the GPU buffer limit and available storage pass the compatibility checks and NLLB is absent. Otherwise, it selects NLLB. TranslateGemma remains experimental. The checks cannot guarantee stable performance on a specific phone.

Model files come from pinned Hugging Face revisions. The browser stores them in its origin private file system (OPFS) where supported. TranslateGemma uses a self-hosted ONNX WebGPU runtime that the worker decompresses locally. Loading and inference have time limits. Cancelling a task terminates the worker and releases the model.

### Preparing for offline use

1. Open **Ustawienia** and download the travel pack for the interface, phrasebook and recordings.
2. Open **Tłumacz** and download the translation and speech models separately.
3. Enable airplane mode, reopen the app and test playback, transcription and translation before travelling.

If a model cannot be saved, the app marks it as available for the current session only. If the browser removes translation files, a new download requires explicit approval. Clearing site data removes models, favorites and settings.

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

The [live application](https://connect-translate.0xchristom.workers.dev/) runs on Cloudflare Workers. Nitro builds the Worker bundle. The build also runs database migrations when `DATABASE_URL` is set. Leave that variable unset for a standalone build. Check the Worker name in [wrangler.toml](wrangler.toml) before deploying to another account.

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
