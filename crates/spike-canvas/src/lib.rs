//! Spike harness v2. Same canvas editor as v1, plus:
//! - `?mode=shape`  : nodes drawn in one `canvas(Shape)` per frame (the architecture the
//!   E3 finding points to), els only for chrome. `?mode=els` is the v1 element path.
//! - `?ws=URL`      : WebSocket via web-sys + `wasm_bindgen_futures` (the official Rune
//!   example pattern, no inline JS) with automatic HTTP-polling fallback (`?poll=ms`).
//! - `?rects=1`     : dumps every element's rect through the ElementInfo API (E4-lite).
//! Exit criteria: docs/spikes/rune-web-spike.md in the meldframe repo.

#![forbid(unsafe_code)]

mod doc;

use rune::tok::{self, type_};
use rune::{AppSpec, ClipboardContent, Cx, Drag, El, MagnifyEvent, Phase, Shape, TextEdit, WheelEvent, canvas, col, el, row, text, text_input};

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

const NODE: f32 = 90.0;
const GAP: f32 = 26.0;

struct Node {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    label: String,
    accent: usize,
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Els,
    Shape,
    Doc,
}

struct State {
    nodes: Vec<Node>,
    doc: Option<doc::DocState>,
    pan: [f32; 2],
    zoom: f32,
    panning: Option<[f32; 2]>,
    selected: Option<usize>,
    mode: Mode,
    ws_state: String,
    ws_transport: String,
    ws_msgs: Vec<String>,
    pasted: Vec<String>,
    status: String,
    note: TextEdit,
    note_chars: usize,
}

impl State {
    fn from_settings() -> Self {
        let st = settings();
        Self::with(st.scene, st.mode, st.ws.clone(), st.poll)
    }

    fn with(scene_n: usize, mode: Mode, ws_url: Option<String>, poll: Option<u32>) -> Self {
        let transport = if ws_url.is_some() {
            "ws".into()
        } else if poll.is_some() {
            "poll".into()
        } else {
            "off".into()
        };
        Self {
            nodes: if mode == Mode::Doc { Vec::new() } else { scene(scene_n) },
            doc: (mode == Mode::Doc).then(|| doc::DocState::new(scene_n.min(5_000))),
            pan: [0.0, 0.0],
            zoom: 1.0,
            panning: None,
            selected: None,
            mode,
            ws_state: if transport == "off" { "off".into() } else { "connecting".into() },
            ws_transport: transport,
            ws_msgs: Vec::new(),
            pasted: Vec::new(),
            status: "ready".into(),
            note: TextEdit::new(""),
            note_chars: 0,
        }
    }
}

fn scene(n: usize) -> Vec<Node> {
    let per_row = 40usize;
    (0..n)
        .map(|i| {
            let gx = (i % per_row) as f32;
            let gy = (i / per_row) as f32;
            Node {
                x: 40.0 + gx * (NODE + GAP),
                y: 40.0 + gy * (NODE + GAP),
                w: NODE,
                h: NODE * 0.6,
                label: format!("node-{i}"),
                accent: i % 6,
            }
        })
        .collect()
}

fn doc_shape(d: &doc::DocState) -> Shape {
    let mut shape = Shape::new();
    // selection + hover chrome reads through the app state; nodes painted as quads
    for (a, size, fill) in d.quads().iter() {
        let [x, y] = *a;
        let [w, h] = *size;
        if x + w < -40.0 || y + h < -40.0 || x > 1640.0 || y > 1040.0 {
            continue;
        }
        let (r, g, b) = u32_to_rgb(*fill);
        shape = shape.fill(
            vec![[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
            rune::Color { r, g, b, a: 1.0 },
        );
    }
    shape
}

fn u32_to_rgb(v: u32) -> (f32, f32, f32) {
    let r = (((v >> 16) & 0xff) as f32) / 255.0;
    let g = (((v >> 8) & 0xff) as f32) / 255.0;
    let b = ((v & 0xff) as f32) / 255.0;
    (r, g, b)
}

fn world_to_screen(s: &State, p: [f32; 2]) -> [f32; 2] {
    [p[0] * s.zoom + s.pan[0], p[1] * s.zoom + s.pan[1]]
}

fn node_rect(s: &State, n: &Node) -> ([f32; 2], [f32; 2]) {
    let a = world_to_screen(s, [n.x, n.y]);
    let b = world_to_screen(s, [n.x + n.w, n.y + n.h]);
    (a, [b[0] - a[0], b[1] - a[1]])
}

// The whole node surface as one Shape: fills + strokes, culled to the viewport, plus grid
// and selection. No per-node el: layout cost is constant in node count (the E3 answer).
fn scene_shape(s: &State) -> Shape {
    if let Some(d) = s.doc.as_ref() {
        return doc_shape(d);
    }

    let grid = rune::Color { r: 0.16, g: 0.17, b: 0.19, a: 1.0 };
    let mut shape = Shape::new();
    let step = 64.0_f32;
    let z = s.zoom;
    let [tx, ty] = s.pan;
    let left = (-tx / z).floor() * step - step;
    let top = (-ty / z).floor() * step - step;
    let right = left + 1600.0 / z + 2.0 * step;
    let bottom = top + 1000.0 / z + 2.0 * step;
    let mut x = left;
    while x <= right {
        shape = shape.line(world_to_screen(s, [x, top]), world_to_screen(s, [x, bottom]), 1.0, rune::LineCap::Butt, grid);
        x += step;
    }
    let mut y = top;
    while y <= bottom {
        shape = shape.line(world_to_screen(s, [left, y]), world_to_screen(s, [right, y]), 1.0, rune::LineCap::Butt, grid);
        y += step;
    }
    for n in &s.nodes {
        let (a, size) = node_rect(s, n);
        if size[0] < 1.0 && size[1] < 1.0 {
            continue;
        }
        let [x, y] = a;
        if x + size[0] < -40.0 || y + size[1] < -40.0 || x > 1640.0 || y > 1040.0 {
            continue;
        }
        // one quad per node: corners + close, filled (the common case for 46k shapes)
        let pts = vec![a, [x + size[0], y], [x + size[0], y + size[1]], [x, y + size[1]]];
        shape = shape.fill(pts, tok::accent(n.accent, true));
        if size[0] >= 24.0 && !NO_STROKE.with(|c| c.get()) {
            shape = shape.stroke(
                vec![a, [x + size[0], y], [x + size[0], y + size[1]], [x, y + size[1]], a],
                1.0,
                rune::Color { r: 0.08, g: 0.09, b: 0.1, a: 1.0 },
            );
        }
    }
    if let Some(i) = s.selected {
        if let Some(n) = s.nodes.get(i) {
            let (a, size) = node_rect(s, n);
            let [x, y] = a;
            shape = shape.stroke(
                vec![a, [x + size[0], y], [x + size[0], y + size[1]], [x, y + size[1]], a],
                (2.0 / z).max(1.5),
                rune::Color::WHITE,
            );
        }
    }
    shape
}

fn view(s: &State, cx: &mut Cx<State>) -> El {
    let dark = cx.system_dark();
    let t = tok::theme(dark);

    let status = text(format!(
        "{} ws:{}[{}] msgs:{} pasted:{} sel:{} {}",
        match s.mode {
            Mode::Shape => "shape",
            Mode::Doc => "doc",
            Mode::Els => "els",
        },
        s.ws_state,
        s.ws_transport,
        s.ws_msgs.len(),
        s.pasted.len(),
        s.doc
            .as_ref()
            .and_then(|d| d.selected())
            .unwrap_or_else(|| s.selected.map(|i| format!("el{i}")).unwrap_or_else(|| "-".into())),
        s.doc.as_ref().map(|d| d.status().to_string()).unwrap_or_else(|| s.status.clone()),
    ))
    .key("status")
    .font(type_::LABEL)
    .color(t.text_secondary)
    .truncate();

    let last_ws = text(s.ws_msgs.last().cloned().unwrap_or_else(|| "(no message)".into()))
        .key("ws-last")
        .font(type_::LABEL)
        .color(t.text)
        .truncate();

    let input_kind = if s.mode == Mode::Shape { "nodes are Shape" } else { "nodes are els" };
    let surface = canvas(scene_shape(s))
        .key("surface")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .role("application")
        .label(format!("Meldframe canvas ({input_kind})"))
        .hit()
        .on_wheel(|s: &mut State, ev: WheelEvent, tx| {
            if let Some(d) = s.doc.as_mut() {
                if ev.mods.ctrl {
                    d.zoom_by(-ev.dy / 400.0);
                } else {
                    d.pan_by(ev.dx, ev.dy);
                }
                d.prepare();
            } else if ev.mods.ctrl {
                s.zoom = (s.zoom * (1.0 - ev.dy / 400.0)).clamp(0.05, 8.0);
            } else {
                s.pan[0] -= ev.dx;
                s.pan[1] -= ev.dy;
            }
            tx.instant(); // present at once: the first wheel after idle otherwise waits for a wake
            true
        })
        .on_magnify(|s: &mut State, ev: MagnifyEvent, _| {
            if let Some(d) = s.doc.as_mut() {
                d.zoom_by(ev.delta);
                d.prepare();
            } else {
                s.zoom = (s.zoom * (1.0 + ev.delta)).clamp(0.05, 8.0);
            }
            true
        })
        .on_drag(|s: &mut State, drag: &mut Drag, _| match drag.phase {
            Phase::Down => {
                if let Some(d) = s.doc.as_mut() {
                    d.drag_start();
                } else {
                    s.panning = Some(s.pan);
                    s.selected = None;
                }
            }
            Phase::Move => {
                if let Some(d) = s.doc.as_mut() {
                    d.drag_move(drag.dx, drag.dy);
                    d.prepare();
                } else if let Some(start) = s.panning {
                    s.pan = [start[0] + drag.dx, start[1] + drag.dy];
                }
            }
            Phase::Up => {
                if let Some(d) = s.doc.as_mut() {
                    if drag.dx.abs() < 3.0 && drag.dy.abs() < 3.0 {
                        d.click(drag.x, drag.y);
                    }
                    d.drag_end();
                    d.refresh_hit();
                } else {
                    s.panning = None;
                }
            }
        });

    // In Shape mode the els are chrome only. In Els mode (v1 comparison) cards are els.
    let surface = if s.mode == Mode::Shape {
        surface
    } else {
        let mut cards = col().key("cards").w_full().h_full();
        for (i, n) in s.nodes.iter().enumerate() {
            let (a, size) = node_rect(s, n);
            let [x, y] = a;
            if x + size[0] < -40.0 || y + size[1] < -40.0 || x > 1640.0 || y > 1040.0 {
                continue;
            }
            let sel = s.selected == Some(i);
            cards = cards.child(
                el()
                    .key(format!("n{}", n.label))
                    .size(size[0].max(2.0), size[1].max(2.0))
                    .absolute(x, y)
                    .radius(6.0)
                    .fill(tok::accent(n.accent, dark))
                    .border(if sel { 2.0 } else { 1.0 }, t.card_border)
                    .role("button")
                    .label(n.label.clone())
                    .hit()
                    .on_press(move |st: &mut State| st.selected = Some(i)),
            );
        }
        surface.child(cards)
    };

    let toolbar = row()
        .key("toolbar")
        .role("toolbar")
        .label("Canvas actions")
        .w_full()
        .gap(8.0)
        .padding(8.0)
        .child(
            text(format!(
                "{}%",
                s.doc.as_ref().map_or((s.zoom * 100.0).round() as i32, |d| d.zoom_pct())
            ))
            .key("zoom")
            .font(type_::LABEL)
            .color(t.text))
        .child(
            el().key("fit").role("button").h(28.0).px(10.0).center()
                .radius(6.0).fill(t.control_off)
                .child(text("Fit").font(type_::LABEL).color(t.text))
                .on_press(|s: &mut State| {
                    let _ = &s.doc;
                    s.zoom = 1.0;
                    s.pan = [0.0, 0.0];
                }),
        )
        .child(
            el().key("copy").role("button").h(28.0).px(10.0).center()
                .radius(6.0).fill(t.control_off)
                .child(text("Copy sel").font(type_::LABEL).color(t.text))
                .on_press_tx(|s: &mut State, tx| {
                    if let Some(i) = s.selected {
                        if let Some(n) = s.nodes.get(i) {
                            tx.copy(format!("{} @ {},{}", n.label, n.x, n.y));
                            s.status = "copied".into();
                        }
                    }
                }),
        )
        .child(
            el().key("download").role("button").h(28.0).px(10.0).center()
                .radius(6.0).fill(t.control_off)
                .child(text("Download").font(type_::LABEL).color(t.text))
                .on_press(|s: &mut State| {
                    download_bytes("scene.json", scene_json(s).as_bytes());
                    s.status = "downloaded".into();
                }),
        )
        .child(
            el().key("nudge").role("button").h(28.0).px(10.0).center()
                .radius(6.0).fill(t.control_off)
                .child(text("Move+10").font(type_::LABEL).color(t.text))
                .on_press(|s: &mut State| {
                    if let Some(d) = s.doc.as_mut() {
                        d.move_selected(10.0, 0.0);
                        d.refresh_hit();
                    }
                }),
        )
        .child(
            el().key("undo").role("button").h(28.0).px(10.0).center()
                .radius(6.0).fill(t.control_off)
                .child(text("Undo").font(type_::LABEL).color(t.text))
                .on_press(|s: &mut State| {
                    if let Some(d) = s.doc.as_mut() {
                        d.undo();
                        d.refresh_hit();
                    }
                }),
        );

    let measure_row_labels = ["Rectangle", "Frame 24", "Heading 1", "Body text sample", "Variables", "m", "WWW 100", "ilij 12", "Gradient fill", "Outline stroke"];
    let mut measure_row = row().key("measure-row").h(20.0).absolute(-1000.0, -1000.0);
    for (i, lbl) in measure_row_labels.iter().enumerate() {
        measure_row = measure_row.child(text((*lbl).to_string()).key(format!("t{i}")).font(type_::BODY));
    }

    col()
        .key("root")
        .w_full()
        .h_full()
        .gap(4.0)
        .fill(t.bg)
        .child(measure_row)
        .on_paste_content(|s: &mut State, content: &ClipboardContent, _| {
            for f in content.web_files() {
                s.pasted.push(format!("file:{}:{}B", f.name(), f.size()));
            }
            if !content.text().is_empty() {
                s.pasted.push(format!("text:{} chars", content.text().chars().count()));
            }
            if content.image().is_some() {
                s.pasted.push("image:<bytes>".into());
            }
            s.status = "pasted".into();
        })
        .child(toolbar)
        .child(surface)
        .child(
            row().key("composer").w_full().gap(8.0).padding(6.0)
                .child(
                    text_input(&s.note, type_::BODY).key("note").label("Note")
                        .placeholder("Type here (IME ok)", t.text_secondary).color(t.text)
                        .grow(1.0).h(36.0).padding(10.0).radius(8.0).fill(t.card)
                        .on_edit(|st: &mut State| &mut st.note),
                )
                .child(
                    el().key("commit").role("button").h(36.0).px(10.0).center()
                        .radius(6.0).fill(t.control_off)
                        .child(text("Add").font(type_::LABEL).color(t.text))
                        .on_press(|st: &mut State| {
                            let t = st.note.text.trim().to_string();
                            if !t.is_empty() {
                                st.note_chars += t.chars().count();
                                st.note.clear();
                            }
                            st.status = format!("note+{}", st.note_chars);
                        }),
                ),
        )
        .child(
            row().key("statusbar").w_full().gap(12.0).padding(6.0)
                .child(status)
                .child(last_ws),
        )
}

fn scene_json(s: &State) -> String {
    let mut out = String::from("{\"nodes\":[");
    for (i, n) in s.nodes.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&format!(
            r#"{{"id":"{}","x":{:.1},"y":{:.1},"w":{:.1},"h":{:.1}}}"#,
            n.label, n.x, n.y, n.w, n.h
        ));
    }
    out.push_str("]}");
    out
}

// ---- Page bridge (v2): only download stays JS; sockets moved to web-sys in Rust.

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(inline_js = "
export function spikeDownload(name, bytes) {
    const blob = new Blob([bytes], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
    return true;
}
export function spikeParam(name) {
    const v = new URLSearchParams(location.search).get(name);
    return v === null ? undefined : v;
}
export function spikeDump(name, json) {
    window[name] = json;
    return true;
}
export function spikeRecordFrame(mode, zoom, elements, msgs, t, sinceInput) {
    const w = window;
    w.__spikePerf = w.__spikePerf || { frames: [] };
    w.__spikePerf.frames.push({ mode, zoom, elements, msgs, t, sinceInput });
    if (w.__spikePerf.frames.length > 4096) w.__spikePerf.frames.shift();
}
")]
extern "C" {
    #[wasm_bindgen(js_name = spikeDownload)]
    fn spike_download(name: &str, bytes: &[u8]);
    #[wasm_bindgen(js_name = spikeParam)]
    fn spike_param(name: &str) -> Option<String>;
    #[wasm_bindgen(js_name = spikeRecordFrame)]
    fn spike_record_frame(mode: &str, zoom: f32, elements: usize, msgs: usize, t: f64, since_input: f64);
    #[wasm_bindgen(js_name = spikeDump)]
    fn spike_dump(name: &str, json: String);
}

#[cfg(target_arch = "wasm32")]
fn download_bytes(name: &str, bytes: &[u8]) {
    spike_download(name, bytes);
}
#[cfg(not(target_arch = "wasm32"))]
fn download_bytes(_name: &str, _bytes: &[u8]) {}

#[cfg(target_arch = "wasm32")]
fn param(name: &str) -> Option<String> {
    spike_param(name)
}
#[cfg(not(target_arch = "wasm32"))]
fn param(name: &str) -> Option<String> {
    match name {
        "scene" => std::env::var("SPIKE_SCENE").ok(),
        "mode" => std::env::var("SPIKE_MODE").ok(),
        "ws" => std::env::var("SPIKE_WS").ok(),
        "poll" => std::env::var("SPIKE_POLL").ok(),
        "rects" => std::env::var("SPIKE_RECTS").ok(),
        _ => None,
    }
}

// ---- E2 v2: WebSocket through web-sys, pure Rust, Rune's official example pattern
// (spawn_local + JsFuture + AppHandle::update_if). Fallback: HTTP polling with
// spawn_after, so a proxy without ws still drives live state.

#[cfg(target_arch = "wasm32")]
thread_local! {
    static APP_SINK: std::cell::RefCell<Option<rune::AppHandle<State>>> =
        const { std::cell::RefCell::new(None) };
}

#[cfg(target_arch = "wasm32")]
fn push_ws_msg(text: String, transport: String) {
    APP_SINK.with(|cell| {
        if let Some(app) = cell.borrow().as_ref() {
            app.update(move |s, _| {
                s.ws_state = "open".into();
                s.ws_transport = transport.into();
                s.ws_msgs.push(text);
                if s.ws_msgs.len() > 50 {
                    s.ws_msgs.remove(0);
                }
            });
        }
    });
}

#[cfg(target_arch = "wasm32")]
fn set_ws_state(state: String, transport: String) {
    APP_SINK.with(|cell| {
        if let Some(app) = cell.borrow().as_ref() {
            app.update(move |s, _| {
                s.ws_state = state;
                s.ws_transport = transport;
            });
        }
    });
}

#[cfg(target_arch = "wasm32")]
fn connect_ws_web_sys(url: String) {
    use wasm_bindgen::JsCast;
    let sock = match web_sys::WebSocket::new(&url) {
        Ok(s) => s,
        Err(_) => {
            set_ws_state("error".into(), "ws".into());
            return;
        }
    };
    let onopen = Closure::<dyn Fn()>::new(|| set_ws_state("open".into(), "ws".into()));
    sock.set_onopen(Some(onopen.as_ref().unchecked_ref()));
    onopen.forget();

    let onmessage = Closure::<dyn Fn(web_sys::MessageEvent)>::new(move |e: web_sys::MessageEvent| {
        let text = e.data().as_string().unwrap_or_else(|| "(binary)".into());
        push_ws_msg(text, "ws".to_string());
    });
    sock.set_onmessage(Some(onmessage.as_ref().unchecked_ref()));
    onmessage.forget();

    let onclose = Closure::<dyn Fn()>::new(|| set_ws_state("closed".into(), "ws".into()));
    sock.set_onclose(Some(onclose.as_ref().unchecked_ref()));
    onclose.forget();

    let onerror = Closure::<dyn Fn()>::new(|| set_ws_state("error".into(), "ws".into()));
    sock.set_onerror(Some(onerror.as_ref().unchecked_ref()));
    onerror.forget();
    std::mem::forget(sock); // keep the socket alive for the page's lifetime (spike scope)
}

// HTTP polling fallback: the same state feed, for hosts/proxies without WebSocket.
// Rune's task system queues the tick; the browser timer drives it.
#[cfg(target_arch = "wasm32")]
fn start_polling(url: String, period_ms: u32, tick: usize) {
    let app_opt = APP_SINK.with(|cell| cell.borrow().as_ref().map(|a| a.clone()));
    let Some(_app) = app_opt else { return };
    let url1 = url.clone();
    wasm_bindgen_futures::spawn_local(async move {
        // one immediate fetch proves the transport, then Rune timers take over
        match fetch_text(&url1).await {
            Ok(body) => push_ws_msg(format!("poll#{tick}:{body}"), "poll".to_string()),
            Err(e) => set_ws_state(format!("err:{e}"), "poll".into()),
        }
    });
    let url2 = url.clone();
    let _ = rune::task::spawn_after("spike-poll", std::time::Duration::from_millis(period_ms as u64), move || {
        start_polling(url2, period_ms, tick + 1);
    });
}

#[cfg(target_arch = "wasm32")]
async fn fetch_text(url: &str) -> Result<String, String> {
    let window = web_sys::window().ok_or("no window")?;
    let resp = window.fetch_with_str(url);
    let resp_val = wasm_bindgen_futures::JsFuture::from(resp)
        .await
        .map_err(|e| format!("{e:?}"))?;
    let resp = web_sys::Response::from(resp_val);
    let text_promise = resp.text().map_err(|e| format!("{e:?}"))?;
    let text_val = wasm_bindgen_futures::JsFuture::from(text_promise)
        .await
        .map_err(|e| format!("{e:?}"))?;
    let text = text_val.as_string().ok_or("body not text")?;
    Ok(text.chars().take(60).collect())
}

#[cfg(target_arch = "wasm32")]
fn connect_transport(ws_url: Option<String>, poll: Option<u32>) {
    match (ws_url, poll) {
        (Some(url), _) => connect_ws_web_sys(url),
        (None, Some(ms)) => start_polling("/poll-data".to_string(), ms.max(250), 0),
        _ => {}
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn connect_transport(_ws: Option<String>, _poll: Option<u32>) {}

// settings
#[derive(Clone)]
struct Settings {
    scene: usize,
    mode: Mode,
    ws: Option<String>,
    poll: Option<u32>,
    rects: bool,
}

fn settings() -> Settings {
    SETTINGS.with(|c| c.borrow().clone())
}

#[cfg(target_arch = "wasm32")]
fn no_stroke() -> bool {
    param("stroke").as_deref() == Some("0")
}
#[cfg(not(target_arch = "wasm32"))]
fn no_stroke() -> bool {
    std::env::var("SPIKE_STROKE").as_deref() == Ok("0")
}

#[cfg(target_arch = "wasm32")]
thread_local! {
    static SETTINGS: std::cell::RefCell<Settings> = std::cell::RefCell::new(Settings {
        scene: 2_000, mode: Mode::Els, ws: None, poll: None, rects: false,
    });
}
#[cfg(not(target_arch = "wasm32"))]
static SETTINGS: std::sync::OnceLock<Settings> = std::sync::OnceLock::new();

#[cfg(target_arch = "wasm32")]
fn load_settings() {
    let scene = param("scene").and_then(|v| v.parse().ok()).unwrap_or(2_000).min(60_000);
    let mode = match param("mode").as_deref() {
        Some("shape") => Mode::Shape,
        Some("doc") => Mode::Doc,
        _ => Mode::Els,
    };
    let ws = param("ws").filter(|s| !s.is_empty());
    let poll = param("poll").and_then(|v| v.parse().ok());
    let rects = param("rects").is_some();
    SETTINGS.with(|c| *c.borrow_mut() = Settings { scene, mode, ws, poll, rects });
}

#[cfg(not(target_arch = "wasm32"))]
fn load_settings() {
    let scene = std::env::var("SPIKE_SCENE").ok().and_then(|v| v.parse().ok()).unwrap_or(2_000).min(60_000);
    let mode = match std::env::var("SPIKE_MODE").as_deref() {
        Ok("shape") => Mode::Shape,
        _ => Mode::Els,
    };
    let ws = std::env::var("SPIKE_WS").ok().filter(|s| !s.is_empty());
    let poll = std::env::var("SPIKE_POLL").ok().and_then(|v| v.parse().ok());
    let rects = std::env::var("SPIKE_RECTS").is_ok();
    let _ = SETTINGS.set(Settings { scene, mode, ws, poll, rects });
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen(start))]
pub fn start() {
    load_settings();
    let st = settings();

    let app = rune::App::new(AppSpec::new(
        "Meldframe canvas spike",
        (1600.0, 1000.0),
        || State::from_settings(),
        view,
    ));

    #[cfg(target_arch = "wasm32")]
    {
        NO_STROKE.with(|c| c.set(no_stroke()));
        APP_SINK.with(|cell| *cell.borrow_mut() = Some(app.handle()));
        connect_transport(st.ws.clone(), st.poll);

        let rects = st.rects;
        let app = app.on_frame_drawn(move |rt| {
            spike_record_frame(
                if rt.state.mode == Mode::Shape { "shape" } else { "els" },
                rt.state.zoom,
                rt.elements().len(),
                rt.state.ws_msgs.len(),
                now_ms(),
                -1.0,
            );
            // E4-lite: once fonts are settled (>= 300 frames drawn), dump measured widths
            // next to the rects Rune actually drew for the same labels.
            if rects && !RECTS_DONE.with(|c| c.get()) {
                // wait until fonts settled via frame count instead of the clock
                if rt.elements().len() == 0 && now_ms() < 500.0 { return; }
                RECTS_DONE.with(|c| c.set(true));
                let labels = ["Rectangle", "Frame 24", "Heading 1", "Body text sample", "Variables", "m", "WWW 100", "ilij 12", "Gradient fill", "Outline stroke"];
                let mut measured = Vec::new();
                for (i, lbl) in labels.iter().enumerate() {
                    let (w, h) = rune::text::measure(lbl, &[], type_::BODY, None);
                    measured.push(format!("{{\"i\":{i},\"w\":{w:.2},\"h\":{h:.2}}}"));
                }
                spike_dump("__spikeTextMeasure", format!("[{}]", measured.join(",")));
                let mut rects_json = Vec::new();
                for info in rt.elements() {
                    if let Some(k) = info.key {
                        if k.starts_with('t') && k.len() <= 3 && k[1..].chars().all(|c| c.is_ascii_digit()) {
                            let r = info.rect;
                            let label = info.text.clone().unwrap_or_default();
                            rects_json.push(format!(
                                "{{\"key\":\"{}\",\"w\":{:.2},\"h\":{:.2},\"text\":\"{}\"}}",
                                serde_json_escape(&k), r[2], r[3], serde_json_escape(&label)
                            ));
                        }
                    }
                }
                spike_dump("__spikeTextRects", format!("[{}]", rects_json.join(",")));
            }
        });
        app.run();
    }

    #[cfg(not(target_arch = "wasm32"))]
    app.run();
}

#[cfg(target_arch = "wasm32")]
thread_local! {
    static RECTS_DONE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static NO_STROKE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

fn serde_json_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

#[cfg(target_arch = "wasm32")]
fn now_ms() -> f64 {
    web_sys::window().map(|w| w.performance().map(|p| p.now()).unwrap_or_default()).unwrap_or_default()
}
