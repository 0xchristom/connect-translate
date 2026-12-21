# Connect Translate

**A Polish–Thai phrasebook and translator for conversations on the go.** Open [Powiedz to](https://connect-translate.0xchristom.workers.dev/) on your phone to hear a Thai phrase, show it to someone in large type, or translate a reply. The interface is in Polish.

[Open the app](https://connect-translate.0xchristom.workers.dev/) · [Choose a translation model](#on-device-translation) · [Run locally](#development)

## What you can do

- **Find a phrase.** Search 165 entries across 10 categories, from ordering food and taking a taxi to asking for help. Star frequent phrases for quick access.
- **Practice pronunciation.** Tap individual words for meanings and tone hints. Switch speaker forms to change Thai polite endings. Playback uses a library of 452 audio clips, with browser speech synthesis as a fallback.
- **Hand over the phone.** Show Thai text full screen. Selected questions let the other person tap a reply or enter a price.
- **Translate in both directions.** Type Polish or Thai. The script determines the direction. Choose online translation or download a local model.
- **Listen to a reply.** Whisper transcribes microphone audio on the device. The app can highlight numbers and suggest relevant phrases from the transcript.

<p align="center">
  <img src="docs/screenshots/phrasebook.png" width="320" alt="Thai thank-you phrase with Polish pronunciation, word breakdown and playback controls">
  &nbsp;&nbsp;
  <img src="docs/screenshots/translator.png" width="320" alt="Translation panel offering NLLB and TranslateGemma as local model downloads">
</p>

## On-device translation

Tap **Tłumacz** in the top bar. Under **Model bez internetu**, pick an engine and download it over Wi-Fi. Start with **NLLB** for a CPU-only phone. Choose **TranslateGemma** to try a larger translation LLM on a WebGPU-capable device.

| Model | Parameters | ONNX precision | Execution | Approx. download |
| --- | ---: | --- | --- | ---: |
| [Meta NLLB-200 Distilled](https://huggingface.co/Xenova/nllb-200-distilled-600M) | 600M | Q8 | CPU via WebAssembly | 900 MB |
| [Google TranslateGemma](https://huggingface.co/onnx-community/translategemma-text-4b-it-ONNX) | 4B | Q4 | GPU via WebGPU, experimental | 3.1 GB |

NLLB is a dedicated sequence-to-sequence translation model. It translates directly between Polish and Thai, splitting longer input into sentences. TranslateGemma uses a text-generation pipeline with explicit language codes and a limit of 256 new tokens per request. The app checks for WebGPU before offering the Gemma download. A compatible browser alone cannot guarantee enough GPU memory.

**Download size is not a RAM requirement.** Allow additional storage for runtime files, tokenizers and browser caches. Peak memory depends on the device, browser and input. There is no validated minimum RAM or phone chipset for this project.

### Speech recognition

The microphone panel has a separate model selector. A Whisper model turns audio into text. The translation engine then handles that text. For Polish speech, choose **Uniwersalny** or **Lekki**.

| In-app label | Speech model | Execution | Approx. weights |
| --- | --- | --- | ---: |
| Tajski (WebGPU) | [Thai Distill Whisper Small](https://huggingface.co/supersuphot/distill-whisper-th-small-timestamped/tree/main/onnx) | FP16, WebGPU when exposed, otherwise WASM | 333 MB |
| Tajski (stabilny) | [Whisper Small](https://huggingface.co/onnx-community/whisper-small/tree/main/onnx) | Q8, WASM | 249 MB |
| Uniwersalny | [Whisper Base](https://huggingface.co/onnx-community/whisper-base/tree/main/onnx) | Q8, WASM | 77 MB |
| Lekki | [Whisper Tiny](https://huggingface.co/onnx-community/whisper-tiny/tree/main/onnx) | Q8, WASM | 41 MB |

Estimates use the encoder and merged decoder files for the selected precision, in decimal MB. See the [speech model list](src/lib/speech/asr-protocol.ts) and [translation model list](src/lib/translate/protocol.ts) for repository IDs and revisions. Model terms are available on the linked model cards.

### What leaves the phone?

**Online translation is the default.** Typed text and speech transcripts submitted for translation go to Google Translate. Microphone audio is processed locally by the speech worker. If online translation fails, the app can fall back to the selected downloaded model.

To keep new translations local, finish downloading the selected model and enable **Tłumacz tylko na telefonie**. Check for **Na telefonie (offline)** under the translation. Selecting a model alone does not turn off online translation.

Model files come from Hugging Face and are cached in the browser’s Origin Private File System (OPFS). The WebGPU runtime for TranslateGemma is fetched from jsDelivr. Local inference does not guarantee a cold start without network access. Load the app and test the selected model before travelling. Clearing site data can remove downloads and preferences.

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
