# Connect Translate

**Connect Translate** is a Polish–Thai language assistant for mobile browsers. The current MVP combines a travel phrasebook with on-device speech recognition (STT), translation using a local LLM and text-to-speech (TTS).

[Open the app](https://connect-translate.0xchristom.workers.dev/) · [Choose a translation model](#on-device-translation) · [Run locally](#development)

## Use cases

- **Everyday requests.** Browse 165 entries across 10 situations. Polish pronunciation guides and 452 Thai recordings work without loading a model.
- **In-person exchanges.** Show a question in full-screen Thai and let the other person select a reply or enter a price.
- **Free-form conversation.** Dictate or type in either language, review the transcript, translate it and play the result aloud.

<p align="center">
  <img src="docs/screenshots/phrasebook.png" width="320" alt="Selected Thai shopping phrase asking the price, with prominent Polish pronunciation and playback controls">
  &nbsp;&nbsp;
  <img src="docs/screenshots/translator.png" width="320" alt="Translation panel offering NLLB and TranslateGemma as local model downloads">
</p>

## Architecture

| Layer | Implementation |
| --- | --- |
| Web app | TypeScript, React and TanStack Start. Nitro deploys the app to Cloudflare Workers. |
| Speech input | Whisper Thai Small for Thai and Whisper Base for Polish. A dedicated Web Worker runs Q8 inference through Transformers.js and ONNX Runtime Web. |
| Translation | TranslateGemma 4B, a local translation LLM, runs on WebGPU. NLLB-200 provides a CPU option through WebAssembly. |
| Speech output | Recorded Thai phrases and device-installed TTS voices for generated translations. |
| Offline storage | A service worker caches the app and recordings. Model weights use the browser’s Origin Private File System (OPFS). |

The app loads one speech or translation model at a time. A speech worker stays available for up to 30 seconds between utterances. Switching languages, starting local translation or hiding the app releases it to limit peak memory use.

## On-device translation

Tap **Tłumacz** in the bottom navigation. Under **Model bez internetu**, pick an engine and download it over Wi-Fi. Start with **NLLB** for a CPU-only phone. Choose **TranslateGemma** to try a larger translation LLM on a WebGPU-capable device.

| Model | Parameters | ONNX precision | Execution | Approx. download |
| --- | ---: | --- | --- | ---: |
| [Meta NLLB-200 Distilled](https://huggingface.co/Xenova/nllb-200-distilled-600M) | 600M | Q8 | CPU via WebAssembly | 900 MB |
| [Google TranslateGemma](https://huggingface.co/onnx-community/translategemma-text-4b-it-ONNX) | 4B | Q4 | GPU via WebGPU, experimental | 3.1 GB |

NLLB is a dedicated sequence-to-sequence translation model. It translates directly between Polish and Thai, splitting longer input into sentences. TranslateGemma uses a text-generation pipeline with explicit language codes and a bounded output budget of 24–128 tokens per request. The app checks for WebGPU before offering the Gemma download. A compatible browser alone cannot guarantee enough GPU memory.

**Download size is not a RAM requirement.** Allow additional storage for runtime files, tokenizers and browser caches. Peak memory depends on the device, browser and input. There is no validated minimum RAM or phone chipset for this project.

## Speech recognition

[Thai Small](https://huggingface.co/phagehunter/whisper-th-small-onnx) handles Thai speech (~290 MB). [Whisper Base](https://huggingface.co/onnx-community/whisper-base) handles Polish (~80 MB). Both run locally in Q8. Recordings stop after eight seconds and the transcript is editable before translation.

The worker uses two WASM threads when the browser exposes at least eight logical processors, cross-origin isolation and shared memory. Otherwise it uses one.

### Thai benchmark

Thai Small matched **9 of 10 recordings**. Median inference time fell from 9.26 s in the earlier single-thread run to **4.82 s** in the current build, with the same single character error.

| Model | WASM threads | Exact matches | Character error rate | Median inference |
| --- | ---: | ---: | ---: | ---: |
| **Thai Small · current** | 2 | **9/10** | **0.83%** | **4.82 s** |
| Thai Small · baseline | 1 | 9/10 | 0.83% | 9.26 s |
| Whisper Base · baseline | 1 | 5/10 | 13.33% | 3.45 s |
| Whisper Tiny · retired | 1 | 2/10 | 40.83% | 1.62 s |

**Environment.** Windows 10, Intel Core i7-8700K, 32 GiB RAM. The current run used headless Chrome 159.0.8154.113, Transformers.js 4.3.1 and ONNX Runtime Web 1.31.0-dev.20260914-8d85527a0. Inference ran on the CPU. The RTX 4070 Ti was idle for speech recognition.

**Method.** Each run used the same ten bundled Thai clips at 16 kHz. Scoring uses Unicode NFC and excludes whitespace and `.,!?`. CER counts edits across 120 reference characters. The table excludes download and initialization (7.28 s combined for the current model). A second pass on the loaded worker took 4.87 s per clip at the median.

**Scope.** These desktop results cover clean recordings. They do not measure microphone capture, noisy conversations or Snapdragon latency. Earlier runs used the same PC but did not record the Chrome version or cache state.

**Polish check.** Whisper Base transcribed “Dzień dobry, poproszę wodę.” exactly in 1.96 s. This single [synthetic sample](docs/polish-smoke.wav) from Microsoft Paulina verifies the Polish pipeline only.

[Current results and model revisions](docs/speech-production-results.json) · [Thai Small baseline](docs/whisper-thai-small-historical-results.json) · [Base and Tiny baselines](docs/whisper-thai-results.json)

To reproduce the test with Chrome and Python Playwright, start `npm run dev -- --port 8134` and run `python scripts/speech-smoke.py --download` in a second terminal. The [benchmark](scripts/speech-smoke.py) downloads both models in a temporary browser profile and prints JSON.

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
