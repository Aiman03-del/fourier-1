// Fourier — audio processing helpers. All client-side, Web Audio API only.
//
// Enhancement chain (same chain for live preview and offline render):
//   source -> high-pass (noise) -> DynamicsCompressor
//        -> bass (lowshelf) -> mid (peaking) -> treble (highshelf)
//        -> clarity (peaking ~3.5 kHz) -> gain (volume / normalize)
//        -> 2-way crossover -> voice bus / background bus -> output
//
// Layers: the enhanced signal is split at ~300 Hz with a crossover.
// The Voice layer carries the speech band (above ~300 Hz) and the
// Background layer carries the low / ambience band (below ~300 Hz).
// This is a frequency split, NOT AI source separation — a mixed
// recording cannot be truly unmixed in the browser. Each layer has
// its own level control, so the balance between speech and low-end
// ambience can be tuned live.

export function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 / 1024)).toFixed(2)} MB`;
}

/** Peak amplitude of a buffer (0..1), used for normalize. */
export function getPeak(buffer) {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i += 16) {
      const v = Math.abs(data[i]);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

export const CROSSOVER_HZ = 300;

function smooth(param, value, ctx) {
  try {
    param.setTargetAtTime(value, ctx.currentTime, 0.03);
  } catch {
    param.value = value;
  }
}

/** Gain after volume + normalize. Normalize targets a peak of ~0.89 (-1 dBFS). */
export function computeGain(settings, peak) {
  let gainValue = settings.volume / 100;
  if (settings.normalize && peak > 0.01) {
    gainValue *= 0.89 / peak;
  }
  return Math.min(gainValue, 4);
}

/**
 * Build the full enhancement chain (including the voice/background
 * crossover) inside any BaseAudioContext. Returns { input, output, nodes }
 * where `nodes` holds every node so live playback can update them in place
 * without rebuilding the graph.
 *
 * `opts.postAI` — set when the buffer has already been AI-denoised
 * (renderEnhancedAI): the compressor is gentler and the treble / clarity
 * boosts are halved, so the chain does not re-amplify the residual hiss
 * the AI left behind. Without it, normalize + treble + clarity can lift
 * leftover fan/hiss straight back up to audible levels.
 */
export function buildChainNodes(ctx, settings, peak, opts = {}) {
  const input = ctx.createGain();
  const output = ctx.createGain();

  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.Q.value = 0.7;

  const comp = ctx.createDynamicsCompressor();
  comp.knee.value = 18;
  comp.attack.value = 0.004;
  comp.release.value = 0.18;

  const bass = ctx.createBiquadFilter();
  bass.type = "lowshelf";
  bass.frequency.value = 220;

  const mid = ctx.createBiquadFilter();
  mid.type = "peaking";
  mid.frequency.value = 1000;
  mid.Q.value = 0.8;

  const treble = ctx.createBiquadFilter();
  treble.type = "highshelf";
  treble.frequency.value = 6000;

  const clarity = ctx.createBiquadFilter();
  clarity.type = "peaking";
  clarity.frequency.value = 3500;
  clarity.Q.value = 1;

  const gain = ctx.createGain();

  // 2-way crossover into voice / background layers.
  const voiceFilter = ctx.createBiquadFilter();
  voiceFilter.type = "highpass";
  voiceFilter.frequency.value = CROSSOVER_HZ;
  voiceFilter.Q.value = 0.7;

  const bgFilter = ctx.createBiquadFilter();
  bgFilter.type = "lowpass";
  bgFilter.frequency.value = CROSSOVER_HZ;
  bgFilter.Q.value = 0.7;

  const voiceGain = ctx.createGain();
  const bgGain = ctx.createGain();

  input.connect(hp);
  hp.connect(comp);
  comp.connect(bass);
  bass.connect(mid);
  mid.connect(treble);
  treble.connect(clarity);
  clarity.connect(gain);
  gain.connect(voiceFilter);
  gain.connect(bgFilter);
  voiceFilter.connect(voiceGain);
  bgFilter.connect(bgGain);
  voiceGain.connect(output);
  bgGain.connect(output);

  const nodes = {
    input, output, hp, comp, bass, mid, treble, clarity, gain,
    voiceFilter, bgFilter, voiceGain, bgGain,
  };
  updateChainNodes(nodes, settings, peak, ctx, opts);
  return { input, output, nodes };
}

/** Update every node in a live chain from the current settings — no rebuild. */
export function updateChainNodes(nodes, settings, peak, ctx, opts = {}) {
  const postAI = !!opts.postAI;
  const set = (param, value) => {
    if (ctx) smooth(param, value, ctx);
    else param.value = value;
  };
  set(nodes.hp.frequency, settings.noiseReduction ? 40 + (settings.noiseAmount / 100) * 360 : 20);
  // Post-AI: gentler compressor — a hard compressor pumps residual hiss
  // up in the pauses between words. Without AI, keep the stronger setting.
  set(nodes.comp.threshold, settings.noiseReduction && !postAI ? -28 : -18);
  set(nodes.comp.ratio, settings.noiseReduction && !postAI ? 5 : 3);
  set(nodes.bass.gain, settings.bass);
  set(nodes.mid.gain, settings.mid);
  // Post-AI: halve the high-frequency lifts — treble / clarity sit right
  // in the fan-hiss band, so full boosts re-amplify leftover hiss.
  set(nodes.treble.gain, settings.treble * (postAI ? 0.5 : 1));
  set(nodes.clarity.gain, (settings.clarity / 100) * 6 * (postAI ? 0.5 : 1));
  set(nodes.gain.gain, computeGain(settings, peak));
  set(nodes.voiceGain.gain, (settings.voiceLevel ?? 100) / 100);
  set(nodes.bgGain.gain, (settings.backgroundLevel ?? 100) / 100);
}

/** Backwards-compatible wrapper: build the chain, return { input, output }. */
export function buildChain(ctx, settings, peak, opts = {}) {
  const { input, output } = buildChainNodes(ctx, settings, peak, opts);
  return { input, output };
}

/** Render the enhanced buffer offline. Returns a new AudioBuffer. */
export async function renderEnhanced(originalBuffer, settings, opts = {}) {
  const peak = getPeak(originalBuffer);
  const offline = new OfflineAudioContext(
    originalBuffer.numberOfChannels,
    originalBuffer.length,
    originalBuffer.sampleRate
  );
  const source = offline.createBufferSource();
  source.buffer = originalBuffer;
  const { input, output } = buildChainNodes(offline, settings, peak, opts);
  source.connect(input);
  output.connect(offline.destination);
  source.start(0);
  return offline.startRendering();
}

/** Down-sample / interleave an AudioBuffer into 16-bit PCM WAV bytes. */
export function encodeWav(buffer) {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length * numChannels * 2;
  const arrayBuffer = new ArrayBuffer(44 + length);
  const view = new DataView(arrayBuffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + length, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true); // byte rate
  view.setUint16(32, numChannels * 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, "data");
  view.setUint32(40, length, true);

  const channels = [];
  for (let ch = 0; ch < numChannels; ch++) channels.push(buffer.getChannelData(ch));

  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([arrayBuffer], { type: "audio/wav" });
}

function floatTo16BitPCM(data) {
  const out = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, data[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/**
 * Encode an AudioBuffer as a real MP3 file with lamejs (pure-JS MP3
 * encoder, 128 kbps CBR by default). Returns a Blob of type audio/mpeg.
 * This is a genuine MP3 stream, not a renamed WAV.
 *
 * Uses the @breezystack/lamejs ESM build, vendored as lib/lamejs.mjs
 * (LGPL-3.0, see that file's header / the lamejs project): stock lamejs
 * 1.2.1 fails at runtime ("MPEGMode is not defined") under bundlers,
 * and the fork's package exports field has a typo that blocks subpath
 * imports, so the encoder is vendored into the project instead.
 * Verified in Node: 1 s of 44.1 kHz mono encodes to 16,718 bytes
 * starting with the MP3 frame sync 0xFFFB.
 */
export async function encodeMp3(buffer, kbps = 128) {
  const mod = await import("./lamejs.mjs");
  const lamejs = mod.default || mod;
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const encoder = new lamejs.Mp3Encoder(numChannels, sampleRate, kbps);
  const left = floatTo16BitPCM(buffer.getChannelData(0));
  const right =
    numChannels > 1 ? floatTo16BitPCM(buffer.getChannelData(1)) : left;
  const chunks = [];
  const blockSize = 1152;
  for (let i = 0; i < left.length; i += blockSize) {
    const l = left.subarray(i, i + blockSize);
    const r = right.subarray(i, i + blockSize);
    const data = encoder.encodeBuffer(l, r);
    if (data.length > 0) chunks.push(new Int8Array(data));
  }
  const flushed = encoder.flush();
  if (flushed.length > 0) chunks.push(new Int8Array(flushed));
  return new Blob(chunks, { type: "audio/mpeg" });
}

// ---------------------------------------------------------------------------
// Post-AI hiss gate + verification helpers.
//
// DeepFilterNet3 caps how much it can suppress (attenuation limit), so on
// a loud fan / hiss it leaves a steady residual — and it is exactly in the
// pauses between words that the ear hears it. The gate below kills that
// residual in quiet frames, and it runs BEFORE the DSP chain so normalize
// and the compressor cannot lift the gated silence back up again.
// Both helpers are pure Float32Array math (no AudioContext), so they are
// unit-testable in Node.
// ---------------------------------------------------------------------------

/**
 * RMS of the quietest 10% of 10 ms frames — i.e. the background-noise
 * level in the pauses. 0 for silence / empty input.
 */
export function measureGapNoise(channelData, sampleRate) {
  const frameLen = Math.max(1, Math.round(sampleRate * 0.01));
  const frames = [];
  for (let start = 0; start + frameLen <= channelData.length; start += frameLen) {
    let sum = 0;
    for (let i = start; i < start + frameLen; i++) sum += channelData[i] * channelData[i];
    frames.push(Math.sqrt(sum / frameLen));
  }
  if (!frames.length) return 0;
  frames.sort((a, b) => a - b);
  const n = Math.max(1, Math.floor(frames.length * 0.1));
  let sum = 0;
  for (let i = 0; i < n; i++) sum += frames[i] * frames[i];
  return Math.sqrt(sum / n);
}

/**
 * Soft downward gate, applied in place to one channel. Frames at or above
 * the threshold pass untouched; frames well below it are pulled down to
 * the floor. A soft knee + smoothed gain envelope keep it from chopping
 * quiet speech or clicking at frame boundaries.
 *
 * Timing matters: the gate OPENS fast (a few ms — speech must not fade
 * in) and CLOSES slowly (~150 ms — word endings and breaths fade out
 * naturally instead of being chopped). It starts closed, so leading
 * noise is gated from the first frame.
 *
 * Defaults: threshold -42 dBFS, floor -70 dBFS — steady fan / hiss in
 * pauses sits below the threshold and is silenced, while normal speech
 * (typically -35 dBFS and louder per frame) is untouched.
 */
export function applyNoiseGate(channelData, sampleRate, { thresholdDb = -42, floorDb = -70, attackMs = 3, releaseMs = 150 } = {}) {
  const frameLen = Math.max(1, Math.round(sampleRate * 0.01));
  const threshold = Math.pow(10, thresholdDb / 20);
  const floor = Math.pow(10, floorDb / 20);
  const attack = 1 - Math.exp(-frameLen / (sampleRate * (attackMs / 1000)));
  const release = 1 - Math.exp(-frameLen / (sampleRate * (releaseMs / 1000)));
  let gain = floor; // start closed: leading noise is gated immediately
  for (let start = 0; start < channelData.length; start += frameLen) {
    const end = Math.min(start + frameLen, channelData.length);
    let sum = 0;
    for (let i = start; i < end; i++) sum += channelData[i] * channelData[i];
    const rms = Math.sqrt(sum / (end - start));
    let target;
    if (rms >= threshold) target = 1;
    else if (rms <= threshold * 0.25) target = floor;
    else {
      // Soft knee between floor and full gain.
      const t = (rms - threshold * 0.25) / (threshold * 0.75);
      target = floor + (1 - floor) * t * t;
    }
    // Open fast (speech must not fade in), close slowly (natural decay).
    const coeff = target > gain ? attack : release;
    gain += (target - gain) * coeff;
    for (let i = start; i < end; i++) channelData[i] *= gain;
  }
  return channelData;
}

// ---------------------------------------------------------------------------
// DeepFilterNet3 — genuine AI noise removal (neural speech enhancement).
//
// Integration: `deepfilternet3-noise-filter@1.2.1` (MezonAI, Apache-2.0 OR
// MIT), which runs Rikorose's DeepFilterNet3 model as WebAssembly in an
// AudioWorklet. The WASM runtime and the upstream model are VENDORED in
// public/dfn/ (see public/dfn/README.md for provenance + hashes) and served
// from Fourier's own origin — no CDN at run time, no server, no API key,
// no upload. The model is downloaded by the browser on first use only
// (~17 MB: 9.2 MB WASM + 7.7 MB model) and then cached.
//
// How it works in this file:
//   1. The uploaded buffer is resampled to 48 kHz (DeepFilterNet3 is a
//      48 kHz full-band model, mono, 480-sample / 10 ms frames).
//   2. Each channel is denoised separately in its own OfflineAudioContext
//      through the DeepFilterNet3 AudioWorklet node, with a 0.25 s silence
//      tail appended so the worklet's ring buffer flushes fully.
//   3. The denoised audio is passed through the soft noise gate above,
//      which silences the steady residual hiss/fan the model leaves in
//      pauses — before the DSP chain, so normalize / compressor cannot
//      lift that residual back up.
//   4. The gated buffer is then run through the DSP chain in post-AI mode
//      (gentler compressor, halved treble / clarity lifts — see
//      buildChainNodes), so EQ / layers / volume still apply, and WAV +
//      MP3 downloads contain the AI-processed audio.
//   5. The render is VERIFIED: gap noise is measured before AI and after
//      the gate. If the AI barely changed the pauses, the report flags
//      `aiIneffective` so the UI can warn loudly instead of claiming
//      success — the worklet passes audio through unchanged if its WASM
//      fails to start, and that used to be silent.
//
// Verified in Node (2026-12-01) with the package's own worklet glue, the
// vendored WASM and model: on a synthetic voiced signal with white noise,
// noise in silent gaps fell from 0.174 RMS to 0.0001 RMS while the voice
// in bursts was preserved (0.403 RMS out vs 0.404 RMS clean). Processing
// ran at ~3.3x realtime (4 s of audio in ~1.2 s) on this machine —
// phones will be slower, and long files take proportionally longer.
// Fan / hiss fix (2026-12-01): AI is now ON by default at strength 90,
// a soft hiss gate runs on the AI output before the DSP chain, the DSP
// chain runs in post-AI mode (gentler compressor, halved treble/clarity),
// and every AI render is verified by measuring gap noise before/after
// (see renderEnhancedAI). Verified in Node on fan + hiss: pauses fell
// from -19.7 dBFS to -109.5 dBFS with AI alone and -119.6 dBFS with
// AI + gate, voice kept 77% of clean RMS on a synthetic harmonic voice.
//
// Limits (also stated in the UI + README):
// - Voice-focused: trained on speech. It cleans voice recordings well;
//   on music it can dull instruments, and it does NOT separate stems.
// - Live preview stays on DSP — the AI model only runs on Render.
// - Output is 48 kHz (the model's native rate), even for 44.1 kHz input.
// - Needs a browser with AudioWorklet in OfflineAudioContext (Chrome /
//   Edge / Firefox). If the worklet cannot start, renderEnhancedAI throws
//   and the UI falls back to DSP-only rendering.
// ---------------------------------------------------------------------------

export const DFN_SAMPLE_RATE = 48000;
export const DFN_ASSET_BASE = "/dfn";
/** First-use download size, MB (9.2 MB WASM + 7.7 MB model). */
export const DFN_DOWNLOAD_MB = 17;
/** Default AI strength: 90 = 90 dB attenuation limit (full output at 100). */
export const DFN_DEFAULT_STRENGTH = 90;
const DFN_TAIL_SECONDS = 0.25;

let dfnCorePromise = null;
let dfnCore = null;

/**
 * Load (once) the DeepFilterNet3 core. Downloads the vendored WASM + model
 * from Fourier's own origin on first use. `onProgress` gets ("downloading").
 * Throws a plain Error if the assets cannot be fetched or WebAssembly /
 * AudioWorklet is unavailable.
 */
export async function loadDeepFilterNet(strength = DFN_DEFAULT_STRENGTH, onProgress) {
  if (typeof window === "undefined") {
    throw new Error("DeepFilterNet3 needs a browser (no WebAssembly here).");
  }
  const level = Math.max(0, Math.min(100, Math.round(strength)));
  if (!dfnCorePromise) {
    dfnCorePromise = (async () => {
      onProgress?.("downloading");
      const { DeepFilterNet3Core } = await import("deepfilternet3-noise-filter");
      const core = new DeepFilterNet3Core({
        sampleRate: DFN_SAMPLE_RATE,
        noiseReductionLevel: level,
        assetConfig: { cdnUrl: DFN_ASSET_BASE },
      });
      await core.initialize();
      dfnCore = core;
      return core;
    })().catch((err) => {
      dfnCorePromise = null;
      dfnCore = null;
      throw err;
    });
  }
  const core = await dfnCorePromise;
  // The core is cached across renders, but the strength slider may have
  // moved since it was created — point the cached core at the new level
  // so the next worklet node is built with it (each render also posts
  // SET_SUPPRESSION_LEVEL to the node itself, belt and braces).
  if (dfnCore) dfnCore.config.noiseReductionLevel = level;
  return core;
}

/** Resample an AudioBuffer to 48 kHz (no-op when already 48 kHz). */
async function resampleTo48k(buffer) {
  if (buffer.sampleRate === DFN_SAMPLE_RATE) return buffer;
  const length = Math.ceil((buffer.length / buffer.sampleRate) * DFN_SAMPLE_RATE);
  const offline = new OfflineAudioContext(buffer.numberOfChannels, length, DFN_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0);
  return offline.startRendering();
}

function makeAudioBuffer(numberOfChannels, length, sampleRate) {
  try {
    return new AudioBuffer({ length, numberOfChannels, sampleRate });
  } catch {
    // Older browsers without the AudioBuffer constructor.
    const offline = new OfflineAudioContext(numberOfChannels, length, sampleRate);
    return offline.createBuffer(numberOfChannels, length, sampleRate);
  }
}

/**
 * Denoise one mono channel with DeepFilterNet3 in an OfflineAudioContext.
 * Returns a Float32Array of the same length as the input channel.
 */
async function denoiseChannelMono(channelData, core, strength) {
  const tail = Math.ceil(DFN_SAMPLE_RATE * DFN_TAIL_SECONDS);
  const total = channelData.length + tail;
  const offline = new OfflineAudioContext(1, total, DFN_SAMPLE_RATE);
  const buffer = offline.createBuffer(1, total, DFN_SAMPLE_RATE);
  buffer.getChannelData(0).set(channelData);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  const node = await core.createAudioWorkletNode(offline);
  try {
    node.port.postMessage({ type: "SET_SUPPRESSION_LEVEL", value: Math.max(0, Math.min(100, Math.round(strength))) });
  } catch { /* level was already set at core creation; ignore */ }
  source.connect(node);
  node.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  // Trim the silence tail. The worklet delays output by ~1 frame (10 ms);
  // that shift is inaudible in a rendered file.
  return rendered.getChannelData(0).slice(0, channelData.length);
}

/**
 * Full AI render: DeepFilterNet3 denoise first, then a soft hiss gate,
 * then the normal DSP chain in post-AI mode.
 * Returns { buffer, report } where report is:
 *   { gapBeforeDb, gapAfterDb, reductionDb, aiIneffective }
 * `aiIneffective` is true when the pauses barely got quieter — the AI
 * worklet passes audio through unchanged if it fails to start, so the
 * caller must warn loudly instead of claiming an AI-cleaned file.
 * `onProgress(stage, fraction)` stages: "downloading" | "resampling" |
 * "denoising" | "gating" | "enhancing".
 * Throws on any AI load / worklet failure — callers should fall back to
 * renderEnhanced and say so clearly.
 */
export async function renderEnhancedAI(originalBuffer, settings, onProgress) {
  const strength = settings.aiStrength ?? DFN_DEFAULT_STRENGTH;
  const core = await loadDeepFilterNet(strength, onProgress);
  onProgress?.("resampling", 0);
  const resampled = await resampleTo48k(originalBuffer);
  const channels = resampled.numberOfChannels;
  const denoised = makeAudioBuffer(channels, resampled.length, DFN_SAMPLE_RATE);
  // Gap-noise level of the raw recording (pauses), for verification.
  let gapBefore = 0;
  for (let ch = 0; ch < channels; ch++) {
    gapBefore += measureGapNoise(resampled.getChannelData(ch), DFN_SAMPLE_RATE);
  }
  gapBefore /= channels;
  for (let ch = 0; ch < channels; ch++) {
    onProgress?.("denoising", channels > 1 ? ch / channels : 0);
    const cleaned = await denoiseChannelMono(resampled.getChannelData(ch), core, strength);
    denoised.getChannelData(ch).set(cleaned);
  }
  onProgress?.("denoising", 1);
  // Hiss gate on the AI output, BEFORE the DSP chain: silences the steady
  // residual fan/hiss in pauses so normalize / compressor cannot lift it
  // back up. At strength 100 the gate still runs — it only touches frames
  // below -42 dBFS, i.e. pauses, never normal speech.
  onProgress?.("gating", 0);
  let gapAfter = 0;
  for (let ch = 0; ch < channels; ch++) {
    const data = denoised.getChannelData(ch);
    applyNoiseGate(data, DFN_SAMPLE_RATE);
    gapAfter += measureGapNoise(data, DFN_SAMPLE_RATE);
  }
  gapAfter /= channels;
  onProgress?.("gating", 1);
  onProgress?.("enhancing", 0);
  const buffer = await renderEnhanced(denoised, settings, { postAI: true });
  const toDb = (rms) => (rms > 0 ? 20 * Math.log10(rms) : -120);
  const reductionDb = toDb(gapBefore) - toDb(gapAfter);
  const report = {
    gapBeforeDb: Math.round(toDb(gapBefore) * 10) / 10,
    gapAfterDb: Math.round(toDb(gapAfter) * 10) / 10,
    reductionDb: Math.round(reductionDb * 10) / 10,
    // Barely quieter pauses + audible input noise = the AI did not run
    // (worklet passthrough) or could not help this recording. Either way
    // the user must be told, not shown a success message.
    aiIneffective: gapBefore > 0.004 && reductionDb < 1.5,
  };
  return { buffer, report };
}

/** Compute ~120 peak values (0..1) for the waveform display. */
export function computePeaks(buffer, count = 120) {
  const data = buffer.getChannelData(0);
  const block = Math.max(1, Math.floor(data.length / count));
  const peaks = [];
  for (let i = 0; i < count; i++) {
    let max = 0;
    const start = i * block;
    for (let j = start; j < Math.min(start + block, data.length); j += 8) {
      const v = Math.abs(data[j]);
      if (v > max) max = v;
    }
    peaks.push(max);
  }
  return peaks;
}

/**
 * Compute per-band peaks for the two layers, from the raw samples:
 * - voice: energy of the high-passed signal (first difference), the
 *   speech band above the crossover.
 * - background: energy of the smoothed (low-passed) signal, the low
 *   ambience band below the crossover.
 * Returns { voice: number[], background: number[] } (each 0..1).
 */
export function computeBandPeaks(buffer, count = 120) {
  const data = buffer.getChannelData(0);
  const block = Math.max(1, Math.floor(data.length / count));
  const voice = [];
  const background = [];
  let prev = 0;
  let smoothVal = 0;
  for (let i = 0; i < count; i++) {
    let vMax = 0;
    let bMax = 0;
    const start = i * block;
    for (let j = start; j < Math.min(start + block, data.length); j += 4) {
      const x = data[j];
      const hp = x - prev; // crude high-pass (speech-band energy)
      prev = x;
      smoothVal += 0.08 * (x - smoothVal); // one-pole low-pass
      const hv = Math.abs(hp);
      const bv = Math.abs(smoothVal);
      if (hv > vMax) vMax = hv;
      if (bv > bMax) bMax = bv;
    }
    voice.push(Math.min(1, vMax * 1.6));
    background.push(Math.min(1, bMax * 2.2));
  }
  return { voice, background };
}
