"use client";

import { useCallback, useEffect, useRef } from "react";

const VOICE_COLOR = "#38bdf8";
const BG_COLOR = "#f59e0b";

/**
 * Two-layer waveform: the top row is the Voice layer (speech band),
 * the bottom row is the Background layer (low / ambience band).
 * Click / tap anywhere on it to seek. `progress` is 0..1.
 */
export default function Waveform({
  voicePeaks = [],
  backgroundPeaks = [],
  peaks = [],
  progress = 0,
  onSeek,
}) {
  const ref = useRef(null);
  const voice = voicePeaks.length ? voicePeaks : peaks;
  const background = backgroundPeaks.length ? backgroundPeaks : peaks.map((p) => p * 0.6);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !voice.length) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const n = voice.length;
    const barWidth = width / n;
    const playedX = width * Math.min(1, Math.max(0, progress));
    const rowH = (height - 6) / 2;

    const drawRow = (data, y0, h, color, dim) => {
      data.forEach((peak, i) => {
        const x = i * barWidth;
        const barHeight = Math.max(2, peak * (h - 4));
        const y = y0 + (h - barHeight) / 2;
        ctx.fillStyle = x <= playedX ? color : dim;
        ctx.beginPath();
        ctx.roundRect(x, y, Math.max(1, barWidth - 1.5), barHeight, 2);
        ctx.fill();
      });
    };

    drawRow(voice, 2, rowH, VOICE_COLOR, "rgba(56, 189, 248, 0.28)");
    drawRow(background, 4 + rowH, rowH, BG_COLOR, "rgba(245, 158, 11, 0.28)");
  }, [voice, background, progress]);

  const handleSeek = useCallback(
    (e) => {
      if (!onSeek || !ref.current) return;
      const rect = ref.current.getBoundingClientRect();
      const x = (e.clientX ?? e.touches?.[0]?.clientX ?? 0) - rect.left;
      onSeek(Math.min(1, Math.max(0, x / rect.width)));
    },
    [onSeek]
  );

  return (
    <div className="waveform-wrap">
      <canvas
        ref={ref}
        className="waveform"
        role="slider"
        aria-label="Seek through the audio"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        tabIndex={0}
        onClick={handleSeek}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") onSeek?.(Math.min(1, progress + 0.05));
          if (e.key === "ArrowLeft") onSeek?.(Math.max(0, progress - 0.05));
        }}
      />
      <div className="waveform-legend">
        <span><i className="dot dot-voice" /> Voice</span>
        <span><i className="dot dot-bg" /> Background</span>
      </div>
    </div>
  );
}
