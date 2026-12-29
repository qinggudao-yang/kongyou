import Matter from "matter-js";

const RIM_COUNT = 18;
const RESTITUTION = 0.9;
const FRICTION_AIR = 0.045;
const HOME_PULL = 0.00009;
const SWAY = 0.00042;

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

export function initMotion(bubble, index = 0) {
  bubble.hx = bubble.x;
  bubble.hy = bubble.y;
  bubble.px = bubble.x;
  bubble.py = bubble.y;
  bubble.phase = index * 1.37;
  bubble.held = false;
  bubble.blowing = false;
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
  Matter.Body.setPosition(bubble.phys, { x, y });
  Matter.Body.setVelocity(bubble.phys, { x: vx, y: vy });
}

export function clearHold(bubble) {
  bubble.held = false;
  if (bubble.phys.isStatic) Matter.Body.setStatic(bubble.phys, false);
  Matter.Body.setVelocity(bubble.phys, { x: 0, y: 0 });
  readBody(bubble);
}

export function releaseBubble(bubble, velocity) {
  bubble.held = false;
  if (bubble.phys.isStatic) Matter.Body.setStatic(bubble.phys, false);
  readBody(bubble);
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
  const x = origin.x;
  const y = origin.y + 16;
  bubble.x = x;
  bubble.y = y;
  const dx = bubble.hx - x;
  const dy = bubble.hy - y;
  const dist = Math.hypot(dx, dy) || 1;
  const speed = Math.min(7.2, dist / 28);
  if (bubble.phys.isStatic) Matter.Body.setStatic(bubble.phys, false);
  Matter.Body.setPosition(bubble.phys, { x, y });
  Matter.Body.setVelocity(bubble.phys, {
    x: (dx / dist) * speed,
    y: (dy / dist) * speed,
  });
  bubble.px = x - (dx / dist) * speed;
  bubble.py = y - (dy / dist) * speed;
  bubble.blowing = true;
  bubble.rim = makeRim(bubble.r * 0.72);
}

function stepRim(bubble, time) {
  const pulse = 1 + Math.sin(time * 1.15 + bubble.phase) * 0.028;
  const rest = bubble.r * pulse;
  for (const point of bubble.rim) {
    const vx = (point.x - point.px) * 0.82;
    const vy = (point.y - point.py) * 0.82;
    point.px = point.x;
    point.py = point.y;
    point.x += vx;
    point.y += vy;
    const restX = Math.cos(point.angle) * rest;
    const restY = Math.sin(point.angle) * rest;
    point.x += (restX - point.x) * 0.22;
    point.y += (restY - point.y) * 0.22;
  }

  let area = 0;
  for (let i = 0; i < bubble.rim.length; i++) {
    const a = bubble.rim[i];
    const b = bubble.rim[(i + 1) % bubble.rim.length];
    area += a.x * b.y - b.x * a.y;
  }
  area = Math.abs(area) * 0.5;
  const target = Math.PI * rest * rest;
  if (area > 1 && area < target) {
    const push = ((target - area) / target) * 2.4;
    for (const point of bubble.rim) {
      const len = Math.hypot(point.x, point.y) || 1;
      point.x += (point.x / len) * push;
      point.y += (point.y / len) * push;
    }
  }
}

function dentRim(bubble, others) {
  for (const other of others) {
    if (other.id === bubble.id) continue;
    const dx = other.x - bubble.x;
    const dy = other.y - bubble.y;
    const dist = Math.hypot(dx, dy) || 1;
    const gap = dist - (bubble.r + other.r);
    if (gap > 1.5) continue;
    const nx = dx / dist;
    const ny = dy / dist;
    const closing = Math.max(
      0,
      (other.phys.velocity.x - bubble.phys.velocity.x) * nx +
        (other.phys.velocity.y - bubble.phys.velocity.y) * ny
    );
    const contact = Math.max(0, 1.5 - gap);
    const push = Math.min(bubble.r * 0.14, contact * 1.1 + closing * 0.35);
    if (push <= 0) continue;
    for (const point of bubble.rim) {
      const facing = (point.x * nx + point.y * ny) / bubble.r;
      if (facing < 0.28) continue;
      point.x -= nx * push * facing;
      point.y -= ny * push * facing;
    }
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
        const overlap = a.r + b.r - dist;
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
        if (!aHeld) {
          Matter.Body.setPosition(a.phys, {
            x: a.phys.position.x - nx * overlap * wa,
            y: a.phys.position.y - ny * overlap * wa,
          });
        }
        if (!bHeld) {
          Matter.Body.setPosition(b.phys, {
            x: b.phys.position.x + nx * overlap * wb,
            y: b.phys.position.y + ny * overlap * wb,
          });
        }
      }
    }
  }
}

function applyDrift(bubble, time) {
  const body = bubble.phys;
  const swayX = Math.sin(time * 0.7 + bubble.phase) * SWAY * body.mass;
  const swayY = (Math.cos(time * 0.55 + bubble.phase * 1.3) - 0.25) * SWAY * body.mass;
  Matter.Body.applyForce(body, body.position, {
    x: (bubble.hx - body.position.x) * HOME_PULL * body.mass + swayX,
    y: (bubble.hy - body.position.y) * HOME_PULL * body.mass + swayY,
  });
}

export function stepField(bubbles, dt, time, heldIds) {
  const held = heldIds || new Set();
  const stepMs = Math.min(Math.max(dt, 1 / 120), 1 / 30) * 1000;

  for (const bubble of bubbles) {
    const body = bubble.phys;
    const isHeld = held.has(bubble.id) || bubble.held;
    if (isHeld) {
      if (!body.isStatic) Matter.Body.setStatic(body, true);
      Matter.Body.setPosition(body, { x: bubble.x, y: bubble.y });
      const vx = bubble.x - bubble.px;
      const vy = bubble.y - bubble.py;
      Matter.Body.setVelocity(body, { x: vx, y: vy });
      continue;
    }
    if (body.isStatic) Matter.Body.setStatic(body, false);
    applyDrift(bubble, time);
  }

  Matter.Engine.update(engine, stepMs);
  separateLeftover(bubbles, held);

  for (const bubble of bubbles) {
    if (!(held.has(bubble.id) || bubble.held)) readBody(bubble);
    if (bubble.blowing && Math.hypot(bubble.x - bubble.hx, bubble.y - bubble.hy) < 18) {
      bubble.blowing = false;
    }
    stepRim(bubble, time);
    dentRim(bubble, bubbles);
  }
}

export function rimPath(bubble, inset = 0) {
  const scale = Math.max(0.2, (bubble.r - inset) / bubble.r);
  const pts = bubble.rim;
  const cx = bubble.r;
  const cy = bubble.r;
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
  return Math.hypot(b.x - a.x, b.y - a.y) - (a.r + b.r);
}
