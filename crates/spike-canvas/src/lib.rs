//! A Meldframe-like canvas editor surface on Rune's web target: pan and zoom over a node
//! scene (wheel, pinch, drag), the node cards as keyed elements over a `canvas(Shape)`
//! underlay, an echo socket proving `AppHandle::update` from page JavaScript, paste/copy/
//! download, and frame counters for the perf comparison.
//!
//! Query params (web): `?scene=N` sizes the scene (default 2000, cap 60000), `?ws=URL`
//! connects a WebSocket (echo server is fine). Exit criteria and results:
//! `docs/spikes/rune-web-spike.md` in the meldframe repo.

#![forbid(unsafe_code)]

use rune::{MagnifyEvent, WheelEvent};
use rune::tok::{self, type_};
use rune::{AppSpec, ClipboardContent, Cx, Drag, El, Phase, Shape, canvas, col, el, row, text};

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

struct State {
    nodes: Vec<Node>,
    pan: [f32; 2],
    zoom: f32,
    panning: Option<[f32; 2]>,
    selected: Option<usize>,
    ws_state: String,
    ws_msgs: Vec<String>,
    pasted: Vec<String>,
    status: String,
}

impl State {
    fn with(scene_n: usize, ws_url: Option<String>) -> Self {
        Self {
            nodes: scene(scene_n),
            pan: [0.0, 0.0],
            zoom: 1.0,
            panning: None,
            selected: None,
            ws_state: if ws_url.is_some() { "connecting".into() } else { "off".into() },
            ws_msgs: Vec::new(),
            pasted: Vec::new(),
            status: "ready".into(),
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

fn world_to_screen(s: &State, p: [f32; 2]) -> [f32; 2] {
    [p[0] * s.zoom + s.pan[0], p[1] * s.zoom + s.pan[1]]
}

fn scene_shape(s: &State) -> Shape {
    let grid = rune::Color { r: 0.16, g: 0.17, b: 0.19, a: 1.0 };
    let mut shape = Shape::new();
    let step = 64.0_f32;
    let [tx, ty] = s.pan;
    let z = s.zoom;
    let left = (-tx / z).floor() * step - step;
    let top = (-ty / z).floor() * step - step;
    let right = left + 1600.0 / z + 2.0 * step;
    let bottom = top + 1000.0 / z + 2.0 * step;
    let mut x = left;
    while x <= right {
        shape = shape.line(
            world_to_screen(s, [x, top]),
            world_to_screen(s, [x, bottom]),
            1.0,
            rune::LineCap::Butt,
            grid,
        );
        x += step;
    }
    let mut y = top;
    while y <= bottom {
        shape = shape.line(
            world_to_screen(s, [left, y]),
            world_to_screen(s, [right, y]),
            1.0,
            rune::LineCap::Butt,
            grid,
        );
        y += step;
    }
    if let Some(i) = s.selected {
        if let Some(n) = s.nodes.get(i) {
            let a = world_to_screen(s, [n.x, n.y]);
            let b = world_to_screen(s, [n.x + n.w, n.y + n.h]);
            shape = shape.stroke(
                vec![a, [b[0], a[1]], b, [a[0], b[1]], a],
                (2.0 / z).max(1.0),
                tok::accent(n.accent, true),
            );
        }
    }
    shape
}

fn view(s: &State, cx: &mut Cx<State>) -> El {
    let dark = cx.system_dark();
    let t = tok::theme(dark);

    let status = text(format!(
        "ws:{} msgs:{} pasted:{} sel:{} {}",
        s.ws_state,
        s.ws_msgs.len(),
        s.pasted.len(),
        s.selected.map(|i| i.to_string()).unwrap_or_else(|| "-".into()),
        s.status,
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

    let surface = canvas(scene_shape(s))
        .key("surface")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .role("application")
        .label("Meldframe canvas")
        .hit()
        .on_wheel(|s: &mut State, ev: WheelEvent, _| {
            if ev.mods.ctrl {
                s.zoom = (s.zoom * (1.0 - ev.dy / 400.0)).clamp(0.05, 8.0);
            } else {
                s.pan[0] -= ev.dx;
                s.pan[1] -= ev.dy;
            }
            true
        })
        .on_magnify(|s: &mut State, ev: MagnifyEvent, _| {
            s.zoom = (s.zoom * (1.0 + ev.delta)).clamp(0.05, 8.0);
            true
        })
        .on_drag(|s: &mut State, drag: &mut Drag, _| match drag.phase {
            Phase::Down => {
                s.panning = Some(s.pan);
                s.selected = None;
            }
            Phase::Move => {
                if let Some(start) = s.panning {
                    s.pan = [start[0] + drag.dx, start[1] + drag.dy];
                }
            }
            Phase::Up => s.panning = None,
        });

    // node cards as keyed absolute els (culled to the viewport); the driver diffs keys
    let mut cards = col().key("cards").w_full().h_full();
    for (i, n) in s.nodes.iter().enumerate() {
        let [x, y] = world_to_screen(s, [n.x, n.y]);
        let w = n.w * s.zoom;
        let h = n.h * s.zoom;
        if x + w < -40.0 || y + h < -40.0 || x > 1640.0 || y > 1040.0 {
            continue;
        }
        let sel = s.selected == Some(i);
        cards = cards.child(
            el()
                .key(format!("n{}", n.label))
                .size(w.max(2.0), h.max(2.0))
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
    let surface = surface.child(cards);

    let toolbar = row()
        .key("toolbar")
        .role("toolbar")
        .label("Canvas actions")
        .w_full()
        .gap(8.0)
        .padding(8.0)
        .child(
            text(format!("{}%", (s.zoom * 100.0).round() as i32))
                .key("zoom")
                .font(type_::LABEL)
                .color(t.text),
        )
        .child(
            el().key("fit").role("button").h(28.0).px(10.0).center()
                .radius(6.0).fill(t.control_off)
                .child(text("Fit").font(type_::LABEL).color(t.text))
                .on_press(|s: &mut State| { s.zoom = 1.0; s.pan = [0.0, 0.0]; }),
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
                    // E5: Tx::save_file is unsupported on wasm32; the JS bridge does it
                    download_bytes("scene.json", scene_json(s).as_bytes());
                    s.status = "downloaded".into();
                }),
        )
        .child(
            el().key("docs").role("button").h(28.0).px(10.0).center()
                .radius(6.0).fill(t.control_off)
                .child(text("Docs").font(type_::LABEL).color(t.text))
                .on_press(|_: &mut State| { rune::web::open_url("https://github.com/anomalyco/rune").ok(); }),
        );

    col()
        .key("root")
        .w_full()
        .h_full()
        .gap(4.0)
        .fill(t.bg)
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

// ---- Page-JavaScript bridge. The spike's report counts this glue: one extern block.

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(inline_js = "
export function spikeParam(name) {
    const v = new URLSearchParams(location.search).get(name);
    return v === null ? undefined : v;
}
export function spikeWsOpen(url, onOpen, onMsg, onState) {
    try {
        const sock = new WebSocket(url);
        window.__spikeWs = sock;
        sock.onopen = () => onOpen();
        sock.onmessage = (e) => onMsg(String(e.data));
        sock.onclose = () => onState('closed');
        sock.onerror = () => onState('error');
        return true;
    } catch (e) { onState('error'); return false; }
}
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
export function spikeRecordFrame(zoom, elements, msgs) {
    const w = window;
    w.__spikePerf = w.__spikePerf || { frames: [] };
    w.__spikePerf.frames.push({ zoom, elements, msgs, t: performance.now() });
    if (w.__spikePerf.frames.length > 4096) w.__spikePerf.frames.shift();
}
")]
extern "C" {
    #[wasm_bindgen(js_name = spikeParam)]
    fn spike_param(name: &str) -> Option<String>;
    #[wasm_bindgen(js_name = spikeWsOpen)]
    fn spike_ws_open(url: &str, on_open: JsValue, on_msg: JsValue, on_state: JsValue);
    #[wasm_bindgen(js_name = spikeDownload)]
    fn spike_download(name: &str, bytes: &[u8]);
    #[wasm_bindgen(js_name = spikeRecordFrame)]
    fn spike_record_frame(zoom: f32, elements: usize, msgs: usize);
}

#[cfg(target_arch = "wasm32")]
thread_local! {
    static APP_SINK: std::cell::RefCell<Option<rune::AppHandle<State>>> =
        const { std::cell::RefCell::new(None) };
}

#[cfg(target_arch = "wasm32")]
fn connect_ws(url: String) {
    let on_open = Closure::wrap(Box::new(move || {
        APP_SINK.with(|cell| {
            if let Some(app) = cell.borrow().as_ref() {
                app.update(|s, _| s.ws_state = "open".into());
            }
        });
    }) as Box<dyn Fn()>)
    .into_js_value();
    let on_msg = Closure::wrap(Box::new(move |v: JsValue| {
        let mut text = v.as_string().unwrap_or_default();
        if text.is_empty() {
            text = "(empty)".into();
        }
        APP_SINK.with(|cell| {
            if let Some(app) = cell.borrow().as_ref() {
                app.update(move |s, _| {
                    s.ws_msgs.push(text);
                    if s.ws_msgs.len() > 50 {
                        s.ws_msgs.remove(0);
                    }
                });
            }
        });
    }) as Box<dyn Fn(JsValue)>)
    .into_js_value();
    let on_state = Closure::wrap(Box::new(move |v: JsValue| {
        let st = v.as_string().unwrap_or_else(|| "closed".into());
        APP_SINK.with(|cell| {
            if let Some(app) = cell.borrow().as_ref() {
                app.update(move |s, _| s.ws_state = st);
            }
        });
    }) as Box<dyn Fn(JsValue)>)
    .into_js_value();
    spike_ws_open(&url, on_open, on_msg, on_state);
}

#[cfg(target_arch = "wasm32")]
fn download_bytes(name: &str, bytes: &[u8]) {
    spike_download(name, bytes);
}
#[cfg(not(target_arch = "wasm32"))]
fn download_bytes(_name: &str, _bytes: &[u8]) {}

// settings read once, before the app starts
fn settings() -> (usize, Option<String>) {
    #[cfg(target_arch = "wasm32")]
    {
        let scene = spike_param("scene").and_then(|v| v.parse::<usize>().ok());
        let ws = spike_param("ws");
        (scene.unwrap_or(2_000).min(60_000), ws)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let scene = std::env::var("SPIKE_SCENE").ok().and_then(|v| v.parse().ok());
        let ws = std::env::var("SPIKE_WS").ok();
        (scene.unwrap_or(2_000).min(60_000), ws)
    }
}

fn init_state() -> State {
    let (n, ws) = settings();
    State::with(n, ws)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen(start))]
pub fn start() {
    let (_n, ws_url) = settings();

    let app = rune::App::new(AppSpec::new("Meldframe canvas spike", (1600.0, 1000.0), init_state, view));

    #[cfg(target_arch = "wasm32")]
    {
        APP_SINK.with(|cell| *cell.borrow_mut() = Some(app.handle()));
        if let Some(url) = ws_url {
            connect_ws(url);
        }
        let app = app.on_frame_drawn(|rt| {
            spike_record_frame(rt.state.zoom, rt.elements().len(), rt.state.ws_msgs.len());
        });
        app.run();
    }

    #[cfg(not(target_arch = "wasm32"))]
    app.run();
}
