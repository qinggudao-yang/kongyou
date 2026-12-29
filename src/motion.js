const RIM_COUNT = 18;

function makeRim(radius) {
  return Array.from({ length: RIM_COUNT }, (_, i) => {
    const angle = (i / RIM_COUNT) * Math.PI * 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    return { x, y, px: x, py: y, angle };
  });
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
}

export function syncHome(bubble) {
  bubble.hx = bubble.x;
  bubble.hy = bubble.y;
  bubble.px = bubble.x;
  bubble.py = bubble.y;
}

export function blowFrom(bubble, origin) {
  bubble.hx = bubble.x;
  bubble.hy = bubble.y;
  bubble.x = origin.x;
  bubble.y = origin.y + 16;
  const dx = bubble.hx - bubble.x;
  const dy = bubble.hy - bubble.y;
  bubble.px = bubble.x - dx * 0.02;
  bubble.py = bubble.y - dy * 0.02 + 0.7;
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
    const reach = bubble.r + other.r + 10;
    if (dist >= reach) continue;
    const overlap = reach - dist;
    const nx = dx / dist;
    const ny = dy / dist;
    for (const point of bubble.rim) {
      const facing = (point.x * nx + point.y * ny) / bubble.r;
      if (facing < 0.28) continue;
      const push = Math.min(overlap * 0.85, bubble.r * 0.22) * facing;
      point.x -= nx * push;
      point.y -= ny * push;
    }
  }
}

export function stepField(bubbles, dt, time, heldIds) {
  const step = Math.min(dt, 1 / 30);
  const held = heldIds || new Set();
  const stiffness = 26;
  const damping = 3.1;
  const friction = Math.exp(-damping * step);

  for (const bubble of bubbles) {
    if (held.has(bubble.id) || bubble.held) {
      bubble.px = bubble.x;
      bubble.py = bubble.y;
      continue;
    }
    const vx = (bubble.x - bubble.px) * friction;
    const vy = (bubble.y - bubble.py) * friction;
    const swayX = Math.sin(time * 0.33 + bubble.phase) * 380;
    const swayY = Math.cos(time * 0.27 + bubble.phase * 1.3) * 260 - 70;
    const ax = stiffness * (bubble.hx - bubble.x) + swayX;
    const ay = stiffness * (bubble.hy - bubble.y) + swayY;
    bubble.px = bubble.x;
    bubble.py = bubble.y;
    bubble.x += vx + ax * step * step;
    bubble.y += vy + ay * step * step;
    if (bubble.blowing && Math.hypot(bubble.x - bubble.hx, bubble.y - bubble.hy) < 16) {
      bubble.blowing = false;
    }
  }

  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < bubbles.length; i++) {
      const a = bubbles[i];
      for (let j = i + 1; j < bubbles.length; j++) {
        const b = bubbles[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const min = a.r + b.r + 8;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 < 1e-6) continue;
        const dist = Math.sqrt(d2);
        const overlap = min - dist;
        const nx = dx / dist;
        const ny = dy / dist;
        const aHeld = held.has(a.id) || a.held;
        const bHeld = held.has(b.id) || b.held;
        if (aHeld && bHeld) continue;
        const ma = a.r * a.r;
        const mb = b.r * b.r;
        let wa = aHeld ? 0 : mb / (ma + mb);
        let wb = bHeld ? 0 : ma / (ma + mb);
        if (aHeld) wb = 1;
        if (bHeld) wa = 1;
        // Separate gently, and carry previous position with the correction so the shove does not become a launch.
        const give = aHeld || bHeld ? 0.16 : 0.38;
        const aMove = overlap * wa * give;
        const bMove = overlap * wb * give;
        a.x -= nx * aMove;
        a.y -= ny * aMove;
        a.px -= nx * aMove;
        a.py -= ny * aMove;
        b.x += nx * bMove;
        b.y += ny * bMove;
        b.px += nx * bMove;
        b.py += ny * bMove;

        const rvx = b.x - b.px - (a.x - a.px);
        const rvy = b.y - b.py - (a.y - a.py);
        const closing = rvx * nx + rvy * ny;
        if (closing < 0) {
          const impulse = -closing * 0.28;
          if (!aHeld) {
            a.px += nx * impulse * wa;
            a.py += ny * impulse * wa;
          }
          if (!bHeld) {
            b.px -= nx * impulse * wb;
            b.py -= ny * impulse * wb;
          }
        }
      }
    }
  }

  const pressing = bubbles.some((bubble) => held.has(bubble.id) || bubble.held);
  for (const bubble of bubbles) {
    if (pressing && !(held.has(bubble.id) || bubble.held) && !bubble.blowing) {
      const dx = bubble.x - bubble.hx;
      const dy = bubble.y - bubble.hy;
      const dist = Math.hypot(dx, dy);
      const maxYield = 42;
      if (dist > maxYield) {
        const nx = bubble.x;
        const ny = bubble.y;
        bubble.x = bubble.hx + (dx / dist) * maxYield;
        bubble.y = bubble.hy + (dy / dist) * maxYield;
        bubble.px += bubble.x - nx;
        bubble.py += bubble.y - ny;
      }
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
