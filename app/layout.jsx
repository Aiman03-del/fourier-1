import "./globals.css";

export const metadata = {
  title: "Fourier — Clean up audio in your browser",
  description:
    "Fourier enhances voice recordings in your browser: live preview, AI noise removal with DeepFilterNet3, EQ, voice and background layers, and WAV / MP3 download. Everything runs locally, files are never uploaded.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
