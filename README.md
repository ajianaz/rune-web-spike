# rune-web-spike

A spike harness for the Rune web target (`github.com/anomalyco/rune`), built as a
Meldframe-like canvas editor surface: pan and zoom over generated node scenes, a document
shaped scene drawn either as keyed elements (`?mode=els`) or as one `canvas(Shape)` per
frame (`?mode=shape`), an echo WebSocket (web-sys, pure Rust) with an HTTP-polling
fallback (`?poll=ms`), paste/copy/download, and frame counters.

Companion repo of meldframe's `docs/spikes/rune-web-spike.md`. The repro for
`anomalyco/rune#2549` (first wheel after idle presents ~2 s late) is this repo at the
commit the issue names; the instructions are in the issue text.

## Build and run

```sh
cargo build --target wasm32-unknown-unknown --lib --release
wasm-bindgen --target web --out-dir web --out-name app \
  target/wasm32-unknown-unknown/release/spike_canvas.wasm
# serve ./web statically (application/wasm for .wasm); Inter faces and index.html are committed
```

Query params: `?scene=N` (node count), `?mode=els|shape`, `?ws=URL` (echo socket),
`?poll=ms` (HTTP polling transport), `?cpu=1` (force the 2D CPU canvas),
`?rects=1` (text-measure/rect dump), `?stroke=0` (skip node borders).

Scripts (need `npm i` for playwright + ws): `spike.mjs` (smoke), `probe.mjs`
(transports), `worst.mjs` (zoom-out worst case), `pan.mjs`, `cost.mjs` (rAF monitor),
`budget.mjs` / `budget-cpu.mjs` / `budget-worst.mjs` (CPU-throttled budget),
`ime.mjs` (typing/IME), `soak.mjs` (idle), `e4.mjs` (text measure vs drawn),
`a11y-dump.mjs`, `shots.mjs` (screenshots), `analyze.mjs` (pixel histogram).
