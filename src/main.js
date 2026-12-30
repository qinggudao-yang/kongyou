import "./style.css";
import { mockAnswer, START_BUBBLE } from "./mock.js";
import { blowFrom, clearHold, currentRadius, holdBubble, initMotion, releaseBubble, rimPath, stepField, syncHome } from "./motion.js";

const viewport = document.getElementById("viewport");
const world = document.getElementById("world");
const linksSvg = document.getElementById("links");
const bubblesEl = document.getElementById("bubbles");
const dock = document.getElementById("dock");
const chipsEl = document.getElementById("chips");
const form = document.getElementById("ask-form");
const input = document.getElementById("ask-input");
const reader = document.getElementById("reader");
const readerAsk = document.getElementById("reader-ask");
const readerTitle = document.getElementById("reader-title");
const readerBody = document.getElementById("reader-body");
const readerClose = document.getElementById("reader-close");

const SVG_NS = "http://www.w3.org/2000/svg";
const MIN_SCALE = 0.18;
const MAX_SCALE = 4.2;

const state = {
  bubbles: [],
  links: [],
  context: [],
  selected: new Set(),
  camera: { x: 0, y: 0, scale: 1 },
  nextId: 1,
  asking: false,
};

function uid() {
  return `b${state.nextId++}`;
}

function bubbleById(id) {
  return state.bubbles.find((b) => b.id === id);
}

function excerpt(text) {
  return text.replace(/\s+/g, " ").slice(0, 36);
}

function screenToWorld(sx, sy) {
  const rect = viewport.getBoundingClientRect();
  const x = (sx - rect.left - rect.width / 2) / state.camera.scale + state.camera.x;
  const y = (sy - rect.top - rect.height / 2) / state.camera.scale + state.camera.y;
  return { x, y };
}

function applyCamera() {
  const rect = viewport.getBoundingClientRect();
  const { x, y, scale } = state.camera;
  world.style.transform = `translate(${rect.width / 2}px, ${rect.height / 2}px) scale(${scale}) translate(${-x}px, ${-y}px)`;
}

function addBubble(partial) {
  const bubble = {
    id: uid(),
    title: partial.title,
    body: partial.body,
    question: partial.question || "",
    x: partial.x,
    y: partial.y,
    r: partial.r || 118,
    kind: partial.kind || "answer",
    parents: partial.parents || [],
    pinned: false,
  };
  initMotion(bubble, state.bubbles.length);
  state.bubbles.push(bubble);
  return bubble;
}

function childrenOf(id) {
  return state.bubbles.filter((b) => b.parents.includes(id));
}

function chainOf(id) {
  const order = [];
  const seen = new Set();
  function walk(cur) {
    if (!cur || seen.has(cur)) return;
    seen.add(cur);
    const bubble = bubbleById(cur);
    if (!bubble) return;
    bubble.parents.forEach(walk);
    order.push(cur);
  }
  walk(id);
  return order;
}

function contextBubbles() {
  const ids = [];
  const seen = new Set();
  for (const item of state.context) {
    const list = item.mode === "chain" ? chainOf(item.id) : [item.id];
    for (const id of list) {
      if (!seen.has(id) && bubbleById(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  }
  return ids.map(bubbleById);
}

function contextIds() {
  return new Set(contextBubbles().map((bubble) => bubble.id));
}

function overlaps(x, y, r, ignoreId) {
  return state.bubbles.some((b) => {
    if (b.id === ignoreId) return false;
    const dx = b.x - x;
    const dy = b.y - y;
    return Math.hypot(dx, dy) < b.r + r + 28;
  });
}

function viewPads() {
  const rect = viewport.getBoundingClientRect();
  const dockTop = dock.getBoundingClientRect().top;
  const narrow = rect.width < 720;
  return {
    rect,
    dockTop,
    padX: narrow ? 22 : 88,
    padTop: narrow ? 108 : 86,
    padBottom: rect.height - dockTop + (narrow ? 10 : 20),
    edgeX: narrow ? 10 : 16,
    edgeTop: narrow ? 96 : 64,
  };
}

function inSafeView(x, y, r) {
  const { rect, dockTop, edgeX, edgeTop } = viewPads();
  const screenR = r * state.camera.scale;
  const sx = (x - state.camera.x) * state.camera.scale + rect.width / 2;
  const sy = (y - state.camera.y) * state.camera.scale + rect.height / 2;
  return sx > screenR + edgeX && sx < rect.width - screenR - edgeX && sy > screenR + edgeTop && sy < dockTop - screenR - 12;
}

function contentNodes() {
  return state.bubbles.filter((bubble) => bubble.kind !== "ambient");
}

function contentClipped() {
  return contentNodes().some((bubble) => {
    const radius = currentRadius(bubble);
    return !inSafeView(bubble.x, bubble.y, radius);
  });
}

let settleTimer = 0;

function settleContentView() {
  if (drag || pan || pinch || !reader.hidden) {
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settleContentView, 240);
    return;
  }
  if (!contentClipped()) return;
  fitNodes(contentNodes());
  applyCamera();
}

function scheduleContentView(delay = 180) {
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(settleContentView, delay);
}

function placeNear(sources, r) {
  const origin = sources[0] || { x: 80, y: -20 };
  const siblingCount = sources[0]?.id ? childrenOf(sources[0].id).length : 0;
  const angles =
    siblingCount > 0
      ? [1.15, -1.15, 1.55, -1.55, 0.75, -0.75, 2.1, -2.1]
      : [0.08, -0.42, 0.48, -0.85, 0.9, 1.3, -1.3, 3.14];
  let fallback = null;
  for (let ring = 1; ring < 12; ring++) {
    const dist = (origin.r || 100) + r + 156 + (ring - 1) * 36;
    for (const a of angles) {
      const x = origin.x + Math.cos(a) * dist;
      const y = origin.y + Math.sin(a) * dist;
      if (overlaps(x, y, r)) continue;
      if (inSafeView(x, y, r)) return { x, y };
      if (!fallback) fallback = { x, y };
    }
  }
  return fallback || { x: origin.x + 280, y: origin.y - 40 };
}

function fanChildren(parentId) {
  const parent = bubbleById(parentId);
  if (!parent) return;
  const kids = childrenOf(parentId);
  if (kids.length < 2 || kids.some((kid) => kid.pinned)) return;

  const grand = parent.parents.map(bubbleById).find(Boolean);
  const axis = grand ? Math.atan2(parent.y - grand.y, parent.x - grand.x) : 0;
  const spreads =
    kids.length === 2
      ? [-0.98, 0.98]
      : kids.map((_, i) => ((i / (kids.length - 1)) * 2 - 1) * 1.2);

  const moving = new Set(kids.map((kid) => kid.id));
  const placed = [];
  kids.forEach((kid, i) => {
    const gap = parent.r + kid.r + 148;
    let chosen = null;
    for (const extra of [0, 40, 84, 130]) {
      const angle = axis + spreads[i];
      const x = parent.x + Math.cos(angle) * (gap + extra);
      const y = parent.y + Math.sin(angle) * (gap + extra);
      const blocked = state.bubbles.some((other) => {
        if (moving.has(other.id)) return false;
        return Math.hypot(other.x - x, other.y - y) < other.r + kid.r + 28;
      });
      const clash = placed.some((other) => Math.hypot(other.x - x, other.y - y) < other.r + kid.r + 28);
      if (!blocked && !clash) {
        chosen = { x, y };
        break;
      }
    }
    if (!chosen) return;
    kid.x = chosen.x;
    kid.y = chosen.y;
    syncHome(kid);
    placed.push(kid);
  });
}

function refitClipped() {
  settleContentView();
}

function fitNodes(nodes) {
  if (!nodes.length) return;
  const { rect, padX, padTop, padBottom } = viewPads();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const radius = currentRadius(node);
    const x = node.x;
    const y = node.y;
    minX = Math.min(minX, (node.hx ?? node.x) - radius);
    minY = Math.min(minY, (node.hy ?? node.y) - radius);
    maxX = Math.max(maxX, (node.hx ?? node.x) + radius);
    maxY = Math.max(maxY, (node.hy ?? node.y) + radius);
    minX = Math.min(minX, x - radius);
    minY = Math.min(minY, y - radius);
    maxX = Math.max(maxX, x + radius);
    maxY = Math.max(maxY, y + radius);
  }
  const fit = Math.min(
    1,
    (rect.width - padX * 2) / Math.max(1, maxX - minX),
    (rect.height - padTop - padBottom) / Math.max(1, maxY - minY)
  );
  state.camera.scale = Math.max(MIN_SCALE, Math.min(state.camera.scale, fit));
  state.camera.x = (minX + maxX) / 2;
  state.camera.y = (minY + maxY) / 2 + (padBottom - padTop) / (2 * state.camera.scale);
}

function keepInView(bubble) {
  if (!reader.hidden) {
    window.setTimeout(() => keepInView(bubble), 240);
    return;
  }
  const ids = new Set([bubble.id, ...chainOf(bubble.id)]);
  for (const id of [...ids]) {
    childrenOf(id).forEach((child) => ids.add(child.id));
  }
  const nodes = [...ids].map(bubbleById).filter(Boolean);
  if (nodes.every((node) => inSafeView(node.x, node.y, node.r) && inSafeView(node.hx ?? node.x, node.hy ?? node.y, node.r))) return;

  const { rect, padX, padTop, padBottom } = viewPads();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const x = node.x;
    const y = node.y;
    minX = Math.min(minX, (node.hx ?? node.x) - node.r);
    minY = Math.min(minY, (node.hy ?? node.y) - node.r);
    maxX = Math.max(maxX, (node.hx ?? node.x) + node.r);
    maxY = Math.max(maxY, (node.hy ?? node.y) + node.r);
    minX = Math.min(minX, x - node.r);
    minY = Math.min(minY, y - node.r);
    maxX = Math.max(maxX, x + node.r);
    maxY = Math.max(maxY, y + node.r);
  }
  const fit = Math.min(
    1,
    (rect.width - padX * 2) / Math.max(1, maxX - minX),
    (rect.height - padTop - padBottom) / Math.max(1, maxY - minY)
  );
  state.camera.scale = Math.max(MIN_SCALE, Math.min(state.camera.scale, fit));
  state.camera.x = (minX + maxX) / 2;
  state.camera.y = (minY + maxY) / 2 + (padBottom - padTop) / (2 * state.camera.scale);
}

const drawnLinks = new Set();

function rimPoint(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy) || 1;
  return {
    x: from.x + (dx / dist) * currentRadius(from),
    y: from.y + (dy / dist) * currentRadius(from),
  };
}

function curveBetween(a, b) {
  const start = rimPoint(a, b);
  const end = rimPoint(b, a);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy) || 1;
  const bend = Math.min(46, dist * 0.18);
  const ox = (-dy / dist) * bend;
  const oy = (dx / dist) * bend;
  const c1x = start.x + dx * 0.35 + ox;
  const c1y = start.y + dy * 0.35 + oy;
  const c2x = end.x - dx * 0.35 + ox;
  const c2y = end.y - dy * 0.35 + oy;
  const midX = start.x * 0.125 + c1x * 0.375 + c2x * 0.375 + end.x * 0.125;
  const midY = start.y * 0.125 + c1y * 0.375 + c2y * 0.375 + end.y * 0.125;
  return {
    d: `M${start.x + 4000},${start.y + 4000} C${c1x + 4000},${c1y + 4000} ${c2x + 4000},${c2y + 4000} ${end.x + 4000},${end.y + 4000}`,
    midX: midX + 4000,
    midY: midY + 4000,
  };
}

function renderLinks() {
  linksSvg.replaceChildren();
  for (const link of state.links) {
    const a = bubbleById(link.from);
    const b = bubbleById(link.to);
    if (!a || !b) continue;
    const curve = curveBetween(a, b);
    const key = `${link.from}->${link.to}`;
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", curve.d);
    path.setAttribute("pathLength", "1");
    path.classList.add("link-path");
    if (!drawnLinks.has(key) && !drag) {
      path.classList.add("draw");
      drawnLinks.add(key);
    }
    linksSvg.appendChild(path);
    const dot = document.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", String(curve.midX));
    dot.setAttribute("cy", String(curve.midY));
    dot.setAttribute("r", "3.2");
    dot.classList.add("link-dot");
    linksSvg.appendChild(dot);
  }
}

function renderBubbles() {
  bubblesEl.replaceChildren();
  for (const bubble of state.bubbles) {
    const el = document.createElement("article");
    el.className = `bubble ${bubble.kind === "ambient" ? "ambient" : ""}`;
    el.dataset.id = bubble.id;
    const radius = currentRadius(bubble);
    el.style.width = `${radius * 2}px`;
    el.style.height = `${radius * 2}px`;
    el.style.left = `${bubble.x - radius}px`;
    el.style.top = `${bubble.y - radius}px`;
    if (state.selected.has(bubble.id)) el.classList.add("selected");
    if (contextIds().has(bubble.id)) el.classList.add("in-context");
    if ((bubble.swell ?? 1) < 0.96) el.classList.add("swelling");
    const rim = document.createElementNS(SVG_NS, "svg");
    rim.classList.add("bubble-rim");
    rim.setAttribute("viewBox", `0 0 ${radius * 2} ${radius * 2}`);
    rim.setAttribute("aria-hidden", "true");
    const defs = document.createElementNS(SVG_NS, "defs");
    const film = document.createElementNS(SVG_NS, "radialGradient");
    film.id = `film-${bubble.id}`;
    film.setAttribute("cx", "38%");
    film.setAttribute("cy", "32%");
    film.setAttribute("r", "72%");
    film.innerHTML = `<stop offset="0%" stop-color="rgba(255,255,255,0.94)"/><stop offset="42%" stop-color="rgba(255,253,248,0.38)"/><stop offset="78%" stop-color="rgba(186,220,230,0.22)"/><stop offset="100%" stop-color="rgba(120,176,196,0.34)"/>`;
    const shine = document.createElementNS(SVG_NS, "radialGradient");
    shine.id = `shine-${bubble.id}`;
    shine.innerHTML = `<stop offset="0%" stop-color="rgba(255,255,255,1)"/><stop offset="42%" stop-color="rgba(255,255,255,0.72)"/><stop offset="100%" stop-color="rgba(255,255,255,0)"/>`;
    const glint = document.createElementNS(SVG_NS, "radialGradient");
    glint.id = `glint-${bubble.id}`;
    glint.innerHTML = `<stop offset="0%" stop-color="rgba(255,255,255,1)"/><stop offset="70%" stop-color="rgba(255,255,255,0.35)"/><stop offset="100%" stop-color="rgba(255,255,255,0)"/>`;
    const clip = document.createElementNS(SVG_NS, "clipPath");
    clip.id = `clip-${bubble.id}`;
    const clipPath = document.createElementNS(SVG_NS, "path");
    clipPath.classList.add("rim-clip");
    clipPath.setAttribute("d", rimPath(bubble));
    clip.appendChild(clipPath);
    defs.append(film, shine, glint, clip);
    const fill = document.createElementNS(SVG_NS, "path");
    fill.classList.add("rim-fill");
    fill.setAttribute("d", rimPath(bubble));
    fill.setAttribute("fill", `url(#film-${bubble.id})`);
    const highlight = document.createElementNS(SVG_NS, "ellipse");
    highlight.classList.add("rim-shine");
    highlight.setAttribute("clip-path", `url(#clip-${bubble.id})`);
    highlight.setAttribute("fill", `url(#shine-${bubble.id})`);
    const spark = document.createElementNS(SVG_NS, "ellipse");
    spark.classList.add("rim-glint");
    spark.setAttribute("clip-path", `url(#clip-${bubble.id})`);
    spark.setAttribute("fill", `url(#glint-${bubble.id})`);
    const outer = document.createElementNS(SVG_NS, "path");
    outer.classList.add("rim-outer");
    outer.setAttribute("d", rimPath(bubble));
    const inner = document.createElementNS(SVG_NS, "path");
    inner.classList.add("rim-inner");
    inner.setAttribute("d", rimPath(bubble, Math.max(4, radius * 0.06)));
    rim.append(defs, fill, highlight, spark, outer, inner);
    placeShine(highlight, spark, radius);
    el.appendChild(rim);
    if (bubble.kind !== "ambient") {
      const mark = document.createElement("span");
      mark.className = "seal-mark";
      mark.textContent = bubble.title.replace(/[《》]/g, "").slice(0, 1);
      el.appendChild(mark);
    }
    const copy = document.createElement("div");
    copy.className = "bubble-copy";
    const title = document.createElement("h3");
    title.textContent = bubble.title;
    copy.appendChild(title);
    if (bubble.kind !== "ambient") {
      const p = document.createElement("p");
      p.textContent = excerpt(bubble.body);
      copy.appendChild(p);
    }
    el.appendChild(copy);
    if (contextIds().has(bubble.id)) {
      const tag = document.createElement("span");
      tag.className = "context-tag";
      tag.textContent = "上下文";
      el.appendChild(tag);
    }
    bubblesEl.appendChild(el);
  }
}

function renderChips() {
  chipsEl.replaceChildren();
  if (state.context.length) {
    const heading = document.createElement("span");
    heading.className = "chips-label";
    heading.textContent = "下一问带上";
    chipsEl.appendChild(heading);
  }
  for (const item of state.context) {
    const bubble = bubbleById(item.id);
    if (!bubble) continue;
    const chip = document.createElement("span");
    chip.className = `chip ${item.mode === "chain" ? "chain" : ""}`;
    const label =
      item.mode === "chain"
        ? `整条 · ${chainOf(item.id)
            .map((id) => bubbleById(id)?.title)
            .filter(Boolean)
            .join(" → ")}`
        : bubble.title;
    chip.append(label);
    const close = document.createElement("button");
    close.type = "button";
    close.setAttribute("aria-label", "去掉");
    close.textContent = "×";
    close.addEventListener("click", () => {
      state.context = state.context.filter((c) => !(c.id === item.id && c.mode === item.mode));
      renderChips();
      renderBubbles();
    });
    chip.appendChild(close);
    chipsEl.appendChild(chip);
  }
}

function render() {
  applyCamera();
  renderLinks();
  renderBubbles();
  renderChips();
}

let readingSnap = null;

function snapshotCanvas() {
  return {
    camera: { ...state.camera },
    bubbles: state.bubbles.map((bubble) => ({
      id: bubble.id,
      x: bubble.x,
      y: bubble.y,
      hx: bubble.hx,
      hy: bubble.hy,
      swell: bubble.swell,
      blowAge: bubble.blowAge,
      blowing: bubble.blowing,
      drifting: bubble.drifting,
    })),
  };
}

function restoreCanvas(snap) {
  if (!snap) return;
  state.camera = { ...snap.camera };
  for (const item of snap.bubbles) {
    const bubble = bubbleById(item.id);
    if (!bubble) continue;
    bubble.x = item.x;
    bubble.y = item.y;
    bubble.swell = item.swell;
    bubble.blowAge = item.blowAge;
    bubble.blowing = item.blowing;
    bubble.drifting = item.drifting;
    syncHome(bubble);
    bubble.hx = item.hx;
    bubble.hy = item.hy;
  }
}

function openReader(bubble) {
  readingSnap = snapshotCanvas();
  readerAsk.textContent = bubble.question ? `问：${bubble.question}` : "";
  readerTitle.textContent = bubble.title;
  readerBody.replaceChildren();
  bubble.body.split(/\n\n+/).forEach((para) => {
    const p = document.createElement("p");
    p.textContent = para;
    readerBody.appendChild(p);
  });
  readerBody.scrollTop = 0;
  reader.hidden = false;
  dock.hidden = true;
  readerClose.focus();
}

function closeReader() {
  if (reader.hidden) return;
  reader.hidden = true;
  dock.hidden = false;
  restoreCanvas(readingSnap);
  readingSnap = null;
  render();
}

function addContext(ids, mode) {
  for (const id of ids) {
    if (!bubbleById(id)) continue;
    if (state.context.some((c) => c.id === id && c.mode === mode)) continue;
    state.context.push({ id, mode });
  }
  renderChips();
}

function overDock(sx, sy) {
  const r = dock.getBoundingClientRect();
  const pad = 12;
  return sx >= r.left - pad && sx <= r.right + pad && sy >= r.top - pad && sy <= r.bottom + pad;
}

function bubbleOverlapsDock(id) {
  const el = bubblesEl.querySelector(`[data-id="${id}"]`);
  if (!el) return false;
  const bubble = el.getBoundingClientRect();
  const dockBox = dock.getBoundingClientRect();
  return bubble.left < dockBox.right && bubble.right > dockBox.left && bubble.top < dockBox.bottom && bubble.bottom > dockBox.top;
}

function dropReady(sx, sy, ids) {
  if (overDock(sx, sy)) return true;
  return ids.some((id) => bubbleOverlapsDock(id));
}

function markDropTarget(on) {
  dock.classList.toggle("hot", on);
  viewport.classList.toggle("dropping", on);
}

function setNextHint(id, on) {
  const kids = new Set(childrenOf(id).map((b) => b.id));
  bubblesEl.querySelectorAll(".bubble").forEach((el) => {
    el.classList.toggle("next-hint", on && kids.has(el.dataset.id));
  });
}

function seed() {
  addBubble({
    title: START_BUBBLE.title,
    body: START_BUBBLE.body,
    x: -220,
    y: -80,
    r: 132,
    kind: "start",
  });
  const ambients = [
    ["无声处", 260, -280, 78],
    ["环球剧场", 340, -20, 92],
    ["旧故事", -430, 160, 86],
    ["分流", -40, 210, 74],
    ["方言", -620, -40, 70],
    ["远处", 520, 240, 64],
  ];
  for (const [title, x, y, r] of ambients) {
    addBubble({
      title,
      body: title,
      x,
      y,
      r,
      kind: "ambient",
    });
  }
}

let pan = null;
let drag = null;
let pinch = null;
const activePointers = new Map();

function canvasUiTarget(target) {
  return Boolean(target?.closest?.(".dock, .reader"));
}

function abortCanvasGesture() {
  if (drag) {
    const current = drag;
    drag = null;
    setNextHint(current.id, false);
    for (const id of current.ids) {
      const bubble = bubbleById(id);
      if (!bubble) continue;
      bubble.x = current.origins[id].x;
      bubble.y = current.origins[id].y;
      clearHold(bubble);
    }
    render();
  }
  if (pan) {
    pan = null;
    viewport.classList.remove("panning");
  }
}

function startPinch() {
  const points = [...activePointers.values()];
  if (points.length < 2) return;
  const [a, b] = points;
  const midX = (a.x + b.x) / 2;
  const midY = (a.y + b.y) / 2;
  pinch = {
    startDist: Math.max(24, Math.hypot(a.x - b.x, a.y - b.y)),
    startScale: state.camera.scale,
    world: screenToWorld(midX, midY),
  };
}

function movePinch() {
  const points = [...activePointers.values()];
  if (!pinch || points.length < 2) return;
  const [a, b] = points;
  const dist = Math.max(24, Math.hypot(a.x - b.x, a.y - b.y));
  const midX = (a.x + b.x) / 2;
  const midY = (a.y + b.y) / 2;
  const rect = viewport.getBoundingClientRect();
  state.camera.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, pinch.startScale * (dist / pinch.startDist)));
  state.camera.x = pinch.world.x - (midX - rect.left - rect.width / 2) / state.camera.scale;
  state.camera.y = pinch.world.y - (midY - rect.top - rect.height / 2) / state.camera.scale;
  applyCamera();
}

function endPinchPointer(pointerId) {
  activePointers.delete(pointerId);
  if (!pinch) return false;
  if (activePointers.size < 2) {
    pinch = null;
    settleContentView();
  }
  return true;
}

viewport.addEventListener("contextmenu", (e) => e.preventDefault());

viewport.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const before = screenToWorld(e.clientX, e.clientY);
    const factor = Math.exp(-e.deltaY * 0.0032);
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, state.camera.scale * factor));
    state.camera.scale = next;
    const after = screenToWorld(e.clientX, e.clientY);
    state.camera.x += before.x - after.x;
    state.camera.y += before.y - after.y;
    applyCamera();
    scheduleContentView();
  },
  { passive: false }
);

window.addEventListener(
  "pointerdown",
  (e) => {
    if (canvasUiTarget(e.target)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size >= 2) {
      abortCanvasGesture();
      startPinch();
      e.preventDefault();
    }
  },
  true
);

viewport.addEventListener("pointerdown", (e) => {
  if (e.target.closest(".dock, .reader, .brand, .hint")) return;
  if (pinch || activePointers.size >= 2) {
    e.preventDefault();
    return;
  }
  const bubbleEl = e.target.closest(".bubble");
  if (bubbleEl) {
    const bubble = bubbleById(bubbleEl.dataset.id);
    if (!bubble) return;
    const worldPt = screenToWorld(e.clientX, e.clientY);
    const movingIds =
      e.button === 0 && state.selected.has(bubble.id) && state.selected.size > 1
        ? [...state.selected]
        : [bubble.id];
    drag = {
      id: bubble.id,
      ids: movingIds,
      button: e.button,
      shift: e.shiftKey,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      origins: Object.fromEntries(
        movingIds.map((id) => {
          const b = bubbleById(id);
          return [id, { x: b.x, y: b.y }];
        })
      ),
      grabDX: worldPt.x - bubble.x,
      grabDY: worldPt.y - bubble.y,
    };
    if (e.button === 2) setNextHint(bubble.id, true);
    for (const id of movingIds) {
      const moving = bubbleById(id);
      if (moving) moving.held = true;
    }
    bubbleEl.setPointerCapture(e.pointerId);
    e.preventDefault();
    return;
  }

  if (e.button !== 0) return;
  pan = { x: e.clientX, y: e.clientY, cx: state.camera.x, cy: state.camera.y };
  viewport.classList.add("panning");
  viewport.setPointerCapture(e.pointerId);
});

window.addEventListener("pointermove", (e) => {
  if (activePointers.has(e.pointerId)) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  if (pinch) {
    movePinch();
    return;
  }
  if (drag) {
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.hypot(dx, dy) > 5) drag.moved = true;
    const worldPt = screenToWorld(e.clientX, e.clientY);
    const nx = worldPt.x - drag.grabDX;
    const ny = worldPt.y - drag.grabDY;
    const origin = drag.origins[drag.id];
    const worldDx = nx - origin.x;
    const worldDy = ny - origin.y;
    const now = performance.now();
    const moveDt = Math.max(0.008, (now - (drag.lastMoveAt || now)) / 1000);
    drag.lastMoveAt = now;
    for (const id of drag.ids) {
      const b = bubbleById(id);
      const x = drag.origins[id].x + worldDx;
      const y = drag.origins[id].y + worldDy;
      const vx = Math.max(-28, Math.min(28, (x - b.x) / moveDt / 60));
      const vy = Math.max(-28, Math.min(28, (y - b.y) / moveDt / 60));
      holdBubble(b, x, y, vx, vy);
      b.dragVx = vx;
      b.dragVy = vy;
      const el = bubblesEl.querySelector(`[data-id="${id}"]`);
      if (el) {
        const radius = currentRadius(b);
        el.style.left = `${b.x - radius}px`;
        el.style.top = `${b.y - radius}px`;
      }
    }
    renderLinks();
    markDropTarget(dropReady(e.clientX, e.clientY, drag.ids));
    return;
  }
  if (pan) {
    state.camera.x = pan.cx - (e.clientX - pan.x) / state.camera.scale;
    state.camera.y = pan.cy - (e.clientY - pan.y) / state.camera.scale;
    applyCamera();
  }
});

function cancelPointer(e) {
  markDropTarget(false);
  if (e && endPinchPointer(e.pointerId)) return;
  if (drag) {
    const current = drag;
    drag = null;
    setNextHint(current.id, false);
    for (const id of current.ids) {
      const bubble = bubbleById(id);
      if (!bubble) continue;
      bubble.x = current.origins[id].x;
      bubble.y = current.origins[id].y;
      clearHold(bubble);
    }
    render();
    return;
  }
  if (pan) {
    pan = null;
    viewport.classList.remove("panning");
    settleContentView();
  }
}

function endPointer(e) {
  markDropTarget(false);
  if (endPinchPointer(e.pointerId)) return;
  if (drag) {
    const current = drag;
    drag = null;
    setNextHint(current.id, false);
    const bubble = bubbleById(current.id);
    if (!current.moved) {
      if (current.button === 0 && (current.shift || e.shiftKey)) {
        if (state.selected.has(current.id)) state.selected.delete(current.id);
        else state.selected.add(current.id);
        for (const id of current.ids) {
          const heldBubble = bubbleById(id);
          if (heldBubble) clearHold(heldBubble);
        }
        renderBubbles();
        return;
      }
      for (const id of current.ids) {
        const heldBubble = bubbleById(id);
        if (heldBubble) clearHold(heldBubble);
      }
      if (current.button === 0 && bubble) openReader(bubble);
      return;
    }
    if (dropReady(e.clientX, e.clientY, current.ids)) {
      const mode = current.button === 2 ? "chain" : "single";
      const ids = current.button === 2 ? [current.id] : current.ids;
      for (const id of current.ids) {
        const b = bubbleById(id);
        b.x = current.origins[id].x;
        b.y = current.origins[id].y;
        syncHome(b);
        clearHold(b);
      }
      addContext(ids, mode);
    } else {
      const flicked = performance.now() - (current.lastMoveAt || 0) < 90;
      for (const id of current.ids) {
        const b = bubbleById(id);
        if (!b) continue;
        b.pinned = true;
        releaseBubble(b, flicked ? { x: b.dragVx || 0, y: b.dragVy || 0 } : { x: 0, y: 0 });
      }
    }
    render();
    window.setTimeout(refitClipped, 720);
    return;
  }
  if (pan) {
    pan = null;
    viewport.classList.remove("panning");
    settleContentView();
  }
}

window.addEventListener("pointerup", endPointer);
window.addEventListener("pointercancel", cancelPointer);

reader.addEventListener("click", (e) => {
  if (e.target === reader) closeReader();
});
readerClose.addEventListener("click", closeReader);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeReader();
});
reader.addEventListener(
  "wheel",
  (e) => {
    e.stopPropagation();
  },
  { passive: true }
);

document.querySelectorAll(".try button").forEach((btn) => {
  btn.addEventListener("click", () => {
    input.value = btn.dataset.q;
    input.focus();
  });
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = input.value.trim();
  if (!question || state.asking) return;
  state.asking = true;
  const sources = contextBubbles();
  input.value = "";
  const reply = mockAnswer(question, sources);
  await new Promise((r) => setTimeout(r, 520));
  const r = 124;
  const startBubble = state.bubbles.find((item) => item.kind === "start");
  const pos = placeNear(sources.length ? sources : [startBubble || { x: 40, y: -20 }], r);
  const parents = sources.filter((b) => b.kind !== "ambient").map((b) => b.id);
  const bubble = addBubble({
    title: reply.title,
    body: reply.body,
    question,
    x: pos.x,
    y: pos.y,
    r,
    kind: "answer",
    parents,
  });
  for (const parent of parents) {
    state.links.push({ from: parent, to: bubble.id });
    fanChildren(parent);
  }
  const origin = parents.length
    ? bubbleById(parents[parents.length - 1])
    : bubbleById(state.bubbles.find((item) => item.kind === "start")?.id) || { x: bubble.hx, y: bubble.hy + 80, r: 80 };
  blowFrom(bubble, origin || { x: bubble.hx, y: bubble.hy + 80, r: 80 });
  state.context = [];
  state.asking = false;
  keepInView(bubble);
  render();
  const el = bubblesEl.querySelector(`[data-id="${bubble.id}"]`);
  window.setTimeout(() => {
    keepInView(bubble);
    applyCamera();
    settleContentView();
  }, 8600);
});

window.addEventListener("resize", () => {
  applyCamera();
  settleContentView();
});

function placeShine(highlight, spark, radius) {
  highlight.setAttribute("cx", String(radius * 0.58));
  highlight.setAttribute("cy", String(radius * 0.42));
  highlight.setAttribute("rx", String(radius * 0.28));
  highlight.setAttribute("ry", String(radius * 0.15));
  highlight.setAttribute("transform", `rotate(-32 ${radius * 0.58} ${radius * 0.42})`);
  if (!spark) return;
  spark.setAttribute("cx", String(radius * 0.5));
  spark.setAttribute("cy", String(radius * 0.34));
  spark.setAttribute("rx", String(radius * 0.08));
  spark.setAttribute("ry", String(radius * 0.045));
  spark.setAttribute("transform", `rotate(-32 ${radius * 0.5} ${radius * 0.34})`);
}

function paintMotion() {
  for (const bubble of state.bubbles) {
    const el = bubblesEl.querySelector(`[data-id="${bubble.id}"]`);
    if (!el) continue;
    const radius = currentRadius(bubble);
    el.style.width = `${radius * 2}px`;
    el.style.height = `${radius * 2}px`;
    el.style.left = `${bubble.x - radius}px`;
    el.style.top = `${bubble.y - radius}px`;
    el.classList.toggle("swelling", (bubble.swell ?? 1) < 0.96);
    const svg = el.querySelector(".bubble-rim");
    if (svg) svg.setAttribute("viewBox", `0 0 ${radius * 2} ${radius * 2}`);
    const path = rimPath(bubble);
    const fill = el.querySelector(".rim-fill");
    const outer = el.querySelector(".rim-outer");
    const inner = el.querySelector(".rim-inner");
    const clip = el.querySelector(".rim-clip");
    const shine = el.querySelector(".rim-shine");
    const spark = el.querySelector(".rim-glint");
    if (fill) fill.setAttribute("d", path);
    if (outer) outer.setAttribute("d", path);
    if (inner) inner.setAttribute("d", rimPath(bubble, Math.max(4, radius * 0.06)));
    if (clip) clip.setAttribute("d", path);
    if (shine) placeShine(shine, spark, radius);
  }
}

let lastMotion = performance.now();
function tickMotion(now) {
  const dt = Math.min(0.033, (now - lastMotion) / 1000);
  lastMotion = now;
  const held = new Set(drag?.ids || []);
  if (drag && performance.now() - (drag.lastMoveAt || 0) > 32) {
    for (const id of drag.ids) {
      const bubble = bubbleById(id);
      if (!bubble) continue;
      bubble.px = bubble.x;
      bubble.py = bubble.y;
      bubble.dragVx = 0;
      bubble.dragVy = 0;
    }
  }
  if (reader.hidden) stepField(state.bubbles, dt, now / 1000, held);
  paintMotion();
  renderLinks();
  requestAnimationFrame(tickMotion);
}

seed();
render();
settleContentView();
requestAnimationFrame(tickMotion);
