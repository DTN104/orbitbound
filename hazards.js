import * as THREE from "three";

// Difficulty knobs. Arrays are indexed by threat level 0..4 (cores woken beyond home).
// Too hard? Raise the *Every / *Warn values, lower speeds or minesPerWorld, or add shields.
export const TUNING = {
  shields: 3,
  invulnerable: 1.05,
  regenEvery: 2,
  knockback: 3.6,
  jetAccel: 6.2,
  jetSeconds: 0.75,
  meteorEvery: [4.8, 4.1, 3.5, 3.0, 2.6],
  meteorWarn: [1.8, 1.65, 1.5, 1.35, 1.2],
  asteroidEvery: [5.4, 4.5, 3.7, 3.1, 2.6],
  asteroidSpeed: [3.8, 4.3, 4.8, 5.3, 5.8],
  asteroidWarn: [1.5, 1.35, 1.2, 1.1, 1.0],
  minesPerWorld: [1, 1, 2, 2, 3],
  mineSpeed: [0.6, 0.7, 0.8, 0.9, 1.0]
};

export const ZONE_HALF = 0.42;
export const MINE_ALTITUDE = 1.0;

const TAU = Math.PI * 2;
const ROCK_RADIUS = 0.3;
const MINE_RADIUS = 0.24;
const RED = 0xff4d5e;
const EMBER = 0xff8a4c;
const clamp = THREE.MathUtils.clamp;
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

function glow(color, opacity = 0, side = THREE.FrontSide) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side, blending: THREE.AdditiveBlending, depthWrite: false });
}

// Icosahedron with a spike raised from every face: one draw call per mine.
function spikyGeometry(radius, spike) {
  const ico = new THREE.IcosahedronGeometry(radius, 0);
  const base = ico.index ? ico.toNonIndexed() : ico;
  const source = base.getAttribute("position");
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const out = [];
  for (let i = 0; i < source.count; i += 3) {
    a.fromBufferAttribute(source, i);
    b.fromBufferAttribute(source, i + 1);
    c.fromBufferAttribute(source, i + 2);
    tip.copy(a).add(b).add(c).setLength(radius + spike);
    for (const [p, q] of [[a, b], [b, c], [c, a]]) out.push(p.x, p.y, p.z, q.x, q.y, q.z, tip.x, tip.y, tip.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  geometry.computeVertexNormals();
  return geometry;
}

// Lumpy asteroid: displacement is a pure function of direction, so shared corners never crack.
function rockGeometry(radius) {
  const geometry = new THREE.IcosahedronGeometry(radius, 1);
  const position = geometry.getAttribute("position");
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    point.fromBufferAttribute(position, i).normalize();
    const bump = 1 + 0.2 * Math.sin(point.x * 5.3 + point.y * 2.1) * Math.cos(point.z * 4.7 - point.y * 3.1) + 0.08 * Math.sin(point.y * 9.4);
    point.multiplyScalar(radius * bump);
    position.setXYZ(i, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function createHazards({ scene, planets, random, burst, tone, playerRadius, onHit, onNearMiss, onShake }) {
  const level = { value: 0 };
  const timers = { meteor: 0, asteroid: 0 };
  const unitPlane = new THREE.PlaneGeometry(1, 1);
  const unitSphere = new THREE.SphereGeometry(1, 14, 10);
  const arcGeometry = new THREE.RingGeometry(1, 1.2, 20, 1, -ZONE_HALF, ZONE_HALF * 2);
  const reticleGeometry = new THREE.TorusGeometry(0.34, 0.028, 4, 30);
  const meteorGeometry = new THREE.IcosahedronGeometry(0.26, 0);
  const trailGeometry = new THREE.ConeGeometry(0.2, 1.6, 10, 1, true);
  const add = (object) => { object.visible = false; scene.add(object); return object; };

  // Meteor strikes: a red arc on the surface, a light beam from space, then impact (heavy, -2).
  const zones = Array.from({ length: 4 }, () => ({
    arc: add(new THREE.Mesh(arcGeometry, glow(RED))),
    beam: add(new THREE.Mesh(unitPlane, glow(RED))),
    reticle: add(new THREE.Mesh(reticleGeometry, glow(0xffb4a2))),
    meteor: add(new THREE.Mesh(meteorGeometry, new THREE.MeshStandardMaterial({ color: 0xffd2a1, emissive: 0xff7a30, emissiveIntensity: 2.4, roughness: 0.4, flatShading: true }))),
    trail: add(new THREE.Mesh(trailGeometry, glow(EMBER, 0.6))),
    active: false, impacted: false, planet: 0, angle: 0, start: 0, warn: 1, impactAt: 0,
    normal: new THREE.Vector2(), point: new THREE.Vector2()
  }));

  // Asteroids: a blinking lane announces the path, then the rock crosses it (light, -1).
  const rockMesh = rockGeometry(ROCK_RADIUS);
  const rockMaterial = new THREE.MeshStandardMaterial({ color: 0x6b5149, roughness: 0.88, metalness: 0.04, flatShading: true, emissive: 0x5c1a0c, emissiveIntensity: 0.6 });
  const rocks = Array.from({ length: 8 }, () => ({
    mesh: add(new THREE.Mesh(rockMesh, rockMaterial)),
    halo: add(new THREE.Mesh(unitSphere, glow(0xff6a3d, 0.22, THREE.BackSide))),
    trail: add(new THREE.Mesh(trailGeometry, glow(EMBER, 0.5))),
    lane: add(new THREE.Mesh(unitPlane, glow(RED))),
    laneGlow: add(new THREE.Mesh(unitPlane, glow(RED))),
    active: false, flying: false, fadeAt: 0, start: new THREE.Vector2(), dir: new THREE.Vector2(), pos: new THREE.Vector2(),
    speed: 4, warn: 1, launchAt: 0, travelled: 0, length: 20, closest: Infinity, nearDone: false, size: 1, spin: new THREE.Vector3()
  }));

  // Orbital mines guard every sleeping core and, at the end, the home beacon (light, -1).
  const mineMesh = spikyGeometry(0.17, 0.14);
  const mineMaterial = new THREE.MeshStandardMaterial({ color: 0x3a4152, metalness: 0.55, roughness: 0.35, flatShading: true, emissive: 0xff2d40, emissiveIntensity: 0.45 });
  const fields = planets.map((planet) => {
    const ring = add(new THREE.Mesh(new THREE.TorusGeometry(planet.r + MINE_ALTITUDE, 0.011, 3, 96), glow(RED, 0.14)));
    ring.position.set(planet.x, planet.y, 0.2);
    const slots = Array.from({ length: 3 }, () => ({
      mesh: add(new THREE.Mesh(mineMesh, mineMaterial)),
      core: add(new THREE.Mesh(unitSphere, glow(0xff5a66, 0.5, THREE.BackSide))),
      alive: false, respawnAt: 0, flash: 0, pos: new THREE.Vector2()
    }));
    return { planet: planet.index, ring, slots, count: 0, angle: 0, dir: planet.index % 2 ? -1 : 1 };
  });

  function pathClear(from, to, margin) {
    const segment = to.clone().sub(from);
    const lengthSq = Math.max(1e-6, segment.lengthSq());
    const closest = new THREE.Vector2();
    for (const planet of planets) {
      const t = clamp(planet.center.clone().sub(from).dot(segment) / lengthSq, 0, 1);
      closest.copy(from).addScaledVector(segment, t);
      if (closest.distanceTo(planet.center) < planet.r + margin) return false;
    }
    return true;
  }

  function pushOut(point, margin) {
    for (const planet of planets) {
      const offset = point.clone().sub(planet.center);
      if (offset.length() >= planet.r + margin) continue;
      if (offset.lengthSq() < 1e-6) offset.set(1, 0);
      point.copy(planet.center).addScaledVector(offset.normalize(), planet.r + margin);
    }
  }

  function spawnZone(planetIndex, angle, now) {
    const busy = zones.some((zone) => zone.active && !zone.impacted && zone.planet === planetIndex && Math.abs(wrap(zone.angle - angle)) < ZONE_HALF * 1.7);
    const zone = busy ? null : zones.find((candidate) => !candidate.active);
    if (!zone) return;
    const planet = planets[planetIndex];
    Object.assign(zone, { active: true, impacted: false, planet: planetIndex, angle, start: now, warn: TUNING.meteorWarn[level.value] });
    zone.impactAt = now + zone.warn;
    zone.normal.set(Math.cos(angle), Math.sin(angle));
    zone.point.copy(planet.center).addScaledVector(zone.normal, planet.r);
    tone(880, 0.07, "square", 0.018);
  }

  function impactZone(zone, ctx) {
    zone.impacted = true;
    const planet = planets[zone.planet];
    burst(zone.point, EMBER, 20, 3.1);
    tone(70, 0.32, "sawtooth", 0.05);
    const offset = ctx.position.clone().sub(planet.center);
    const gap = Math.abs(wrap(Math.atan2(offset.y, offset.x) - zone.angle));
    const altitude = offset.length() - planet.r;
    const distance = ctx.position.distanceTo(zone.point);
    if (!ctx.ended && gap <= ZONE_HALF + (playerRadius * 0.6) / planet.r && altitude <= 1.45) onHit(2, `Meteor strike on ${planet.name}`, zone.point);
    else if (!ctx.ended && distance < 2.3) onNearMiss(zone.point);
    if (distance < 5) onShake(0.3);
  }

  function spawnRocks(ctx, now) {
    const L = level.value;
    const focus = new THREE.Vector2();
    if (ctx.grounded < 0) focus.copy(ctx.position).addScaledVector(ctx.velocity, 0.6 + random() * 0.7);
    else {
      let other = Math.floor(random() * (planets.length - 1));
      if (other >= ctx.grounded) other += 1;
      focus.copy(planets[ctx.grounded].center).lerp(planets[other].center, 0.38 + random() * 0.3);
    }
    focus.x += (random() - 0.5) * 1.8;
    focus.y += (random() - 0.5) * 1.8;
    pushOut(focus, 0.8);
    const direction = new THREE.Vector2();
    const start = new THREE.Vector2();
    const distance = 10.5 + random() * 1.5;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const angle = random() * TAU;
      direction.set(Math.cos(angle), Math.sin(angle));
      start.copy(focus).addScaledVector(direction, -distance);
      if (pathClear(start, focus, 0.45)) break;
    }
    const count = L >= 2 && random() < (L >= 3 ? 0.5 : 0.3) ? 2 : 1;
    const side = new THREE.Vector2(-direction.y, direction.x);
    const speed = TUNING.asteroidSpeed[L] * (0.9 + random() * 0.2);
    for (let i = 0; i < count; i += 1) {
      const rock = rocks.find((candidate) => !candidate.active);
      if (!rock) break;
      Object.assign(rock, { active: true, flying: false, fadeAt: 0, travelled: 0, closest: Infinity, nearDone: false, length: distance * 2, speed, warn: TUNING.asteroidWarn[L] });
      rock.launchAt = now + rock.warn;
      rock.dir.copy(direction);
      rock.start.copy(start).addScaledVector(side, count === 2 ? (i ? 0.75 : -0.75) : 0).addScaledVector(direction, -i * 0.9);
      rock.size = 0.85 + random() * 0.4;
      rock.spin.set(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);
    }
    tone(520, 0.09, "square", 0.018);
  }

  function explodeRock(rock, ctx, planet = null) {
    rock.flying = false;
    rock.fadeAt = ctx.now + 0.45;
    burst(rock.pos, EMBER, 12, 2.2);
    tone(140, 0.12, "sawtooth", 0.028);
    const distance = ctx.position.distanceTo(rock.pos);
    if (planet && !ctx.ended && distance < 1.0) onHit(1, `Asteroid impact on ${planet.name}`, rock.pos);
    if (distance < 4) onShake(0.18);
  }

  function updateRocks(ctx) {
    for (const rock of rocks) {
      if (!rock.active) continue;
      if (!rock.flying) {
        if (rock.fadeAt) {
          if (ctx.now >= rock.fadeAt) rock.active = false;
          continue;
        }
        if (ctx.now < rock.launchAt) continue;
        rock.flying = true;
        rock.pos.copy(rock.start);
      }
      const step = rock.speed * ctx.dt;
      rock.pos.addScaledVector(rock.dir, step);
      rock.travelled += step;
      const radius = ROCK_RADIUS * rock.size;
      const struck = planets.find((planet) => rock.pos.distanceTo(planet.center) < planet.r + radius * 0.6);
      if (struck) {
        explodeRock(rock, ctx, struck);
        continue;
      }
      const distance = rock.pos.distanceTo(ctx.position);
      if (!ctx.ended && distance < playerRadius + radius) {
        onHit(1, `Asteroid strike near ${planets[ctx.gravityPlanet].name}`, rock.pos);
        explodeRock(rock, ctx);
        continue;
      }
      if (distance < rock.closest) rock.closest = distance;
      else if (!rock.nearDone && rock.closest < 1.15 && distance > rock.closest + 0.3) {
        rock.nearDone = true;
        if (!ctx.ended) onNearMiss(rock.pos);
      }
      if (rock.travelled >= rock.length) {
        rock.flying = false;
        rock.fadeAt = ctx.now + 0.3;
      }
    }
  }

  function refreshMines(now, allAwake) {
    for (const field of fields) {
      const planet = planets[field.planet];
      const target = field.planet === 0 ? (allAwake ? TUNING.minesPerWorld[4] : 0) : planet.visited ? 0 : TUNING.minesPerWorld[level.value];
      if (target === field.count) continue;
      if (target === 0) {
        for (const slot of field.slots) {
          if (slot.alive) burst(slot.pos, RED, 8, 1.6);
          slot.alive = false;
        }
      } else {
        field.slots.forEach((slot, index) => {
          slot.alive = false;
          slot.respawnAt = now + 0.2 + index * 0.25;
        });
      }
      field.count = target;
    }
  }

  function updateMines(ctx) {
    const speed = TUNING.mineSpeed[level.value];
    for (const field of fields) {
      if (!field.count) continue;
      const planet = planets[field.planet];
      const orbit = planet.r + MINE_ALTITUDE;
      field.angle += field.dir * speed * ctx.dt;
      for (let index = 0; index < field.count; index += 1) {
        const slot = field.slots[index];
        const angle = field.angle + (index * TAU) / field.count;
        slot.pos.set(planet.x + Math.cos(angle) * orbit, planet.y + Math.sin(angle) * orbit);
        slot.flash = Math.max(0, slot.flash - ctx.dt * 2.5);
        const distance = slot.pos.distanceTo(ctx.position);
        if (!slot.alive) {
          if (ctx.now >= slot.respawnAt && distance > 1.6) {
            slot.alive = true;
            slot.flash = 1;
          }
          continue;
        }
        if (!ctx.ended && distance < playerRadius + MINE_RADIUS) {
          slot.alive = false;
          slot.respawnAt = ctx.now + 4.5;
          burst(slot.pos, RED, 16, 2.6);
          tone(180, 0.16, "square", 0.03);
          onHit(1, `Orbital mine at ${planet.name}`, slot.pos);
        }
      }
    }
  }

  function update(ctx) {
    const L = level.value;
    if (!ctx.ended) {
      if (ctx.grounded >= 0) {
        timers.meteor -= ctx.dt;
        if (timers.meteor <= 0) {
          const planet = planets[ctx.grounded];
          const offset = ctx.position.clone().sub(planet.center);
          const angle = Math.atan2(offset.y, offset.x);
          const lead = L >= 1 ? ctx.angularVelocity * TUNING.meteorWarn[L] * 0.35 : 0;
          spawnZone(ctx.grounded, angle + lead + (random() - 0.5) * 0.35, ctx.now);
          if (L >= 3 && random() < 0.5) spawnZone(ctx.grounded, angle + (random() < 0.5 ? -1 : 1) * (1.15 + random() * 0.6), ctx.now);
          timers.meteor = TUNING.meteorEvery[L] * (0.8 + random() * 0.4);
        }
      }
      timers.asteroid -= ctx.dt;
      if (timers.asteroid <= 0) {
        spawnRocks(ctx, ctx.now);
        timers.asteroid = TUNING.asteroidEvery[L] * (0.75 + random() * 0.5);
      }
    }
    for (const zone of zones) {
      if (!zone.active) continue;
      if (!zone.impacted && ctx.now >= zone.impactAt) impactZone(zone, ctx);
      else if (zone.impacted && ctx.now >= zone.impactAt + 0.6) zone.active = false;
    }
    updateRocks(ctx);
    updateMines(ctx);
  }

  function renderZone(zone, now) {
    if (!zone.active) {
      zone.arc.visible = zone.beam.visible = zone.reticle.visible = zone.meteor.visible = zone.trail.visible = false;
      return;
    }
    const planet = planets[zone.planet];
    zone.arc.visible = true;
    zone.arc.position.set(planet.x, planet.y, 0.3);
    zone.arc.scale.setScalar(planet.r);
    zone.arc.rotation.z = zone.angle;
    if (zone.impacted) {
      const fade = clamp((now - zone.impactAt) / 0.6, 0, 1);
      zone.arc.material.color.setHex(0xffc8a0);
      zone.arc.material.opacity = 0.9 * (1 - fade);
      zone.beam.visible = zone.reticle.visible = zone.meteor.visible = zone.trail.visible = false;
      return;
    }
    const k = clamp((now - zone.start) / zone.warn, 0, 1);
    const blink = 0.5 + 0.5 * Math.sin((now - zone.start) * (9 + 24 * k));
    zone.arc.material.color.setHex(RED);
    zone.arc.material.opacity = 0.2 + 0.35 * k + 0.25 * blink;
    zone.beam.visible = true;
    zone.beam.material.opacity = 0.05 + 0.2 * k;
    zone.beam.position.set(zone.point.x + zone.normal.x * 3.6, zone.point.y + zone.normal.y * 3.6, 0.28);
    zone.beam.scale.set(0.08 + 0.1 * k, 7.2, 1);
    zone.beam.rotation.z = zone.angle - Math.PI / 2;
    zone.reticle.visible = true;
    zone.reticle.position.set(zone.point.x + zone.normal.x * 0.22, zone.point.y + zone.normal.y * 0.22, 0.56);
    zone.reticle.scale.setScalar(1.7 - 1.05 * k);
    zone.reticle.rotation.z = now * 2.6;
    zone.reticle.material.opacity = 0.35 + 0.5 * k;
    const fall = clamp((k - 0.58) / 0.42, 0, 1);
    zone.meteor.visible = zone.trail.visible = fall > 0;
    if (fall <= 0) return;
    const height = 7.4 * Math.pow(1 - fall, 1.35) + 0.15;
    zone.meteor.position.set(zone.point.x + zone.normal.x * height, zone.point.y + zone.normal.y * height, 0.45);
    zone.meteor.rotation.set(now * 5, now * 3.4, 0);
    zone.trail.position.set(zone.meteor.position.x + zone.normal.x * 0.85, zone.meteor.position.y + zone.normal.y * 0.85, 0.44);
    zone.trail.rotation.set(0, 0, zone.angle - Math.PI / 2);
    zone.trail.material.opacity = 0.35 + 0.4 * fall;
  }

  function renderRock(rock, now) {
    if (!rock.active) {
      rock.mesh.visible = rock.halo.visible = rock.trail.visible = rock.lane.visible = rock.laneGlow.visible = false;
      return;
    }
    let alpha;
    if (!rock.flying && !rock.fadeAt) alpha = 0.3 + 0.5 * (0.5 + 0.5 * Math.sin(now * 20));
    else if (rock.flying) alpha = 0.06 + 0.22 * (1 - clamp(rock.travelled / rock.length, 0, 1));
    else alpha = 0.18 * clamp((rock.fadeAt - now) / 0.45, 0, 1);
    const heading = Math.atan2(rock.dir.y, rock.dir.x);
    for (const [mesh, width, strength] of [[rock.lane, 0.045, 1], [rock.laneGlow, 0.22, 0.3]]) {
      mesh.visible = true;
      mesh.position.set(rock.start.x + rock.dir.x * rock.length * 0.5, rock.start.y + rock.dir.y * rock.length * 0.5, 0.16);
      mesh.rotation.z = heading;
      mesh.scale.set(rock.length, width, 1);
      mesh.material.opacity = alpha * strength;
    }
    rock.mesh.visible = rock.halo.visible = rock.trail.visible = rock.flying;
    if (!rock.flying) return;
    rock.mesh.position.set(rock.pos.x, rock.pos.y, 0.4);
    rock.mesh.rotation.set(now * rock.spin.x * 2.4, now * rock.spin.y * 2.4, now * rock.spin.z * 2.4);
    rock.mesh.scale.setScalar(rock.size);
    rock.halo.position.copy(rock.mesh.position);
    rock.halo.scale.setScalar(0.5 * rock.size);
    rock.trail.position.set(rock.pos.x - rock.dir.x * 0.85 * rock.size, rock.pos.y - rock.dir.y * 0.85 * rock.size, 0.38);
    rock.trail.rotation.set(0, 0, Math.atan2(rock.dir.x, -rock.dir.y));
    rock.trail.scale.setScalar(rock.size);
  }

  function render(now) {
    zones.forEach((zone) => renderZone(zone, now));
    rocks.forEach((rock) => renderRock(rock, now));
    mineMaterial.emissiveIntensity = 0.35 + 0.35 * (0.5 + 0.5 * Math.sin(now * 6));
    for (const field of fields) {
      field.ring.visible = field.count > 0;
      field.ring.material.opacity = 0.1 + 0.05 * Math.sin(now * 2 + field.planet);
      field.slots.forEach((slot, index) => {
        const show = slot.alive && index < field.count;
        slot.mesh.visible = slot.core.visible = show;
        if (!show) return;
        const pop = 1 + slot.flash * 0.8;
        slot.mesh.position.set(slot.pos.x, slot.pos.y, 0.42);
        slot.mesh.rotation.set(now * 1.7 + index, now * 2.3, now * 0.9);
        slot.mesh.scale.setScalar(pop);
        slot.core.position.copy(slot.mesh.position);
        slot.core.scale.setScalar((0.34 + 0.05 * Math.sin(now * 9 + index * 2)) * pop);
      });
    }
  }

  function reset(now = 0) {
    level.value = 0;
    timers.meteor = 2.6;
    timers.asteroid = 3.2;
    zones.forEach((zone) => { zone.active = false; });
    rocks.forEach((rock) => { rock.active = false; rock.flying = false; rock.fadeAt = 0; });
    for (const field of fields) {
      field.count = 0;
      field.angle = random() * TAU;
      field.slots.forEach((slot) => { slot.alive = false; slot.flash = 0; });
    }
    render(now);
  }

  return {
    zones, rocks, fields, level, update, render, reset, refreshMines,
    setLevel(value) { level.value = clamp(value, 0, 4); },
    afterLanding() { timers.meteor = Math.max(timers.meteor, 1.3); }
  };
}
