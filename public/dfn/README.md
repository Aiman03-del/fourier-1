# DeepFilterNet3 browser runtime — vendored assets

Fourier serves these files from its own origin. No runtime CDN, no API key,
no license server, no audio upload is used for AI noise removal.

## Files

- `v2/pkg/df_bg.wasm` (9,622,975 bytes)
  - SHA-256: `e133417d08bee384d8e60de27efa91da3d858920ed800d4794d490a177300600`
  - Prebuilt DeepFilterNet3 Rust runtime (libDF compiled to WebAssembly),
    as shipped for `deepfilternet3-noise-filter@1.2.1`. Downloaded from
    `https://cdn.laptrinhai.id.vn/deepfilternet3/v2/pkg/df_bg.wasm`
    (the MezonAI CDN that the package defaults to returned 403 from here,
    so the identical v2 asset was taken from the package's earlier default
    CDN). The WASM imports match the 1.2.1 wasm-bindgen glue
    (`wbg` imports, `__wbindgen_malloc`) — verified with
    `WebAssembly.Module.imports()` — and the model below was verified to
    run through it in Node (see lib/audio.js header).
- `v2/models/DeepFilterNet3_onnx.tar.gz` (7,983,136 bytes)
  - SHA-256: `c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616`
  - The upstream DeepFilterNet3 model from Rikorose/DeepFilterNet
    (`models/DeepFilterNet3_onnx.tar.gz`), containing `enc.onnx`,
    `erb_dec.onnx`, `df_dec.onnx` and `config.ini`. This hash is identical
    to the upstream model hash recorded by other projects that vendor the
    same file. Downloaded from
    `https://cdn.laptrinhai.id.vn/deepfilternet3/v2/models/DeepFilterNet3_onnx.tar.gz`.

## How the app uses them

`deepfilternet3-noise-filter@1.2.1` (npm, Apache-2.0 OR MIT) loads both
files with `assetConfig: { cdnUrl: "/dfn" }`, so its AssetLoader fetches
`/dfn/v2/pkg/df_bg.wasm` and `/dfn/v2/models/DeepFilterNet3_onnx.tar.gz`
from this site. The model runs in an AudioWorklet inside an
OfflineAudioContext at 48 kHz, mono, 480-sample frames. See
`lib/audio.js` (`renderEnhancedAI`) for the full pipeline.

## Licences

- DeepFilterNet (model + libDF): MIT OR Apache-2.0 — Rikorose/DeepFilterNet.
  Paper: Schröter et al., "DeepFilterNet: A Low Complexity Speech
  Enhancement Framework for Full-Band Audio", ICASSP 2022.
- `deepfilternet3-noise-filter`: Apache-2.0 OR MIT (MezonAI).
- The npm package's LICENSE-APACHE / LICENSE-MIT are in
  `node_modules/deepfilternet3-noise-filter/` after `npm install`.

## Updating

Replace both files together (WASM + model must match the package version's
wasm-bindgen glue), update the hashes above, and re-run the Node
verification described in `lib/audio.js` before shipping.
