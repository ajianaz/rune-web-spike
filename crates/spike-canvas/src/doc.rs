//! The meldframe app layer driving the Rune canvas: an `App` built from a generated
//! document, its `scene()` painted as one `Shape`, actions dispatched from Rune
//! handlers, and hit testing through `HitIndex` — no wasm JSON bridge anywhere.

use meldframe_app::{Action, App};
use meldframe_protocol::{Node};
use meldframe_render::HitIndex;
use serde_json::json;

pub struct DocState {
    app: App,
    hit: HitIndex<'static>,
    hit_dirty: bool,
    quads_dirty: bool,
    quads_cache: Vec<([f32; 2], [f32; 2], u32)>,
    camera: [f32; 2],
    zoom: f32,
    drag: Option<[f32; 2]>,
    status: String,
}

const NODE: f64 = 90.0;
const GAP: f64 = 26.0;
const PER_ROW: usize = 40;

fn gen_doc(n: usize) -> Vec<Node> {
    (0..n)
        .map(|i| {
            let gx = (i % PER_ROW) as f64;
            let gy = (i / PER_ROW) as f64;
            // build through serde so every defaulted field takes its default
            serde_json::from_value::<Node>(json!({
                "id": format!("n{i}"),
                "name": format!("node-{i}"),
                "type": "frame",
                "x": 40.0 + gx * (NODE + GAP),
                "y": 40.0 + gy * (NODE + GAP),
                "w": NODE,
                "h": NODE * 0.6,
                "fill": "#3573f0",
            }))
            .expect("node json")
        })
        .collect()
}

impl DocState {
    pub fn new(n: usize) -> Self {
        let nodes = gen_doc(n);
        // session nonce: fixed for the spike (a real shell picks a random one per load)
        let app = App::new("agent:spike", "spike", 0x55511CE, nodes, 0).expect("doc loads");
        let scene = app.scene();
        let hit = HitIndex::from_boxes(&scene);
        Self {
            app,
            hit,
            hit_dirty: false,
            quads_dirty: true,
            quads_cache: Vec::new(),
            camera: [0.0, 0.0],
            zoom: 1.0,
            drag: None,
            status: format!("doc ready: {} nodes", n),
        }
    }

    pub fn nodes(&self) -> usize {
        self.app.nodes().len()
    }

    pub fn status(&self) -> &str {
        &self.status
    }

    pub fn zoom_pct(&self) -> i32 {
        (self.zoom * 100.0).round() as i32
    }

    pub fn selected(&self) -> Option<String> {
        self.app.state().selection.first().cloned()
    }

    fn world(&self, x: f32, y: f32) -> (f64, f64) {
        (
            ((x - self.camera[0]) / self.zoom) as f64,
            ((y - self.camera[1]) / self.zoom) as f64,
        )
    }

    fn screen(&self, x: f64, y: f64) -> [f32; 2] {
        [(x as f32) * self.zoom + self.camera[0], (y as f32) * self.zoom + self.camera[1]]
    }

    pub fn pan_by(&mut self, dx: f32, dy: f32) {
        self.camera[0] -= dx;
        self.camera[1] -= dy;
        self.quads_dirty = true;
    }

    pub fn zoom_by(&mut self, delta: f32) {
        self.zoom = (self.zoom * (1.0 + delta)).clamp(0.05, 8.0);
        self.quads_dirty = true;
    }

    pub fn drag_start(&mut self) {
        self.drag = Some(self.camera);
    }

    pub fn drag_move(&mut self, dx: f32, dy: f32) {
        if let Some(start) = self.drag {
            self.camera = [start[0] + dx, start[1] + dy];
        }
    }

    pub fn drag_end(&mut self) {
        self.drag = None;
    }

    /// Hit-test through the app layer's own `HitIndex`, then select via a real Action.
    pub fn click(&mut self, x: f32, y: f32) {
        let (wx, wy) = self.world(x, y);
        let id = self.hit.front_most(wx, wy).map(str::to_owned);
        match id {
            Some(id) => {
                let effects = self.app.dispatch(Action::Select { ids: vec![id.clone()] });
                self.status = format!("selected {id} ({} effects)", effects.len());
                self.hit_dirty = true;
                self.quads_dirty = true;
            }
            None => {
                let effects = self.app.dispatch(Action::ClearSelection {});
                self.status = format!("empty space ({} effects)", effects.len());
            }
        }
    }

    /// Drag the selected node through a real move Action (the editor's own intent path).
    /// Move every selected node by `(dx, dy)` screen points through the app's own multi-move.
    pub fn move_selected(&mut self, dx: f32, dy: f32) {
        if self.selected().is_none() {
            return;
        }
        let effects = self.app.dispatch(Action::MoveBy {
            dx: f64::from(dx) / f64::from(self.zoom),
            dy: f64::from(dy) / f64::from(self.zoom),
        });
        self.status = format!("moved ({} effects)", effects.len());
        self.hit_dirty = true;
        self.quads_dirty = true;
    }

    pub fn undo(&mut self) {
        let effects = self.app.dispatch(Action::Undo {});
        self.status = format!("undo ({} effects)", effects.len());
        self.hit_dirty = true;
        self.quads_dirty = true;
    }

    pub fn refresh_hit(&mut self) {
        if self.hit_dirty {
            let scene = self.app.scene();
            self.hit = HitIndex::from_boxes(&scene);
            self.hit_dirty = false;
            self.cache_quads(&scene);
            self.quads_dirty = false;
        }
    }

    /// Rebuild the paint cache without touching the hit index (camera moves only).
    pub fn prepare(&mut self) {
        if self.quads_cache.is_empty() || self.quads_dirty {
            let scene = self.app.scene();
            self.cache_quads(&scene);
            self.quads_dirty = false;
        }
    }

    fn cache_quads(&mut self, scene: &[meldframe_render::PaintedBox]) {
        let collected: Vec<_> = scene
            .iter()
            .map(|b| {
                let a = self.screen(b.x, b.y);
                let e = self.screen(b.x + b.w, b.y + b.h);
                let size = [e[0] - a[0], e[1] - a[1]];
                (a, size, b.fill.unwrap_or(0x888888))
            })
            .collect();
        self.quads_cache = collected;
    }

    /// The paint cache (rebuilt by `refresh_hit`/`prepare`; immutable for the view).
    pub fn quads(&self) -> &[( [f32; 2], [f32; 2], u32 )] {
        &self.quads_cache
    }

    pub fn scene_len(&self) -> usize {
        self.app.scene().len()
    }
}


