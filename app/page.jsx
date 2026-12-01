"use client";

import AudioEnhancer from "../components/AudioEnhancer";

export default function Home() {
  return (
    <main className="page">
      <div className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <rect x="3" y="9" width="3" height="6" rx="1.5" />
              <rect x="8" y="5" width="3" height="14" rx="1.5" />
              <rect x="13" y="8" width="3" height="8" rx="1.5" />
              <rect x="18" y="3" width="3" height="18" rx="1.5" />
            </svg>
          </span>
          <span className="brand-name">
            Fourier<em>.</em>
          </span>
        </div>
        <span className="topbar-note">100% in your browser</span>
      </div>

      <header className="hero">
        <h1>
          Make any recording <span className="accent">sound finished.</span>
        </h1>
        <p className="subtitle">
          Fourier cleans up voice recordings in your browser — AI noise
          removal with DeepFilterNet3, live preview, clarity and EQ, with
          voice and background layers. Download the result as WAV or MP3.
          Your files are never uploaded.
        </p>
        <div className="hero-points">
          <span><i /> AI noise removal</span>
          <span><i /> Live preview</span>
          <span><i /> Voice &amp; background layers</span>
          <span><i /> MP3 · WAV · M4A · OGG</span>
        </div>
      </header>

      <AudioEnhancer />

      <section className="how">
        <h2>How it works</h2>
        <p>Four steps, all on your device. Nothing leaves the browser.</p>
        <div className="steps">
          <div className="step">
            <span className="step-num">01</span>
            <h3>Upload</h3>
            <p>Drop an audio file or pick one from your device.</p>
          </div>
          <div className="step">
            <span className="step-num">02</span>
            <h3>Tune live</h3>
            <p>Press Live Preview and move the sliders — hear every change instantly, with pause and seek.</p>
          </div>
          <div className="step">
            <span className="step-num">03</span>
            <h3>Balance layers</h3>
            <p>Set the Voice and Background layers separately, then pick a preset or fine-tune the EQ.</p>
          </div>
          <div className="step">
            <span className="step-num">04</span>
            <h3>Download</h3>
            <p>Turn on DeepFilterNet3 AI noise removal if you want it, render the enhanced file and save it as WAV or real MP3.</p>
          </div>
        </div>
      </section>

      <footer className="footer">
        <span>Fourier · Built with Next.js</span>
        <span>Processing happens locally in your browser.</span>
      </footer>
    </main>
  );
}
