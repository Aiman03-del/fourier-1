"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Waveform from "./Waveform";
import {
  DFN_DOWNLOAD_MB,
  buildChainNodes,
  computeBandPeaks,
  encodeMp3,
  encodeWav,
  formatBytes,
  formatTime,
  getPeak,
  renderEnhanced,
  renderEnhancedAI,
  updateChainNodes,
} from "../lib/audio";

const ACCEPTED = ".mp3,.wav,.m4a,.ogg,audio/mpeg,audio/wav,audio/mp4,audio/ogg";

const PRESETS = {
  Voice: {
    noiseReduction: true, noiseAmount: 60,
    volume: 110, normalize: true, clarity: 70,
    bass: -2, mid: 3, treble: 5, voiceLevel: 100, backgroundLevel: 70,
    aiNoiseRemoval: true, aiStrength: 90,
  },
  Podcast: {
    noiseReduction: true, noiseAmount: 70,
    volume: 115, normalize: true, clarity: 60,
    bass: 0, mid: 2, treble: 4, voiceLevel: 100, backgroundLevel: 60,
    aiNoiseRemoval: true, aiStrength: 90,
  },
  Music: {
    noiseReduction: false, noiseAmount: 20,
    volume: 100, normalize: false, clarity: 40,
    bass: 4, mid: 0, treble: 3, voiceLevel: 90, backgroundLevel: 100,
    aiNoiseRemoval: false, aiStrength: 90,
  },
};

const DEFAULT_SETTINGS = {
  noiseReduction: true, noiseAmount: 50,
  volume: 100, normalize: true, clarity: 50,
  bass: 0, mid: 0, treble: 0, voiceLevel: 100, backgroundLevel: 80,
  aiNoiseRemoval: true, aiStrength: 90,
};

export default function AudioEnhancer() {
  const [file, setFile] = useState(null);
  const [originalBuffer, setOriginalBuffer] = useState(null);
  const [enhancedBuffer, setEnhancedBuffer] = useState(null);
  const [originalBands, setOriginalBands] = useState({ voice: [], background: [] });
  const [enhancedBands, setEnhancedBands] = useState({ voice: [], background: [] });
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [preset, setPreset] = useState("Voice");
  const [status, setStatus] = useState("idle"); // idle | decoding | rendering | ready | error | encoding
  const [statusMessage, setStatusMessage] = useState("Upload an audio file to begin.");
  const [aiWarning, setAiWarning] = useState(null); // loud banner when AI did not clean the file
  const [isDragging, setIsDragging] = useState(false);
  const [playing, setPlaying] = useState(null); // 'original' | 'live' | 'enhanced' | null
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [mp3Busy, setMp3Busy] = useState(false);

  const inputRef = useRef(null);
  const audioCtxRef = useRef(null);
  const liveNodesRef = useRef(null);
  const sourceRef = useRef(null);
  const rafRef = useRef(null);
  const playingRef = useRef(null);
  const pausedRef = useRef(false);
  const offsetRef = useRef(0);
  const pendingOffsetRef = useRef(0);
  const startCtxTimeRef = useRef(0);
  const stoppingRef = useRef(false);
  const peakRef = useRef(0);
  const settingsRef = useRef(settings);
  const originalBufferRef = useRef(null);
  const enhancedBufferRef = useRef(null);
  const durationRef = useRef(0);

  settingsRef.current = settings;

  // Live-update the preview graph whenever a control moves — while it plays.
  useEffect(() => {
    if (liveNodesRef.current && audioCtxRef.current) {
      updateChainNodes(liveNodesRef.current.nodes, settings, peakRef.current, audioCtxRef.current);
    }
  }, [settings]);

  const getAudioContext = useCallback(() => {
    if (!audioCtxRef.current) {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      audioCtxRef.current = ctx;
      const chain = buildChainNodes(ctx, settingsRef.current, peakRef.current);
      chain.output.connect(ctx.destination);
      liveNodesRef.current = chain;
    }
    if (audioCtxRef.current.state === "suspended") audioCtxRef.current.resume();
    return audioCtxRef.current;
  }, []);

  const stopSource = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (sourceRef.current) {
      stoppingRef.current = true;
      try { sourceRef.current.stop(); } catch { /* already stopped */ }
      try { sourceRef.current.disconnect(); } catch { /* already disconnected */ }
      sourceRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    stopSource();
    playingRef.current = null;
    pausedRef.current = false;
    offsetRef.current = 0;
    pendingOffsetRef.current = 0;
    setPlaying(null);
    setPaused(false);
    setProgress(0);
  }, [stopSource]);

  useEffect(() => () => {
    stopSource();
    if (audioCtxRef.current) audioCtxRef.current.close().catch(() => {});
  }, [stopSource]);

  const startPlayback = useCallback((which, offset = 0) => {
    const buffer = which === "enhanced" ? enhancedBufferRef.current : originalBufferRef.current;
    if (!buffer) return;
    const ctx = getAudioContext();
    stopSource();
    stoppingRef.current = false;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (which === "live") {
      source.connect(liveNodesRef.current.input);
    } else {
      source.connect(ctx.destination);
    }
    sourceRef.current = source;
    playingRef.current = which;
    pausedRef.current = false;
    offsetRef.current = offset;
    startCtxTimeRef.current = ctx.currentTime;
    setPlaying(which);
    setPaused(false);
    setProgress(Math.min(1, offset / buffer.duration));
    source.onended = () => {
      if (stoppingRef.current) return;
      playingRef.current = null;
      pausedRef.current = false;
      offsetRef.current = 0;
      setPlaying(null);
      setPaused(false);
      setProgress(0);
    };
    const tick = () => {
      const elapsed = offsetRef.current + (ctx.currentTime - startCtxTimeRef.current);
      setProgress(Math.min(1, elapsed / buffer.duration));
      if (elapsed < buffer.duration && playingRef.current === which) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    tick();
    try { source.start(0, offset); } catch { /* offset beyond duration */ }
  }, [getAudioContext, stopSource]);

  const pausePlayback = useCallback(() => {
    const which = playingRef.current;
    if (!which || pausedRef.current) return;
    const ctx = audioCtxRef.current;
    const buffer = which === "enhanced" ? enhancedBufferRef.current : originalBufferRef.current;
    if (ctx && buffer) {
      const elapsed = offsetRef.current + (ctx.currentTime - startCtxTimeRef.current);
      offsetRef.current = Math.min(elapsed, buffer.duration);
      setProgress(Math.min(1, offsetRef.current / buffer.duration));
    }
    stopSource();
    pausedRef.current = true;
    setPaused(true);
  }, [stopSource]);

  const togglePlay = useCallback((which) => {
    if (playingRef.current === which) {
      if (pausedRef.current) startPlayback(which, offsetRef.current);
      else pausePlayback();
      return;
    }
    const startAt = pendingOffsetRef.current;
    pendingOffsetRef.current = 0;
    startPlayback(which, startAt);
  }, [pausePlayback, startPlayback]);

  const seek = useCallback((which, ratio) => {
    const buffer = which === "enhanced" ? enhancedBufferRef.current : originalBufferRef.current;
    if (!buffer) return;
    const offset = ratio * buffer.duration;
    setProgress(ratio);
    if (playingRef.current === which) {
      if (pausedRef.current) {
        offsetRef.current = offset;
      } else {
        startPlayback(which, offset);
      }
    } else {
      pendingOffsetRef.current = offset;
      offsetRef.current = offset;
    }
  }, [startPlayback]);

  const loadFile = useCallback(async (selected) => {
    if (!selected) return;
    stopPlayback();
    setEnhancedBuffer(null);
    enhancedBufferRef.current = null;
    setAiWarning(null);
    setEnhancedBands({ voice: [], background: [] });
    setFile(selected);
    setStatus("decoding");
    setStatusMessage(`Decoding ${selected.name}…`);
    try {
      const arrayBuffer = await selected.arrayBuffer();
      const ctx = getAudioContext();
      const decoded = await ctx.decodeAudioData(arrayBuffer);
      originalBufferRef.current = decoded;
      peakRef.current = getPeak(decoded);
      durationRef.current = decoded.duration;
      setOriginalBuffer(decoded);
      setOriginalBands(computeBandPeaks(decoded));
      setStatus("idle");
      setStatusMessage("Ready — press Live Preview and move the sliders to hear the changes instantly.");
    } catch {
      setStatus("error");
      setStatusMessage("Could not decode that file. Try an MP3, WAV, M4A or OGG file.");
    }
  }, [getAudioContext, stopPlayback]);

  const onDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) loadFile(f);
  };

  // Slider / control changes update the live graph immediately and do NOT
  // stop playback or require a re-render. The rendered file is invalidated
  // only because it was made with the old settings.
  const updateSettings = (patch) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    setPreset("Custom");
    if (enhancedBufferRef.current) {
      enhancedBufferRef.current = null;
      setEnhancedBuffer(null);
      setEnhancedBands({ voice: [], background: [] });
      setStatus("idle");
      setStatusMessage("Settings changed — press Render with AI to rebuild the file.");
    }
  };

  const applyPreset = (name) => {
    setPreset(name);
    setSettings({ ...PRESETS[name] });
    if (enhancedBufferRef.current) {
      enhancedBufferRef.current = null;
      setEnhancedBuffer(null);
      setEnhancedBands({ voice: [], background: [] });
      setStatus("idle");
      setStatusMessage("Preset applied — press Render with AI to rebuild the file.");
    }
  };

  const enhance = async () => {
    if (!originalBufferRef.current) return;
    setStatus("rendering");
    setAiWarning(null);
    const aiOn = !!settingsRef.current.aiNoiseRemoval;
    const aiProgress = (stage, fraction) => {
      const pct = fraction != null ? ` ${Math.round(fraction * 100)}%` : "";
      if (stage === "downloading") {
        setStatusMessage(`Downloading the DeepFilterNet3 AI model (~${DFN_DOWNLOAD_MB} MB, first use only)…`);
      } else if (stage === "resampling") {
        setStatusMessage("Preparing audio for the AI model (48 kHz)…");
      } else if (stage === "denoising") {
        setStatusMessage(`AI noise removal running${pct} — this runs entirely in your browser.`);
      } else if (stage === "gating") {
        setStatusMessage("AI done — silencing the leftover hiss in pauses…");
      } else if (stage === "enhancing") {
        setStatusMessage("Applying EQ, layers and volume…");
      }
    };
    try {
      let rendered;
      if (aiOn) {
        // Genuine DeepFilterNet3 first, then a hiss gate, then the DSP
        // chain in post-AI mode. The render is measured: if the pauses
        // barely got quieter, the AI did not actually run on this file
        // and the user is warned loudly instead of shown a success.
        setStatusMessage(`Starting AI noise removal (DeepFilterNet3)…`);
        try {
          const { buffer, report } = await renderEnhancedAI(originalBufferRef.current, settingsRef.current, aiProgress);
          rendered = buffer;
          enhancedBufferRef.current = rendered;
          setEnhancedBuffer(rendered);
          setEnhancedBands(computeBandPeaks(rendered));
          setStatus("ready");
          if (report.aiIneffective) {
            setAiWarning(
              `AI noise removal barely changed this file — background noise in the pauses only fell by ${report.reductionDb} dB (from ${report.gapBeforeDb} dB to ${report.gapAfterDb} dB). The downloaded file may still have background sound. Try a higher AI strength, or Chrome / Edge / Firefox.`
            );
            setStatusMessage("Rendered, but the AI barely reduced the background noise — see the warning above.");
          } else {
            setStatusMessage(
              `Enhanced file is ready — AI cut background noise in pauses by ${report.reductionDb} dB (from ${report.gapBeforeDb} dB to ${report.gapAfterDb} dB). Download it as WAV or MP3 below.`
            );
          }
          return;
        } catch (aiErr) {
          // Never block the user on AI: fall back to the DSP chain, but
          // say so LOUDLY — a quiet fallback is how background noise
          // "survives" while the user believes the AI cleaned it.
          console.warn("DeepFilterNet3 failed, falling back to DSP:", aiErr);
          setAiWarning(
            "AI noise removal could not start in this browser, so this file was rendered with standard DSP only — background noise was NOT AI-cleaned. Try Chrome, Edge or Firefox, and check your connection on first use (the model downloads ~17 MB once)."
          );
          setStatusMessage("Rendering with standard DSP only — AI did not run. See the warning above.");
          rendered = await renderEnhanced(originalBufferRef.current, settingsRef.current);
          enhancedBufferRef.current = rendered;
          setEnhancedBuffer(rendered);
          setEnhancedBands(computeBandPeaks(rendered));
          setStatus("ready");
          return;
        }
      } else {
        setStatusMessage("Rendering enhanced audio… this runs entirely in your browser.");
        rendered = await renderEnhanced(originalBufferRef.current, settingsRef.current);
      }
      enhancedBufferRef.current = rendered;
      setEnhancedBuffer(rendered);
      setEnhancedBands(computeBandPeaks(rendered));
      setStatus("ready");
      setStatusMessage(
        "Enhanced file is ready — download it as WAV or MP3 below. Note: AI Noise Removal is OFF, so background noise was not AI-cleaned."
      );
    } catch {
      setStatus("error");
      setStatusMessage("Enhancement failed. Try a shorter file or different settings.");
    }
  };

  const triggerDownload = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const downloadWav = () => {
    if (!enhancedBufferRef.current || !file) return;
    triggerDownload(encodeWav(enhancedBufferRef.current), file.name.replace(/\.[^.]+$/, "") + "-enhanced.wav");
  };

  const downloadMp3 = async () => {
    if (!enhancedBufferRef.current || !file || mp3Busy) return;
    setMp3Busy(true);
    setStatus("encoding");
    setStatusMessage("Encoding MP3 (128 kbps)…");
    try {
      const blob = await encodeMp3(enhancedBufferRef.current, 128);
      triggerDownload(blob, file.name.replace(/\.[^.]+$/, "") + "-enhanced.mp3");
      setStatus("ready");
      setStatusMessage("Enhanced file is ready — download it as WAV or MP3 below.");
    } catch {
      setStatus("error");
      setStatusMessage("MP3 encoding failed. The WAV download still works.");
    } finally {
      setMp3Busy(false);
    }
  };

  const slider = (label, value, min, max, step, unit, onChange, disabled = false) => (
    <label className="control">
      <span className="control-head">
        <span>{label}</span>
        <span className="control-value">{value}{unit}</span>
      </span>
      <input
        type="range" min={min} max={max} step={step} value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );

  const playerCard = (which, title, badge, badgeClass, bands, note) => {
    const isPlaying = playing === which;
    const buffer = which === "enhanced" ? enhancedBuffer : originalBuffer;
    const disabled = which === "enhanced" && !enhancedBuffer;
    return (
      <div className={`player ${which === "live" ? "player-featured" : ""}`}>
        <div className="player-head">
          <div>
            <h3>{title}</h3>
            <span className={`player-badge ${badgeClass}`}>{badge}</span>
          </div>
          <button
            className="btn btn-play"
            onClick={() => togglePlay(which)}
            disabled={disabled || !buffer}
            aria-label={isPlaying && !paused ? `Pause ${title}` : `Play ${title}`}
          >
            {isPlaying && !paused ? "❚❚ Pause" : isPlaying && paused ? "▶ Resume" : "▶ Play"}
          </button>
        </div>
        {buffer ? (
          <>
            <Waveform
              voicePeaks={bands.voice}
              backgroundPeaks={bands.background}
              progress={isPlaying ? progress : 0}
              onSeek={(r) => seek(which, r)}
            />
            <div className="player-time">
              <span>{isPlaying ? formatTime(progress * buffer.duration) : "0:00"}</span>
              <span>{formatTime(buffer.duration)}</span>
            </div>
          </>
        ) : (
          <div className="waveform-placeholder">{note}</div>
        )}
      </div>
    );
  };

  return (
    <section className="enhancer">
      {/* Upload */}
      <div
        className={`dropzone ${isDragging ? "dragging" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter") inputRef.current?.click(); }}
      >
        <div className="drop-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M12 16V4" /><path d="M6 10l6-6 6 6" /><path d="M4 20h16" />
          </svg>
        </div>
        <p><strong>Drag &amp; drop your audio here</strong></p>
        <p className="muted">or click to browse — MP3, WAV, M4A, OGG · files never leave your browser</p>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED}
          hidden
          onChange={(e) => loadFile(e.target.files?.[0])}
        />
      </div>

      {file && originalBuffer && (
        <>
          {/* File info */}
          <div className="file-card">
            <div className="file-meta">
              <span className="file-icon">♪</span>
              <div>
                <strong className="file-name">{file.name}</strong>
                <p className="muted">
                  {formatBytes(file.size)} · {formatTime(originalBuffer.duration)} ·{" "}
                  {originalBuffer.sampleRate.toLocaleString()} Hz ·{" "}
                  {originalBuffer.numberOfChannels === 1 ? "Mono" : "Stereo"}
                </p>
              </div>
            </div>
            <span className={`status status-${status}`}>{statusMessage}</span>
          </div>

          {/* Players — live preview first, so edits are heard instantly */}
          <div className="players">
            {playerCard(
              "live", "Live Preview", "Hears edits instantly", "badge-live",
              originalBands, ""
            )}
            {playerCard(
              "original", "Original", "Unprocessed", "badge-raw",
              originalBands, ""
            )}
            {playerCard(
              "enhanced", "Enhanced file", "Rendered", "badge-rendered",
              enhancedBands, "Press “Render with AI” to create the enhanced file."
            )}
          </div>
          <p className="player-hint">
            Live Preview plays your original file through the enhancement chain in real time —
            move any slider while it plays and you will hear the change immediately, no re-render needed.
            Click a waveform to seek, and use Pause / Resume to stop and continue.
            <strong> AI Noise Removal is NOT part of Live Preview</strong> — it runs only when you
            press “Render with AI”. To hear what the AI did, render first, then play the
            Enhanced file. After rendering, the status line tells you exactly how many dB of
            background noise the AI cut in the pauses.
          </p>

          {/* Layers */}
          <div className="layers-card">
            <div className="section-head">
              <h3>Layers</h3>
              <span className="section-note">Two frequency-split layers, mixed back together</span>
            </div>
            <div className="layer-row layer-voice">
              <span className="dot dot-voice" />
              <div className="layer-info">
                <strong>Voice</strong>
                <span>Speech band · above ~300 Hz</span>
              </div>
              <div className="layer-slider">
                {slider("Voice level", settings.voiceLevel, 0, 150, 5, "%",
                  (v) => updateSettings({ voiceLevel: v }))}
              </div>
            </div>
            <div className="layer-row layer-bg">
              <span className="dot dot-bg" />
              <div className="layer-info">
                <strong>Background</strong>
                <span>Low / ambience band · below ~300 Hz</span>
              </div>
              <div className="layer-slider">
                {slider("Background level", settings.backgroundLevel, 0, 150, 5, "%",
                  (v) => updateSettings({ backgroundLevel: v }))}
              </div>
            </div>
            <p className="fineprint">
              Layers are a frequency split of the same recording, not AI source separation —
              a mixed file cannot be truly unmixed in the browser. Raising Voice lifts the speech
              band; raising Background lifts the low ambience bed.
            </p>
          </div>

          {/* Presets */}
          <div className="presets">
            <span className="presets-label">Preset</span>
            {["Voice", "Podcast", "Music", "Custom"].map((name) => (
              <button
                key={name}
                className={`chip ${preset === name ? "active" : ""}`}
                onClick={() => name !== "Custom" && applyPreset(name)}
                disabled={name === "Custom"}
              >
                {name}
              </button>
            ))}
          </div>

          {/* Controls */}
          <div className="controls">
            <div className="control-group">
              <h3>Noise &amp; Volume</h3>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={settings.noiseReduction}
                  onChange={(e) => updateSettings({ noiseReduction: e.target.checked })}
                />
                <span>Noise reduction</span>
              </label>
              {slider("Noise amount", settings.noiseAmount, 0, 100, 1, "%",
                (v) => updateSettings({ noiseAmount: v }), !settings.noiseReduction)}
              {slider("Volume", settings.volume, 0, 200, 5, "%",
                (v) => updateSettings({ volume: v }))}
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={settings.normalize}
                  onChange={(e) => updateSettings({ normalize: e.target.checked })}
                />
                <span>Normalize loudness</span>
              </label>
            </div>

            <div className="control-group">
              <h3>Clarity &amp; EQ</h3>
              {slider("Clarity", settings.clarity, 0, 100, 1, "%",
                (v) => updateSettings({ clarity: v }))}
              {slider("Bass", settings.bass, -12, 12, 1, " dB",
                (v) => updateSettings({ bass: v }))}
              {slider("Mid", settings.mid, -12, 12, 1, " dB",
                (v) => updateSettings({ mid: v }))}
              {slider("Treble", settings.treble, -12, 12, 1, " dB",
                (v) => updateSettings({ treble: v }))}
            </div>

            <div className="control-group ai-group">
              <h3>AI Noise Removal <span className="ai-badge">DeepFilterNet3</span></h3>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={!!settings.aiNoiseRemoval}
                  onChange={(e) => updateSettings({ aiNoiseRemoval: e.target.checked })}
                />
                <span>AI Noise Removal (DeepFilterNet3)</span>
              </label>
              {slider("AI strength", settings.aiStrength ?? 90, 0, 100, 5, "%",
                (v) => updateSettings({ aiStrength: v }), !settings.aiNoiseRemoval)}
              <p className="fineprint">
                A real neural network, not a filter: DeepFilterNet3 removes
                background noise from speech, free and on your device — no
                server, no account, no upload. First use downloads the model
                (~{DFN_DOWNLOAD_MB} MB, then cached). <strong>AI is on by default</strong> and
                runs when you press “Render with AI” — Live Preview stays on
                fast DSP — and the WAV / MP3 downloads contain the AI-cleaned
                audio. After the AI, a soft gate silences leftover fan / hiss
                in the pauses, and the EQ is gentler so it does not boost the
                hiss back up. At 100% strength you get the full AI output.
              </p>
              <p className="fineprint">
                Voice-focused: best on speech and podcasts. It can dull music
                and does not separate instruments or voices. Long files and
                phones take longer; output is 48 kHz.
              </p>
            </div>
          </div>

          {/* Actions */}
          {aiWarning && (
            <div className="ai-warning" role="alert">
              <strong>⚠ AI did not clean this file.</strong> {aiWarning}
            </div>
          )}
          <div className="actions">
            <button
              className="btn btn-primary"
              onClick={enhance}
              disabled={status === "rendering" || status === "decoding" || status === "encoding"}
            >
              {status === "rendering"
                ? "Rendering…"
                : settings.aiNoiseRemoval ? "Render with AI" : "Render for download"}
            </button>
            <button className="btn btn-accent" onClick={downloadWav} disabled={!enhancedBuffer}>
              Download WAV
            </button>
            <button
              className="btn btn-accent btn-mp3"
              onClick={downloadMp3}
              disabled={!enhancedBuffer || mp3Busy}
            >
              {mp3Busy ? "Encoding MP3…" : "Download MP3"}
            </button>
            <button
              className="btn btn-ghost"
              onClick={() => { setSettings(DEFAULT_SETTINGS); setPreset("Voice"); setAiWarning(null); }}
            >
              Reset
            </button>
          </div>
          <p className="fineprint">
            MP3 is encoded in your browser at 128 kbps — a real MP3 file, not a renamed WAV.
            Everything is processed locally; your audio is never uploaded to a server.
          </p>
        </>
      )}
    </section>
  );
}
