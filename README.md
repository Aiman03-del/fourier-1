# Fourier

A professional, fully client-side audio enhancer built with **Next.js 14 (App Router)** and React 18. No server, no database, no storage — every file you open stays in your browser and is processed locally with the Web Audio API.

## Features

- **Upload** audio by drag-and-drop or file picker: MP3, WAV, M4A, OGG
- **Live Preview** — press play and move any slider: the Web Audio graph (high-pass → compressor → EQ → gain → layer crossover) updates in real time while the audio plays. No waiting for a re-render.
- **Play / Pause / Resume / Seek** on the Original, Live Preview and Enhanced players. Click a waveform to seek.
- **Layers** — Voice and Background are shown as two separate waveform rows in different colours (blue for Voice, amber for Background), each with its own level control. The layers are a frequency split at ~300 Hz: Voice carries the speech band above it, Background carries the low / ambience band below it.
- **Controls**
  - Noise reduction (toggle + amount)
  - Volume / Normalize
  - Clarity
  - Bass / Mid / Treble EQ sliders
  - Presets: Voice, Podcast, Music, Custom
- **AI Noise Removal (DeepFilterNet3)** — a genuine neural speech-enhancement model, not a filter. **On by default** (Voice / Podcast presets, strength 90 = 90 dB attenuation limit; 100 = full AI output). Press Render with AI: the audio is resampled to 48 kHz and cleaned by DeepFilterNet3 in your browser (WebAssembly AudioWorklet), then a soft hiss gate silences the steady residual fan / hiss left in pauses, then the DSP chain runs in post-AI mode (gentler compressor, halved treble / clarity lifts) so the chain does not boost leftover hiss back up. Free, no server, no API key, no upload. The WASM runtime (9.2 MB) and the upstream model (7.7 MB) are vendored in `public/dfn/` and served from Fourier's own origin — first use downloads ~17 MB, then the browser caches it. Live Preview stays on fast DSP — AI is Render-only, and the button says so ("Render with AI"); the status line reports the measured noise cut in the pauses (dB). If the AI barely changes the pauses, or cannot start, a loud warning banner says so instead of claiming success. Voice-focused: best on speech/podcasts, can dull music, does not separate stems. Output is 48 kHz. If the AI cannot start in a browser, Render falls back to DSP-only and says so.
- **Render for download** with `OfflineAudioContext` using the exact same chain you hear in Live Preview (plus DeepFilterNet3 first, when enabled)
- **Download as WAV** (16-bit PCM) **or as real MP3** (128 kbps, encoded in the browser with @breezystack/lamejs — a genuine MP3 stream, not a renamed WAV; verified to encode correctly)
- Clean, professional dark UI, responsive and mobile-friendly
- Shows file name, size, duration, sample rate, channels and processing status

## How to run

```bash
npm install
npm run dev
```

Open http://localhost:3000 in your browser.

## Production build

```bash
npm run build
npm start
```

## How it works

1. The uploaded file is decoded with `AudioContext.decodeAudioData`.
2. **Live Preview** plays the buffer through a persistent filter chain. Slider changes call `updateChainNodes`, which retunes the live nodes in place — so you hear the change immediately.
3. **Render for download** runs the same chain offline with `OfflineAudioContext`, producing a new `AudioBuffer`. When AI Noise Removal is on (the default), the file is first resampled to 48 kHz and denoised by DeepFilterNet3 (one OfflineAudioContext per channel through the AI AudioWorklet, with a 0.25 s tail so the model flushes), then a soft noise gate silences residual fan / hiss in the pauses, then the cleaned buffer is rendered through the DSP chain in post-AI mode (gentler compressor, halved treble / clarity) — so the download contains the AI-cleaned audio. The render is verified: gap noise is measured before AI and after the gate, and the status line reports the cut in dB; if the AI barely changed the pauses, a warning banner says so loudly instead of claiming success.
4. The rendered buffer is encoded in the browser to 16-bit PCM WAV, or to MP3 with the lamejs encoder vendored in `lib/lamejs.mjs` (stock lamejs 1.2.1 was tested and fails at runtime with "MPEGMode is not defined", so the maintained @breezystack/lamejs ESM build is vendored; it is LGPL-3.0 licensed), and offered for download. Nothing is uploaded anywhere.

## Project structure

```
app/
  layout.jsx      # Root layout + Fourier metadata
  page.jsx        # Home page (renders the enhancer)
  globals.css     # Fourier dark studio theme
components/
  AudioEnhancer.jsx  # Upload, live preview engine, layers, controls, render + download
  Waveform.jsx       # Two-layer (voice / background) seekable waveform
lib/
  audio.js        # Live + offline render chain, DeepFilterNet3 AI, band peaks, WAV + MP3 encoders
public/
  favicon.svg
  dfn/            # Vendored DeepFilterNet3 runtime: df_bg.wasm + DeepFilterNet3_onnx.tar.gz + README.md (provenance + hashes)
```

## DeepFilterNet3 — verification

The vendored model + WASM were verified end-to-end in Node (2026-12-01)
using the package's own worklet glue (`deepfilternet3-noise-filter@1.2.1`):
on a synthetic voiced signal with white noise, noise in silent gaps fell
from 0.174 RMS to 0.0001 RMS while the voice in bursts was preserved
(0.403 RMS out vs 0.404 RMS clean). Processing ran at ~3.3x realtime
(4 s of audio in ~1.2 s) on a desktop — phones will be slower. Model
hash matches the upstream Rikorose/DeepFilterNet model (see
`public/dfn/README.md`).

Fan / hiss fix, verified 2026-12-01 (`/tmp/dfn-test/verify.mjs`, Node,
vendored WASM + model, atten_lim 90): 6 s of harmonic voice bursts
mixed with steady fan noise (100 Hz hum + brown rumble + broadband hiss,
gap noise 0.104 RMS / -19.7 dBFS). After DeepFilterNet3 alone the pauses
fell to -109.5 dBFS (89.9 dB cut); after AI + the soft hiss gate they
fell to -119.6 dBFS (99.9 dB cut), while voice in bursts kept 77% of
its clean RMS (the synthetic voice is perfectly periodic harmonics, a
worst case for the model — the earlier white-noise test kept 99.8%).
The gate alone does nothing to loud fan noise (0.104 RMS unchanged), so
it is a post-AI safety net, not a substitute for the AI — which is why
AI is now on by default. The gate itself costs no voice: 77% after AI,
77% after AI + gate (an earlier build of the gate opened too slowly and
ate 17% of the voice; it now opens in ~3 ms and closes over ~150 ms).
DFN ran at ~4.1x realtime on this machine.


## Limitations

- AI Noise Removal (DeepFilterNet3) is voice-focused: it cleans speech well but can dull music, and it does not separate instruments or voices. It only runs on Render (not Live Preview), needs a browser with AudioWorklet in OfflineAudioContext, downloads ~17 MB on first use, and outputs 48 kHz audio. Long files take proportionally longer, especially on phones. If it cannot start, Render falls back to DSP-only and says so.
- Without AI, enhancement is browser-based DSP (filters / compressor / EQ), not AI noise removal or source separation. The Voice / Background layers are a frequency split, not a true unmixing of a mixed recording — very noisy recordings can only be improved so far.
- MP3 is 128 kbps CBR. WAV is uncompressed and larger.
- Very long files may take a while to render offline and use more memory.
- Next.js 14.2.5 has a known security vulnerability flagged by npm — consider upgrading to a patched 14.2.x release before production use.
# fourier-1
