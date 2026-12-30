import Matter from "matter-js";

const RIM_COUNT = 36;
const RIM_RECOVER = 0.0038;
const RIM_DAMP = 0.8;
const RESTITUTION = 0.9;
const FRICTION_AIR = 0.07;
const HOME_PULL = 0.00007;
const SWAY = 0.000055;
const SWELL_SECONDS = 3.8;
const SWELL_START = 0.16;
const DRIFT_PULL = 0.0000032;
const DRIFT_SPEED = 0.28;
const DRIFT_LIMIT = 5.2;

Matter.Resolver._restingThresh = 0.01;

const engine = Matter.Engine.create({
  gravity: { x: 0, y: 0, scale: 0 },
  enableSleeping: false,
  positionIterations: 12,
  velocityIterations: 10,
});

function makeRim(radius) {
  return Array.from({ length: RIM_COUNT }, (_, i) => {
    const angle = (i / RIM_COUNT) * Math.PI * 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    return { x, y, px: x, py: y, angle };
  });
}

function makeBody(bubble) {
  const body = Matter.Bodies.circle(bubble.x, bubble.y, bubble.r, {
    restitution: RESTITUTION,
    friction: 0.04,
    frictionStatic: 0.08,
    frictionAir: FRICTION_AIR,
    density: 0.0012,
    inertia: Infinity,
    slop: 0,
  });
  Matter.Body.setInertia(body, Infinity);
  Matter.Composite.add(engine.world, body);
  return body;
}

function readBody(bubble) {
  bubble.x = bubble.phys.position.x;
  bubble.y = bubble.phys.position.y;
}

export function currentRadius(bubble) {
  return bubble.r * (bubble.swell ?? 1);
}

function setRadius(bubble, radius, scaleRim = true) {
  const now = bubble.phys.circleRadius || radius;
  if (Math.abs(now - radius) < 0.15) return;
  const scale = radius / now;
  Matter.Body.scale(bubble.phys, scale, scale);
  if (!scaleRim) return;
  for (const point of bubble.rim) {
    point.x *= scale;
    point.y *= scale;
    point.px *= scale;
    point.py *= scale;
  }
}

export function initMotion(bubble, index = 0) {
  bubble.hx = bubble.x;
  bubble.hy = bubble.y;
  bubble.px = bubble.x;
  bubble.py = bubble.y;
  bubble.phase = index * 1.37;
  bubble.held = false;
  bubble.blowing = false;
  bubble.swell = 1;
  bubble.blowAge = 0;
  bubble.drifting = false;
  bubble.rim = makeRim(bubble.r);
  bubble.phys = makeBody(bubble);
}

export function syncHome(bubble) {
  bubble.hx = bubble.x;
  bubble.hy = bubble.y;
  bubble.px = bubble.x;
  bubble.py = bubble.y;
  if (bubble.phys.isStatic) Matter.Body.setStatic(bubble.phys, false);
  Matter.Body.setPosition(bubble.phys, { x: bubble.x, y: bubble.y });
  Matter.Body.setVelocity(bubble.phys, { x: 0, y: 0 });
  Matter.Body.setAngularVelocity(bubble.phys, 0);
}

export function holdBubble(bubble, x, y, vx, vy) {
  bubble.held = true;
  bubble.px = bubble.x;
  bubble.py = bubble.y;
  bubble.x = x;
  bubble.y = y;
  if (!bubble.phys.isStatic) Matter.Body.setStatic(bubble.phys, true);
  Matter.Body.setVelocity(bubble.phys, { x: vx, y: vy });
}

export function clearHold(bubble) {
  bubble.held = false;
  if (bubble.phys.isStatic) Matter.Body.setStatic(bubble.phys, false);
  Matter.Body.setPosition(bubble.phys, { x: bubble.x, y: bubble.y });
  Matter.Body.setVelocity(bubble.phys, { x: 0, y: 0 });
}

export function releaseBubble(bubble, velocity) {
  bubble.held = false;
  if (bubble.phys.isStatic) Matter.Body.setStatic(bubble.phys, false);
  Matter.Body.setPosition(bubble.phys, { x: bubble.x, y: bubble.y });
  bubble.hx = bubble.x;
  bubble.hy = bubble.y;
  const vx = velocity?.x ?? 0;
  const vy = velocity?.y ?? 0;
  Matter.Body.setVelocity(bubble.phys, { x: vx, y: vy });
  bubble.px = bubble.x - vx;
  bubble.py = bubble.y - vy;
}

export function blowFrom(bubble, origin) {
  bubble.hx = bubble.x;
  bubble.hy = bubble.y;
  const dx0 = bubble.hx - origin.x;
  const dy0 = bubble.hy - origin.y;
  const span = Math.hypot(dx0, dy0) || 1;
  const startGap = (origin.r || 80) + bubble.r * SWELL_START + 10;
  const x = origin.x + (dx0 / span) * startGap;
  const y = origin.y + (dy0 / span) * startGap;
  bubble.x = x;
  bubble.y = y;
  bubble.swell = SWELL_START;
  bubble.blowAge = 0;
  bubble.blowing = true;
  bubble.drifting = false;
  bubble.rim = makeRim(bubble.r * SWELL_START);
  if (bubble.phys.isStatic) Matter.Body.setStatic(bubble.phys, false);
  setRadius(bubble, bubble.r * SWELL_START, false);
  Matter.Body.setPosition(bubble.phys, { x, y });
  Matter.Body.setVelocity(bubble.phys, { x: 0, y: 0 });
  bubble.px = x;
  bubble.py = y;
}

function beginDrift(bubble) {
  if (bubble.drifting) return;
  bubble.drifting = true;
  const dx = bubble.hx - bubble.phys.position.x;
  const dy = bubble.hy - bubble.phys.position.y;
  const dist = Math.hypot(dx, dy) || 1;
  Matter.Body.setVelocity(bubble.phys, {
    x: (dx / dist) * DRIFT_SPEED,
    y: (dy / dist) * DRIFT_SPEED,
  });
}

function swellBubble(bubble, dt) {
  if (!bubble.blowing) {
    if ((bubble.swell ?? 1) !== 1) {
      bubble.swell = 1;
      setRadius(bubble, bubble.r);
    }
    return;
  }
  bubble.blowAge = (bubble.blowAge || 0) + dt;
  const t = Math.min(1, bubble.blowAge / SWELL_SECONDS);
  const ease = t * t * (3 - 2 * t);
  bubble.swell = SWELL_START + (1 - SWELL_START) * ease;
  setRadius(bubble, currentRadius(bubble));
  if (t >= 1) beginDrift(bubble);
}

function stepRim(bubble, time) {
  const pulse = 1 + Math.sin(time * 0.42 + bubble.phase) * 0.012;
  const rest = currentRadius(bubble) * pulse;
  const recover = bubble.denting ? RIM_RECOVER * 0.18 : RIM_RECOVER;
  for (const point of bubble.rim) {
    const vx = (point.x - point.px) * RIM_DAMP;
    const vy = (point.y - point.py) * RIM_DAMP;
    point.px = point.x;
    point.py = point.y;
    point.x += vx;
    point.y += vy;
    const restX = Math.cos(point.angle) * rest;
    const restY = Math.sin(point.angle) * rest;
    point.x += (restX - point.x) * recover;
    point.y += (restY - point.y) * recover;
  }

  let area = 0;
  for (let i = 0; i < bubble.rim.length; i++) {
    const a = bubble.rim[i];
    const b = bubble.rim[(i + 1) % bubble.rim.length];
    area += a.x * b.y - b.x * a.y;
  }
  area = Math.abs(area) * 0.5;
  const target = Math.PI * rest * rest;
  if (area > 1 && area < target * 0.92) {
    const push = ((target - area) / target) * 0.08;
    for (const point of bubble.rim) {
      const len = Math.hypot(point.x, point.y) || 1;
      point.x += (point.x / len) * push;
      point.y += (point.y / len) * push;
    }
  }
}

function dentRim(bubble, others) {
  bubble.denting = false;
  const radius = currentRadius(bubble);
  for (const other of others) {
    if (other.id === bubble.id) continue;
    const dx = other.x - bubble.x;
    const dy = other.y - bubble.y;
    const dist = Math.hypot(dx, dy) || 1;
    const gap = dist - (radius + currentRadius(other));
    if (gap > 4.5) continue;
    const nx = dx / dist;
    const ny = dy / dist;
    const closing = Math.max(
      0,
      (other.phys.velocity.x - bubble.phys.velocity.x) * nx +
        (other.phys.velocity.y - bubble.phys.velocity.y) * ny
    );
    const contact = Math.max(0, 4.5 - gap);
    const depth = Math.min(radius * 0.34, 30 + contact * 2.8 + closing * 0.9);
    if (depth <= 0) continue;
    bubble.denting = true;
    const plane = radius - depth;
    const pushes = bubble.rim.map((point) => {
      const restX = Math.cos(point.angle) * radius;
      const restY = Math.sin(point.angle) * radius;
      return Math.max(0, restX * nx + restY * ny - plane);
    });
    const soft = pushes.map((push, i) => {
      const prev = pushes[(i - 1 + pushes.length) % pushes.length];
      const next = pushes[(i + 1) % pushes.length];
      return push * 0.56 + prev * 0.22 + next * 0.22;
    });
    bubble.rim.forEach((point, i) => {
      if (soft[i] <= 0.2) return;
      const restX = Math.cos(point.angle) * radius;
      const restY = Math.sin(point.angle) * radius;
      const targetX = restX - nx * soft[i];
      const targetY = restY - ny * soft[i];
      point.x += (targetX - point.x) * 0.5;
      point.y += (targetY - point.y) * 0.5;
    });
  }
  if (!bubble.denting) return;
  for (const point of bubble.rim) {
    point.px = point.x;
    point.py = point.y;
  }
}

function separateLeftover(bubbles, held) {
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < bubbles.length; i++) {
      const a = bubbles[i];
      for (let j = i + 1; j < bubbles.length; j++) {
        const b = bubbles[j];
        const dx = b.phys.position.x - a.phys.position.x;
        const dy = b.phys.position.y - a.phys.position.y;
        const dist = Math.hypot(dx, dy) || 1;
        const overlap = currentRadius(a) + currentRadius(b) - dist;
        if (overlap <= 0.05) continue;
        const nx = dx / dist;
        const ny = dy / dist;
        const aHeld = held.has(a.id) || a.held || a.phys.isStatic;
        const bHeld = held.has(b.id) || b.held || b.phys.isStatic;
        if (aHeld && bHeld) continue;
        const ma = aHeld ? Infinity : a.phys.mass;
        const mb = bHeld ? Infinity : b.phys.mass;
        const wa = aHeld ? 0 : mb === Infinity ? 1 : mb / (ma + mb);
        const wb = bHeld ? 0 : ma === Infinity ? 1 : ma / (ma + mb);
        const pushA = overlap * wa;
        const pushB = overlap * wb;
        if (!aHeld) {
          Matter.Body.setPosition(a.phys, {
            x: a.phys.position.x - nx * pushA,
            y: a.phys.position.y - ny * pushA,
          });
        }
        if (!bHeld) {
          Matter.Body.setPosition(b.phys, {
            x: b.phys.position.x + nx * pushB,
            y: b.phys.position.y + ny * pushB,
          });
        }
      }
    }
  }
}

function applyDrift(bubble, time) {
  const body = bubble.phys;
  if (bubble.blowing) {
    if (!bubble.drifting) return;
    Matter.Body.applyForce(body, body.position, {
      x: (bubble.hx - body.position.x) * DRIFT_PULL * body.mass,
      y: (bubble.hy - body.position.y) * DRIFT_PULL * body.mass,
    });
    return;
  }
  const swayX = Math.sin(time * 0.18 + bubble.phase) * SWAY * body.mass;
  const swayY = Math.cos(time * 0.14 + bubble.phase * 1.3) * SWAY * body.mass;
  Matter.Body.applyForce(body, body.position, {
    x: (bubble.hx - body.position.x) * HOME_PULL * body.mass + swayX,
    y: (bubble.hy - body.position.y) * HOME_PULL * body.mass + swayY,
  });
}

export function stepField(bubbles, dt, time, heldIds) {
  const held = heldIds || new Set();
  const frame = Math.min(Math.max(dt, 1 / 120), 1 / 30);
  let steps = Math.max(1, Math.ceil(frame / (1 / 60)));
  if (held.size) {
    let lag = 0;
    for (const bubble of bubbles) {
      if (!(held.has(bubble.id) || bubble.held)) continue;
      lag = Math.max(lag, Math.hypot(bubble.x - bubble.phys.position.x, bubble.y - bubble.phys.position.y));
    }
    steps = Math.max(steps, Math.min(16, Math.ceil(lag / 4)));
  }
  const stepMs = (frame / Math.max(1, Math.ceil(frame / (1 / 60)))) * 1000;

  for (let step = 0; step < steps; step++) {
    for (const bubble of bubbles) {
      const body = bubble.phys;
      const isHeld = held.has(bubble.id) || bubble.held;
      if (isHeld) {
        if (!body.isStatic) Matter.Body.setStatic(body, true);
        const dx = bubble.x - body.position.x;
        const dy = bubble.y - body.position.y;
        const dist = Math.hypot(dx, dy);
        const travel = Math.min(dist, 4);
        const nx = dist ? dx / dist : 0;
        const ny = dist ? dy / dist : 0;
        Matter.Body.setPosition(body, {
          x: body.position.x + nx * travel,
          y: body.position.y + ny * travel,
        });
        Matter.Body.setVelocity(body, { x: nx * travel, y: ny * travel });
        continue;
      }
      if (body.isStatic) Matter.Body.setStatic(body, false);
      applyDrift(bubble, time);
    }
    Matter.Engine.update(engine, stepMs);
    separateLeftover(bubbles, held);
    for (const bubble of bubbles) {
      if (held.has(bubble.id) || bubble.held || bubble.phys.isStatic) continue;
      if (!held.size) continue;
      const speed = Math.hypot(bubble.phys.velocity.x, bubble.phys.velocity.y);
      if (speed > 4.2) {
        Matter.Body.setVelocity(bubble.phys, {
          x: (bubble.phys.velocity.x / speed) * 4.2,
          y: (bubble.phys.velocity.y / speed) * 4.2,
        });
      }
    }
  }

  for (const bubble of bubbles) {
    if (!(held.has(bubble.id) || bubble.held)) readBody(bubble);
    swellBubble(bubble, Math.min(Math.max(dt, 1 / 120), 1 / 30));
    if (
      bubble.blowing &&
      bubble.swell >= 0.995 &&
      bubble.drifting &&
      (bubble.blowAge > SWELL_SECONDS + DRIFT_LIMIT ||
        Math.hypot(bubble.x - bubble.hx, bubble.y - bubble.hy) < 16)
    ) {
      bubble.blowing = false;
      bubble.drifting = false;
      bubble.swell = 1;
    }
    stepRim(bubble, time);
    dentRim(bubble, bubbles);
  }
}

export function rimPath(bubble, inset = 0) {
  const radius = currentRadius(bubble);
  const scale = Math.max(0.2, (radius - inset) / radius);
  const pts = bubble.rim;
  const cx = radius;
  const cy = radius;
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const point = pts[i];
    const next = pts[(i + 1) % pts.length];
    const mx = cx + ((point.x + next.x) * scale) / 2;
    const my = cy + ((point.y + next.y) * scale) / 2;
    if (i === 0) d += `M${mx.toFixed(2)},${my.toFixed(2)}`;
    else d += `Q${(cx + point.x * scale).toFixed(2)},${(cy + point.y * scale).toFixed(2)} ${mx.toFixed(2)},${my.toFixed(2)}`;
  }
  return `${d}Z`;
}

export function contactGap(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y) - (currentRadius(a) + currentRadius(b));
}
