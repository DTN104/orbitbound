import * as THREE from "three";
import { TUNING, ZONE_HALF, createHazards } from "./hazards.js";

const CAPTURE = new URLSearchParams(location.search).has("capture");
const WORLD_SEED = 0x0b17b0ad;
const CAPTURE_SEED = 133; // verified headless: one hit, eight close calls, home at 40.9 s
const STEP = 1 / 60;
const PLAYER_RADIUS = 0.38;
const GRAVITY = 6.4;
const RUN_SPEED = 3.15;
const MAX_SPEED = 12;
const TOUR_SECONDS = 5.6;
const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;

document.documentElement.classList.toggle("capture", CAPTURE);

const ui = Object.fromEntries([
  "viewport", "intro", "start-button", "result", "restart-button", "core-count", "core-track",
  "objective-title", "objective-copy", "gravity-name", "gravity-meter-fill", "score", "chain",
  "flight-badge", "flight-state", "speed-readout", "toast-stack", "mission-state", "aim-hint",
  "demo-cursor", "move-left", "move-right", "jump-button", "sound-toggle", "sound-icon",
  "final-score", "best-chain", "flight-time", "shield-panel", "shield-label", "shield-pips",
  "damage-flash", "float-layer", "controls", "result-eyebrow", "result-title", "result-cause",
  "result-cores", "restart-label"
].map((id) => [id, document.getElementById(id)]));

let seed = WORLD_SEED;
function random() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function wrapAngle(value) { return Math.atan2(Math.sin(value), Math.cos(value)); }
function approach(value, target, amount) { return value + clamp(target - value, -amount, amount); }

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
ui.viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x07111f, 0.021);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
const cameraTarget = new THREE.Vector2();
let cameraDepth = 18;

scene.add(new THREE.HemisphereLight(0xa9eeff, 0x171327, 1.45));
const keyLight = new THREE.DirectionalLight(0xffe7be, 3.2);
keyLight.position.set(-7, 10, 13);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(768, 768);
keyLight.shadow.camera.left = keyLight.shadow.camera.bottom = -14;
keyLight.shadow.camera.right = keyLight.shadow.camera.top = 14;
keyLight.shadow.bias = -0.0008;
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x55cfff, 1.8);
rimLight.position.set(9, -7, 8);
scene.add(rimLight);

function buildStars() {
  const positions = [];
  const colors = [];
  const palette = [new THREE.Color(0xb9f7ff), new THREE.Color(0x86a9d8), new THREE.Color(0xffdcaa)];
  for (let i = 0; i < 620; i += 1) {
    const radius = 18 + random() * 37;
    const angle = random() * TAU;
    positions.push(Math.cos(angle) * radius, Math.sin(angle) * radius, -8 - random() * 34);
    const color = palette[Math.floor(random() * palette.length)];
    colors.push(color.r, color.g, color.b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const stars = new THREE.Points(geometry, new THREE.PointsMaterial({ size: 0.075, vertexColors: true, transparent: true, opacity: 0.86, sizeAttenuation: true }));
  stars.name = "Starfield";
  scene.add(stars);
  return stars;
}
const starfield = buildStars();

const planetData = [
  { name: "MOSS-7", x: -5.8, y: -0.6, r: 2.05, color: 0x2e6d68, accent: 0x70f6d5, core: 0x7affdd, angle: 0.76 },
  { name: "EMBER-2", x: -0.1, y: 4.65, r: 1.62, color: 0xb45747, accent: 0xffbd67, core: 0xffd071, angle: -0.42 },
  { name: "LUMA-9", x: 6.15, y: 0.85, r: 1.86, color: 0x5a4a9b, accent: 0xb59cff, core: 0xc6b2ff, angle: -2.1 },
  { name: "TIDE-4", x: 3.15, y: -5.45, r: 1.72, color: 0x286e9a, accent: 0x64d7f7, core: 0x7ee9ff, angle: 2.5 },
  { name: "BLOOM-5", x: -3.65, y: -5.9, r: 1.48, color: 0x7d4979, accent: 0xff8fc8, core: 0xffa5d6, angle: 1.35 }
];

const shared = {
  sphere: new THREE.SphereGeometry(1, 30, 20),
  atmosphere: new THREE.SphereGeometry(1, 24, 16),
  crater: new THREE.CircleGeometry(1, 16),
  crystal: new THREE.ConeGeometry(0.16, 0.55, 5),
  core: new THREE.IcosahedronGeometry(0.24, 0),
  pickup: new THREE.OctahedronGeometry(0.105, 0),
  particle: new THREE.SphereGeometry(0.045, 5, 4)
};

function makePlanet(data, index) {
  const group = new THREE.Group();
  group.position.set(data.x, data.y, 0);
  group.name = data.name;

  const body = new THREE.Mesh(shared.sphere, new THREE.MeshStandardMaterial({ color: data.color, roughness: 0.92, metalness: 0.02, flatShading: true }));
  body.scale.setScalar(data.r);
  body.receiveShadow = true;
  body.castShadow = true;
  group.add(body);

  const atmosphere = new THREE.Mesh(shared.atmosphere, new THREE.MeshBasicMaterial({ color: data.accent, transparent: true, opacity: 0.085, side: THREE.BackSide, depthWrite: false }));
  atmosphere.scale.setScalar(data.r * 1.075);
  group.add(atmosphere);

  const orbit = new THREE.Mesh(new THREE.TorusGeometry(data.r * 1.13, 0.012, 4, 72), new THREE.MeshBasicMaterial({ color: data.accent, transparent: true, opacity: 0.22, depthWrite: false }));
  orbit.position.z = -0.1;
  group.add(orbit);

  const craterMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color(data.color).multiplyScalar(0.58), roughness: 1, polygonOffset: true, polygonOffsetFactor: -1 });
  for (let i = 0; i < 7; i += 1) {
    const angle = random() * TAU;
    const radial = Math.sqrt(random()) * data.r * 0.63;
    const x = Math.cos(angle) * radial;
    const y = Math.sin(angle) * radial;
    const crater = new THREE.Mesh(shared.crater, craterMaterial);
    const size = data.r * (0.055 + random() * 0.065);
    crater.scale.set(size * (0.75 + random() * 0.4), size, 1);
    crater.position.set(x, y, Math.sqrt(Math.max(0, data.r * data.r - x * x - y * y)) + 0.008);
    crater.rotation.z = random() * TAU;
    group.add(crater);
  }

  const decorMaterial = new THREE.MeshStandardMaterial({ color: data.accent, emissive: data.accent, emissiveIntensity: 0.14, roughness: 0.52 });
  for (let i = 0; i < 5; i += 1) {
    const angle = data.angle + 0.8 + i * 1.21 + (random() - 0.5) * 0.25;
    const crystal = new THREE.Mesh(shared.crystal, decorMaterial);
    const height = 0.36 + random() * 0.26;
    crystal.scale.set(0.75 + random() * 0.45, height / 0.55, 0.75 + random() * 0.45);
    crystal.position.set(Math.cos(angle) * (data.r + height * 0.42), Math.sin(angle) * (data.r + height * 0.42), 0.04);
    crystal.rotation.z = angle - Math.PI / 2;
    crystal.castShadow = true;
    group.add(crystal);
  }

  const core = new THREE.Group();
  core.position.set(Math.cos(data.angle) * (data.r + 0.54), Math.sin(data.angle) * (data.r + 0.54), 0.35);
  const gem = new THREE.Mesh(shared.core, new THREE.MeshStandardMaterial({ color: data.core, emissive: data.core, emissiveIntensity: 1.8, roughness: 0.25, metalness: 0.2 }));
  gem.castShadow = true;
  core.add(gem);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.018, 5, 28), new THREE.MeshBasicMaterial({ color: data.core, transparent: true, opacity: 0.66, depthWrite: false }));
  core.add(halo);
  group.add(core);

  scene.add(group);
  return { ...data, index, group, body, atmosphere, orbit, core, visited: false, center: new THREE.Vector2(data.x, data.y) };
}
const planets = planetData.map(makePlanet);

const gravityHalo = new THREE.Mesh(new THREE.TorusGeometry(1, 0.025, 5, 92), new THREE.MeshBasicMaterial({ color: 0x7effee, transparent: true, opacity: 0.38, depthWrite: false }));
gravityHalo.position.z = 0.48;
scene.add(gravityHalo);

const portal = new THREE.Group();
const portalRing = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.095, 8, 40), new THREE.MeshStandardMaterial({ color: 0x8cfff0, emissive: 0x35e8d5, emissiveIntensity: 2.2, metalness: 0.3, roughness: 0.25 }));
const portalInner = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.025, 5, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.78 }));
portal.add(portalRing, portalInner);
portal.position.set(planets[0].x + Math.cos(-2.2) * (planets[0].r + 0.75), planets[0].y + Math.sin(-2.2) * (planets[0].r + 0.75), 0.48);
portal.visible = false;
scene.add(portal);

const playerRoot = new THREE.Group();
playerRoot.name = "Nova";
const suitWhite = new THREE.MeshStandardMaterial({ color: 0xeaf7f5, roughness: 0.62 });
const suitDark = new THREE.MeshStandardMaterial({ color: 0x153044, roughness: 0.7 });
const suitAccent = new THREE.MeshStandardMaterial({ color: 0x51ead8, emissive: 0x1ea99c, emissiveIntensity: 0.5, roughness: 0.45 });
const visorMaterial = new THREE.MeshStandardMaterial({ color: 0x15364b, emissive: 0x0c3541, emissiveIntensity: 0.8, roughness: 0.2, metalness: 0.5 });
const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 0.31, 5, 10), suitWhite);
torso.position.y = 0.17;
const belt = new THREE.Mesh(new THREE.TorusGeometry(0.255, 0.035, 6, 20), suitAccent);
belt.rotation.x = Math.PI / 2;
belt.position.y = 0.03;
const head = new THREE.Mesh(new THREE.SphereGeometry(0.29, 16, 12), suitWhite);
head.position.y = 0.64;
const visor = new THREE.Mesh(new THREE.SphereGeometry(0.225, 16, 10, -1.05, 2.1, 0.45, 1.5), visorMaterial);
visor.position.set(0, 0.66, 0.19);
visor.scale.set(1, 0.75, 0.55);
const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.18, 6), suitAccent);
antenna.position.set(0.18, 0.92, 0);
antenna.rotation.z = -0.22;
const antennaTip = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), suitAccent);
antennaTip.position.set(0.2, 1.01, 0);
const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.18), suitDark);
backpack.position.set(0, 0.25, -0.22);
const leftLeg = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.24, 4, 7), suitDark);
const rightLeg = leftLeg.clone();
leftLeg.position.set(-0.12, -0.29, 0);
rightLeg.position.set(0.12, -0.29, 0);
const leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.23, 4, 7), suitWhite);
const rightArm = leftArm.clone();
leftArm.position.set(-0.31, 0.25, 0);
rightArm.position.set(0.31, 0.25, 0);
leftArm.rotation.z = -0.28;
rightArm.rotation.z = 0.28;
playerRoot.add(backpack, torso, belt, head, visor, antenna, antennaTip, leftLeg, rightLeg, leftArm, rightArm);
playerRoot.traverse((object) => { if (object.isMesh) { object.castShadow = true; object.receiveShadow = true; } });
playerRoot.position.z = 0.42;
scene.add(playerRoot);

// Shield glow during invulnerability, jet exhaust and the fuel ring around Nova.
const additive = (color, opacity, side = THREE.FrontSide) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side, blending: THREE.AdditiveBlending, depthWrite: false });
const shieldBubble = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), additive(0x7ffff0, 0, THREE.BackSide));
const jetFlame = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.5, 10, 1, true), additive(0xffb35c, 0.85, THREE.DoubleSide));
const FUEL_SEGMENTS = 40;
const fuelRing = new THREE.Mesh(new THREE.RingGeometry(0.66, 0.73, FUEL_SEGMENTS, 1, Math.PI / 2, TAU), new THREE.MeshBasicMaterial({ color: 0xffc75b, transparent: true, opacity: 0.9, depthWrite: false }));
const fuelTrack = new THREE.Mesh(new THREE.RingGeometry(0.66, 0.73, FUEL_SEGMENTS, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false }));
shieldBubble.visible = jetFlame.visible = fuelRing.visible = fuelTrack.visible = false;
scene.add(shieldBubble, jetFlame, fuelTrack, fuelRing);

// Dotted preview of the first 0.8 s of a launch; gravity bends the rest.
function dotTexture(size = 32) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const index = (y * size + x) * 4;
      data[index] = data[index + 1] = data[index + 2] = 255;
      data[index + 3] = Math.round(255 * clamp(1.25 - distance * 1.25, 0, 1) ** 1.6);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.needsUpdate = true;
  return texture;
}
const PREVIEW_POINTS = 24;
const previewPositions = new Float32Array(PREVIEW_POINTS * 3);
const previewColors = new Float32Array(PREVIEW_POINTS * 3);
const previewGeometry = new THREE.BufferGeometry();
previewGeometry.setAttribute("position", new THREE.BufferAttribute(previewPositions, 3));
previewGeometry.setAttribute("color", new THREE.BufferAttribute(previewColors, 3));
const aimPreview = new THREE.Points(previewGeometry, new THREE.PointsMaterial({ size: 0.2, map: dotTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
aimPreview.position.z = 0.62;
aimPreview.frustumCulled = false;
aimPreview.visible = false;
scene.add(aimPreview);

const pickups = [];
const routeEdges = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]];
const pickupMaterial = new THREE.MeshStandardMaterial({ color: 0xffe18a, emissive: 0xffbd45, emissiveIntensity: 1.4, roughness: 0.3 });
for (const [from, to] of routeEdges) {
  const a = planets[from].center;
  const b = planets[to].center;
  for (const ratio of [0.36, 0.5, 0.64]) {
    const mesh = new THREE.Mesh(shared.pickup, pickupMaterial);
    mesh.position.set(THREE.MathUtils.lerp(a.x, b.x, ratio), THREE.MathUtils.lerp(a.y, b.y, ratio), 0.38);
    scene.add(mesh);
    pickups.push({ mesh, active: true, phase: random() * TAU });
  }
}

const particles = [];
for (let i = 0; i < 72; i += 1) {
  const mesh = new THREE.Mesh(shared.particle, new THREE.MeshBasicMaterial({ color: 0x8ffff2, transparent: true, opacity: 0, depthWrite: false }));
  mesh.visible = false;
  scene.add(mesh);
  particles.push({ mesh, velocity: new THREE.Vector2(), life: 0, maxLife: 1 });
}
let particleCursor = 0;
function burst(position, color, count = 12, force = 2.3) {
  for (let i = 0; i < count; i += 1) {
    const particle = particles[particleCursor++ % particles.length];
    const angle = random() * TAU;
    const speed = force * (0.35 + random() * 0.65);
    particle.mesh.material.color.setHex(color);
    particle.mesh.position.set(position.x, position.y, 0.55);
    particle.mesh.scale.setScalar(0.6 + random() * 1.2);
    particle.mesh.material.opacity = 0.95;
    particle.mesh.visible = true;
    particle.velocity.set(Math.cos(angle) * speed, Math.sin(angle) * speed);
    particle.life = particle.maxLife = 0.45 + random() * 0.55;
  }
}

const hazards = createHazards({
  scene, planets, random, burst, tone, playerRadius: PLAYER_RADIUS,
  onHit: (amount, cause, source) => damage(amount, cause, source),
  onNearMiss: () => nearMiss(),
  onShake: (amount) => { shake = Math.max(shake, amount); }
});

const player = {
  position: new THREE.Vector2(), velocity: new THREE.Vector2(), grounded: 0, gravityPlanet: 0,
  lastPlanet: 0, jumpGrace: 0, visualAngle: 0, runBlend: 0, angularVelocity: 0,
  shield: TUNING.shields, invulnerable: 0, hitFlash: 0, cleanStreak: 0, hits: 0, nearMisses: 0,
  fuel: 1, jetting: false, jetDirection: new THREE.Vector2(0, -1), alive: true
};
let simTime = 0;
let stepCount = 0;
let started = false;
let ended = false;
let won = false;
let resultAt = Infinity;
let shake = 0;
let gravityLessons = 0;
let score = 0;
let chain = 1;
let bestChain = 1;
let coreCount = 0;
let hasLeftHome = false;
let toastItems = [];
const floats = [];
let soundEnabled = true;
let audioContext = null;

function nearestPlanet(position) {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < planets.length; i += 1) {
    const distance = position.distanceTo(planets[i].center) - planets[i].r;
    if (distance < bestDistance) { bestDistance = distance; best = i; }
  }
  return { index: best, distance: bestDistance };
}

function tone(frequency, duration = 0.08, type = "sine", volume = 0.035) {
  if (!soundEnabled || CAPTURE) return;
  try {
    audioContext ||= new AudioContext();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime);
    gain.gain.setValueAtTime(volume, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + duration);
    oscillator.connect(gain).connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + duration);
  } catch { soundEnabled = false; }
}

function showToast(title, detail, icon = "✦", variant = "") {
  const element = document.createElement("div");
  element.className = variant ? `toast ${variant}` : "toast";
  element.innerHTML = `<i>${icon}</i><p><b>${title}</b><small>${detail}</small></p>`;
  ui["toast-stack"].appendChild(element);
  toastItems.push({ element, expires: simTime + 2.25 });
  if (toastItems.length > 2) toastItems.shift().element.remove();
}

function updateToasts() {
  for (let i = toastItems.length - 1; i >= 0; i -= 1) {
    if (simTime >= toastItems[i].expires) {
      toastItems[i].element.remove();
      toastItems.splice(i, 1);
    }
  }
}

function floatLabel(text) {
  const element = document.createElement("div");
  element.className = "float-label";
  element.textContent = text;
  ui["float-layer"].appendChild(element);
  floats.push({ element, world: player.position.clone(), born: simTime });
  if (floats.length > 3) floats.shift().element.remove();
}

function updateFloats() {
  for (let i = floats.length - 1; i >= 0; i -= 1) {
    const item = floats[i];
    const age = simTime - item.born;
    if (age > 1.1 || age < 0) {
      item.element.remove();
      floats.splice(i, 1);
      continue;
    }
    const point = worldToScreen(item.world);
    item.element.style.opacity = String(clamp(1.5 - age * 1.4, 0, 1));
    item.element.style.transform = `translate(${point.x}px, ${point.y - 40 - age * 36}px) translateX(-50%)`;
  }
}

function collectCore(index, quiet = false) {
  const planet = planets[index];
  if (planet.visited) return;
  planet.visited = true;
  planet.core.visible = false;
  coreCount += 1;
  score += 1000 * chain;
  hazards.setLevel(coreCount - 1);
  hazards.refreshMines(simTime, coreCount === planets.length);
  burst(player.position, planet.core.children[0].material.color.getHex(), 18, 2.8);
  if (!quiet) showToast(`${planet.name} AWAKENED`, coreCount > 1 ? `Core ${coreCount} of ${planets.length} · threat level ${hazards.level.value + 1}` : `World core 1 of ${planets.length}`, "◆");
  tone(520 + coreCount * 70, 0.22, "triangle", 0.05);
  if (coreCount === planets.length) {
    portal.visible = true;
    showToast("HOME BEACON ONLINE", "Mines now guard MOSS-7 · fly home", "⌂");
  }
}

function formatTime(seconds) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function endRun(victory, cause = "") {
  if (ended) return;
  ended = true;
  won = victory;
  input.clear();
  player.jetting = false;
  if (victory) score += Math.max(0, Math.round(4500 - simTime * 45)) + player.shield * 750;
  ui["mission-state"].textContent = victory ? "MISSION COMPLETE" : "SIGNAL LOST";
  ui.result.classList.toggle("failed", !victory);
  ui["result-eyebrow"].textContent = victory ? "EXPEDITION COMPLETE" : "EXPEDITION FAILED";
  ui["result-title"].textContent = victory ? "Home, by a new orbit." : "Shields down.";
  ui["result-cause"].textContent = victory
    ? `All five cores awake · ${player.shield} / ${TUNING.shields} shields intact`
    : `${cause} · ${Math.max(0, coreCount - 1)} of ${planets.length - 1} worlds reached`;
  ui["result-cores"].textContent = `${coreCount} / ${planets.length}`;
  ui["final-score"].textContent = String(Math.round(score)).padStart(6, "0");
  ui["best-chain"].textContent = `${bestChain}×`;
  ui["flight-time"].textContent = formatTime(simTime);
  ui["restart-label"].textContent = victory ? "FLY AGAIN" : "TRY AGAIN";
  if (victory) {
    burst(player.position, 0x8ffff2, 30, 4.4);
    tone(660, 0.35, "triangle", 0.06);
    resultAt = simTime + 0.4;
  } else {
    player.alive = false;
    burst(player.position, 0xff5a4f, 26, 4.2);
    burst(player.position, 0x8ffff2, 14, 2.6);
    tone(90, 0.6, "sawtooth", 0.06);
    shake = Math.max(shake, 0.75);
    resultAt = simTime + 1.15;
  }
}

function damage(amount, cause, source, knock = true) {
  if (!started || ended || player.invulnerable > 0) return false;
  player.shield = Math.max(0, player.shield - amount);
  player.invulnerable = TUNING.invulnerable;
  player.hitFlash = 1;
  player.hits += 1;
  player.cleanStreak = 0;
  chain = 1;
  shake = Math.max(shake, amount > 1 ? 0.6 : 0.42);
  if (knock) {
    const away = player.position.clone().sub(source);
    if (away.lengthSq() < 1e-6) away.set(0, 1);
    away.normalize();
    if (player.grounded >= 0) {
      const normal = player.position.clone().sub(planets[player.grounded].center).normalize();
      player.velocity.copy(normal).multiplyScalar(TUNING.knockback).addScaledVector(away, TUNING.knockback * 0.5);
      player.position.addScaledVector(normal, 0.06);
      player.grounded = -1;
      player.jumpGrace = 0.2;
      input.cancelAim();
    } else {
      player.velocity.addScaledVector(away, TUNING.knockback);
    }
  }
  burst(player.position, 0xff5a4f, 14, 2.8);
  tone(120, 0.3, "sawtooth", 0.06);
  if (player.shield <= 0) endRun(false, cause);
  else showToast(amount > 1 ? "HEAVY HIT" : "SHIELD HIT", `${cause} · ${player.shield} left`, "!", "danger");
  return true;
}

function nearMiss() {
  if (ended) return;
  player.nearMisses += 1;
  const bonus = 150 * chain;
  score += bonus;
  floatLabel(`CLOSE CALL +${bonus}`);
  tone(1180, 0.06, "sine", 0.02);
}

function landOn(index) {
  const planet = planets[index];
  const normal = player.position.clone().sub(planet.center).normalize();
  player.position.copy(planet.center).addScaledVector(normal, planet.r + PLAYER_RADIUS);
  const changedWorld = player.lastPlanet !== index;
  player.grounded = index;
  player.gravityPlanet = index;
  player.jumpGrace = 0;
  player.velocity.set(0, 0);
  player.fuel = 1;
  player.jetting = false;
  input.endJet();
  hazards.afterLanding();
  if (changedWorld) {
    chain = Math.min(chain + 1, 9);
    bestChain = Math.max(bestChain, chain);
    score += 180 * chain;
    burst(player.position, planet.accent, 9, 1.5);
    tone(220 + chain * 28, 0.08, "sine", 0.025);
    player.cleanStreak += 1;
    if (player.cleanStreak >= TUNING.regenEvery && player.shield < TUNING.shields) {
      player.shield += 1;
      player.cleanStreak = 0;
      showToast("SHIELD RESTORED", `${player.shield} / ${TUNING.shields} · clean landings pay off`, "+");
      tone(880, 0.18, "triangle", 0.04);
    }
  }
  player.lastPlanet = index;
  if (index !== 0) hasLeftHome = true;
  collectCore(index);
  if (coreCount === planets.length && index === 0 && hasLeftHome) endRun(true);
}

// Flight physics shared by the simulation, the aim preview and the demo pilot.
const gravityPull = new THREE.Vector2();
function applyGravity(position, velocity, dt) {
  const nearest = nearestPlanet(position).index;
  gravityPull.copy(planets[nearest].center).sub(position).normalize();
  velocity.addScaledVector(gravityPull, GRAVITY * dt);
  if (velocity.lengthSq() > MAX_SPEED * MAX_SPEED) velocity.setLength(MAX_SPEED);
  position.addScaledVector(velocity, dt);
  return nearest;
}

function touchingPlanet(position, exclude = -1) {
  for (let i = 0; i < planets.length; i += 1) {
    if (i !== exclude && position.distanceTo(planets[i].center) <= planets[i].r + PLAYER_RADIUS) return i;
  }
  return -1;
}

const predicted = { position: new THREE.Vector2(), velocity: new THREE.Vector2() };
function predictLanding(position, velocity, steps, exclude = -1, graceSteps = 0, onPoint = null) {
  predicted.position.copy(position);
  predicted.velocity.copy(velocity);
  for (let step = 1; step <= steps; step += 1) {
    applyGravity(predicted.position, predicted.velocity, STEP);
    if (onPoint) onPoint(predicted.position, step);
    const touched = touchingPlanet(predicted.position, step <= graceSteps ? exclude : -1);
    if (touched >= 0) return touched;
  }
  return -1;
}

// axis: +1 = right = clockwise around the planet underfoot.
function launchVelocity(target, axis, out = new THREE.Vector2()) {
  const normal = player.position.clone().sub(planets[player.grounded].center).normalize();
  const clockwise = new THREE.Vector2(normal.y, -normal.x);
  const direction = target ? target.clone().sub(player.position) : normal.clone().addScaledVector(clockwise, axis * 0.28);
  if (direction.lengthSq() < 1e-6) direction.copy(normal);
  direction.normalize();
  const outward = direction.dot(normal);
  if (outward < 0.26) direction.addScaledVector(normal, 0.5 - outward).normalize();
  const distance = target ? player.position.distanceTo(target) : 6;
  const speed = clamp(6.9 + distance * 0.19, 7.4, 9.4);
  return out.copy(direction).multiplyScalar(speed).addScaledVector(clockwise, axis * 0.7);
}

const input = {
  left: false, right: false, aiming: false, jetting: false, aimWorld: new THREE.Vector2(), pointerId: null,
  setMove(direction, down) {
    if (direction < 0) this.left = down;
    if (direction > 0) this.right = down;
  },
  axis() { return (this.right ? 1 : 0) - (this.left ? 1 : 0); },
  // Pointer down: on the ground it aims a hop, in the air it holds the jet toward the pointer.
  beginAim(world, pointerId = null) {
    if (!started || ended) return false;
    this.pointerId = pointerId;
    this.aimWorld.copy(world);
    if (player.grounded < 0) {
      this.jetting = true;
      return true;
    }
    this.aiming = true;
    ui["aim-hint"].classList.add("visible");
    return true;
  },
  updateAim(world) { if (this.aiming || this.jetting) this.aimWorld.copy(world); },
  endAim(world = this.aimWorld) {
    if (this.jetting) {
      this.endJet();
      return;
    }
    if (!this.aiming) return;
    this.aimWorld.copy(world);
    this.cancelAim();
    this.hop(this.aimWorld);
  },
  endJet() {
    this.jetting = false;
    if (!this.aiming) this.pointerId = null;
  },
  cancelAim() {
    this.aiming = false;
    this.pointerId = null;
    ui["aim-hint"].classList.remove("visible");
  },
  hop(target = null) {
    if (!started || ended || player.grounded < 0) return;
    const normal = player.position.clone().sub(planets[player.grounded].center).normalize();
    launchVelocity(target, this.axis(), player.velocity);
    player.position.addScaledVector(normal, 0.055);
    player.grounded = -1;
    player.jumpGrace = 0.22;
    score += 25;
    burst(player.position, 0x8ffff2, 7, 1.2);
    tone(310, 0.1, "triangle", 0.035);
  },
  clear() {
    this.left = this.right = this.jetting = false;
    this.cancelAim();
  }
};

function baseCameraDepth() {
  return 17.2 + (camera.aspect < 0.75 ? 4.4 : camera.aspect < 1 ? 2.2 : 0);
}

function resetGame(autoStart = false) {
  seed = CAPTURE ? CAPTURE_SEED : (Math.random() * 4294967296) >>> 0;
  simTime = 0;
  stepCount = 0;
  score = 0;
  chain = 1;
  bestChain = 1;
  coreCount = 0;
  hasLeftHome = false;
  ended = false;
  won = false;
  resultAt = Infinity;
  shake = 0;
  gravityLessons = 0;
  started = autoStart;
  input.clear();
  toastItems.forEach((item) => item.element.remove());
  toastItems = [];
  floats.forEach((item) => item.element.remove());
  floats.length = 0;
  planets.forEach((planet) => { planet.visited = false; planet.core.visible = true; });
  pickups.forEach((pickup) => { pickup.active = true; pickup.mesh.visible = true; });
  particles.forEach((particle) => { particle.life = 0; particle.mesh.visible = false; });
  portal.visible = false;
  Object.assign(player, {
    shield: TUNING.shields, invulnerable: 0, hitFlash: 0, cleanStreak: 0, hits: 0, nearMisses: 0,
    fuel: 1, jetting: false, angularVelocity: 0, runBlend: 0, alive: true
  });
  hazards.reset(0);
  const towardNext = planets[1].center.clone().sub(planets[0].center).normalize();
  player.position.copy(planets[0].center).addScaledVector(towardNext, planets[0].r + PLAYER_RADIUS);
  player.velocity.set(0, 0);
  player.grounded = 0;
  player.gravityPlanet = 0;
  player.lastPlanet = 0;
  player.jumpGrace = 0;
  player.visualAngle = Math.atan2(towardNext.y, towardNext.x);
  cameraTarget.copy(player.position).lerp(planets[0].center, 0.2);
  cameraDepth = baseCameraDepth();
  ui.result.hidden = true;
  ui.result.classList.remove("failed");
  ui.intro.classList.toggle("dismissed", autoStart);
  ui["mission-state"].textContent = "EXPEDITION LIVE";
  if (autoStart) collectCore(0, true);
  demo.reset();
  updateHUD();
  updateVisuals();
}

function stepSimulation(dt) {
  stepCount += 1;
  if (!started) return;
  simTime += dt;
  if (simTime >= resultAt) {
    ui.result.hidden = false;
    resultAt = Infinity;
  }
  player.invulnerable = Math.max(0, player.invulnerable - dt);
  player.hitFlash = Math.max(0, player.hitFlash - dt * 2.4);
  shake = Math.max(0, shake - dt * 1.8);
  if (!ended) {
    demo.update();
    stepPlayer(dt);
  }
  hazards.update({
    now: simTime, dt, position: player.position, velocity: player.velocity, grounded: ended ? -1 : player.grounded,
    gravityPlanet: player.gravityPlanet, angularVelocity: player.angularVelocity, ended
  });
  stepPickups(dt);
  stepParticles(dt);
  stepCamera();
  updateToasts();
}

function stepPlayer(dt) {
  player.jumpGrace = Math.max(0, player.jumpGrace - dt);
  if (input.aiming && player.grounded < 0) input.cancelAim();
  const axis = input.axis();
  if (player.grounded >= 0) {
    const planet = planets[player.grounded];
    const orbit = planet.r + PLAYER_RADIUS;
    const current = Math.atan2(player.position.y - planet.y, player.position.x - planet.x);
    player.angularVelocity = (-axis * RUN_SPEED) / orbit;
    const angle = current + player.angularVelocity * dt;
    player.position.set(planet.x + Math.cos(angle) * orbit, planet.y + Math.sin(angle) * orbit);
    player.velocity.set(Math.sin(angle), -Math.cos(angle)).multiplyScalar(axis * RUN_SPEED);
    player.runBlend = approach(player.runBlend, Math.abs(axis), dt * 5);
    player.jetting = false;
  } else {
    player.angularVelocity = 0;
    let thrust = null;
    if (player.fuel > 0) {
      if (input.jetting) thrust = input.aimWorld.clone().sub(player.position);
      else if (axis) {
        const normal = player.position.clone().sub(planets[player.gravityPlanet].center).normalize();
        thrust = new THREE.Vector2(normal.y, -normal.x).multiplyScalar(axis);
      }
    }
    player.jetting = Boolean(thrust && thrust.lengthSq() > 1e-4);
    if (player.jetting) {
      thrust.normalize();
      player.jetDirection.copy(thrust);
      player.velocity.addScaledVector(thrust, TUNING.jetAccel * dt);
      player.fuel = Math.max(0, player.fuel - dt / TUNING.jetSeconds);
      if (stepCount % 3 === 0) burst(player.position.clone().addScaledVector(thrust, -0.5), 0xffb35c, 1, 0.7);
    }
    const nearest = applyGravity(player.position, player.velocity, dt);
    if (nearest !== player.gravityPlanet) {
      player.gravityPlanet = nearest;
      if (gravityLessons < 2) {
        gravityLessons += 1;
        showToast("GRAVITY SHIFT", `${planets[nearest].name} has the pull`, "⌁");
      }
      tone(180, 0.12, "sine", 0.018);
    }
    player.runBlend = approach(player.runBlend, 0, dt * 4);
    const touched = touchingPlanet(player.position, player.jumpGrace > 0 ? player.lastPlanet : -1);
    if (touched >= 0) landOn(touched);
    else if (stepCount % 4 === 0) burst(player.position.clone().addScaledVector(player.velocity, -0.035), 0x77eedd, 1, 0.18);
  }

  if (nearestPlanet(player.position).distance > 22) {
    const planet = planets[player.lastPlanet];
    const normal = planets[(player.lastPlanet + 1) % planets.length].center.clone().sub(planet.center).normalize();
    player.position.copy(planet.center).addScaledVector(normal, planet.r + PLAYER_RADIUS);
    player.velocity.set(0, 0);
    player.grounded = player.lastPlanet;
    player.gravityPlanet = player.lastPlanet;
    player.fuel = 1;
    input.endJet();
    damage(1, "Lost in the void", player.position, false);
  }
}

const pickupPoint = new THREE.Vector2();
function stepPickups(dt) {
  for (const pickup of pickups) {
    if (!pickup.active) continue;
    pickup.mesh.rotation.y += dt * 2.2;
    pickup.mesh.rotation.z += dt * 1.4;
    pickup.mesh.position.z = 0.38 + Math.sin(simTime * 2.4 + pickup.phase) * 0.08;
    if (ended || player.position.distanceTo(pickupPoint.set(pickup.mesh.position.x, pickup.mesh.position.y)) >= 0.48) continue;
    pickup.active = false;
    pickup.mesh.visible = false;
    score += 120 * chain;
    burst(player.position, 0xffd66f, 7, 1.65);
    tone(760, 0.06, "sine", 0.025);
  }
}

function stepParticles(dt) {
  for (const particle of particles) {
    if (particle.life <= 0) continue;
    particle.life -= dt;
    particle.mesh.position.x += particle.velocity.x * dt;
    particle.mesh.position.y += particle.velocity.y * dt;
    particle.velocity.multiplyScalar(0.96);
    particle.mesh.material.opacity = Math.max(0, particle.life / particle.maxLife);
    particle.mesh.scale.multiplyScalar(0.988);
    if (particle.life <= 0) particle.mesh.visible = false;
  }
}

// Camera and body smoothing run on the fixed step, so a frame depends only on its time.
function stepCamera() {
  const gravityPlanet = planets[player.gravityPlanet];
  const normal = player.position.clone().sub(gravityPlanet.center).normalize();
  player.visualAngle += wrapAngle(Math.atan2(normal.y, normal.x) - player.visualAngle) * 0.16;
  const desiredTarget = player.position.clone().lerp(gravityPlanet.center, player.grounded >= 0 ? 0.23 : 0.12);
  cameraTarget.lerp(desiredTarget, 0.07);
  const desiredDepth = baseCameraDepth() + (player.grounded < 0 && player.alive ? 1.6 : 0);
  cameraDepth += (desiredDepth - cameraDepth) * 0.06;
}

function updateVisuals() {
  playerRoot.position.x = player.position.x;
  playerRoot.position.y = player.position.y;
  playerRoot.rotation.z = player.visualAngle - Math.PI / 2;
  playerRoot.visible = player.alive && (player.invulnerable <= 0 || Math.floor(simTime * 16) % 2 === 0);
  const runWave = Math.sin(simTime * 11) * player.runBlend;
  leftLeg.rotation.z = runWave * 0.48;
  rightLeg.rotation.z = -runWave * 0.48;
  leftArm.rotation.z = -0.28 - runWave * 0.28;
  rightArm.rotation.z = 0.28 + runWave * 0.28;
  torso.position.y = 0.17 + Math.abs(Math.sin(simTime * 11)) * 0.025 * player.runBlend + Math.sin(simTime * 2.2) * 0.012;
  head.rotation.z = Math.sin(simTime * 1.6) * 0.025;

  planets.forEach((planet, index) => {
    planet.core.rotation.z = simTime * (index % 2 ? -0.9 : 0.9);
    planet.core.children[0].rotation.x = simTime * 1.2;
    planet.atmosphere.scale.setScalar(planet.r * (1.074 + Math.sin(simTime * 1.4 + index) * 0.004));
  });
  portal.rotation.z = simTime * 0.72;
  portalInner.rotation.z = -simTime * 1.45;
  portal.scale.setScalar(1 + Math.sin(simTime * 2.4) * 0.055);
  starfield.rotation.z = simTime * 0.0008;

  const gravityPlanet = planets[player.gravityPlanet];
  gravityHalo.position.x = gravityPlanet.x;
  gravityHalo.position.y = gravityPlanet.y;
  gravityHalo.scale.setScalar(gravityPlanet.r * (1.19 + Math.sin(simTime * 1.8) * 0.012));
  gravityHalo.material.color.setHex(gravityPlanet.accent);

  updatePlayerEffects();
  updateAimPreview();
  hazards.render(simTime);

  const wobble = shake * shake * 0.9;
  camera.position.set(cameraTarget.x + Math.sin(simTime * 61.3) * wobble, cameraTarget.y + Math.cos(simTime * 47.9) * wobble, cameraDepth);
  camera.lookAt(cameraTarget.x, cameraTarget.y, 0);
  camera.updateMatrixWorld();
  updateDemoCursor();
}

function updatePlayerEffects() {
  const airborne = player.grounded < 0 && player.alive && !ended;
  shieldBubble.visible = player.alive && player.invulnerable > 0;
  if (shieldBubble.visible) {
    const k = player.invulnerable / TUNING.invulnerable;
    shieldBubble.position.set(player.position.x, player.position.y, 0.45);
    shieldBubble.scale.setScalar(0.64 + (1 - k) * 0.14);
    shieldBubble.material.color.setHex(player.hitFlash > 0.35 ? 0xff6b6b : 0x7ffff0);
    shieldBubble.material.opacity = 0.1 + 0.24 * k;
  }
  jetFlame.visible = airborne && player.jetting;
  if (jetFlame.visible) {
    const direction = player.jetDirection;
    jetFlame.position.set(player.position.x - direction.x * 0.62, player.position.y - direction.y * 0.62, 0.4);
    jetFlame.rotation.set(0, 0, Math.atan2(direction.x, -direction.y));
    jetFlame.scale.set(1, 0.8 + 0.35 * Math.abs(Math.sin(simTime * 47)), 1);
  }
  fuelRing.visible = fuelTrack.visible = airborne;
  if (airborne) {
    fuelRing.position.set(player.position.x, player.position.y, 0.2);
    fuelTrack.position.copy(fuelRing.position);
    fuelRing.geometry.setDrawRange(0, 6 * Math.round(player.fuel * FUEL_SEGMENTS));
    fuelRing.material.color.setHex(player.fuel < 0.25 ? 0xff7a5c : 0xffc75b);
  }
}

function updateAimPreview() {
  aimPreview.visible = false;
  if (!input.aiming || player.grounded < 0 || ended) return;
  const normal = player.position.clone().sub(planets[player.grounded].center).normalize();
  const start = player.position.clone().addScaledVector(normal, 0.055);
  const velocity = launchVelocity(input.aimWorld, input.axis());
  let count = 0;
  predictLanding(start, velocity, PREVIEW_POINTS * 2, player.grounded, 13, (point, step) => {
    if (step % 2 !== 0) return;
    const fade = 1 - count / PREVIEW_POINTS;
    previewPositions.set([point.x, point.y, 0], count * 3);
    previewColors.set([0.55 * fade, fade, 0.94 * fade], count * 3);
    count += 1;
  });
  previewGeometry.setDrawRange(0, count);
  previewGeometry.attributes.position.needsUpdate = true;
  previewGeometry.attributes.color.needsUpdate = true;
  aimPreview.visible = count > 0;
}

function updateHUD() {
  ui.score.textContent = String(Math.round(score)).padStart(6, "0");
  ui.chain.textContent = String(chain);
  ui["core-count"].textContent = `${coreCount} / ${planets.length}`;
  [...ui["core-track"].children].forEach((bar, index) => bar.classList.toggle("active", index < coreCount));
  [...ui["shield-pips"].children].forEach((pip, index) => pip.classList.toggle("on", index < player.shield));
  ui["shield-label"].textContent = `${player.shield} / ${TUNING.shields}`;
  ui["shield-panel"].classList.toggle("critical", player.shield === 1);
  ui["damage-flash"].style.opacity = String(Math.max(player.hitFlash * 0.95, player.shield === 1 && !ended ? 0.32 : 0));
  ui["gravity-name"].textContent = planets[player.gravityPlanet].name;
  const gravityDistance = nearestPlanet(player.position).distance;
  ui["gravity-meter-fill"].style.width = `${clamp(100 - gravityDistance * 11, 18, 100)}%`;
  const airborne = player.grounded < 0 && !ended;
  ui.controls.classList.toggle("airborne", airborne);
  ui["flight-badge"].classList.toggle("airborne", airborne);
  ui["flight-state"].textContent = ended ? (won ? "LANDED HOME" : "SIGNAL LOST") : airborne ? (player.jetting ? "JETTING" : "IN TRANSIT") : "GROUNDED";
  ui["speed-readout"].textContent = `${player.velocity.length().toFixed(1)} u/s · JET ${Math.round(player.fuel * 100)}%`;
  if (started && !ended) ui["mission-state"].textContent = `THREAT LEVEL ${hazards.level.value + 1}`;
  if (coreCount === planets.length) {
    ui["objective-title"].textContent = "Return to the home beacon";
    ui["objective-copy"].textContent = "Mines circle MOSS-7. Time your landing.";
  } else {
    ui["objective-title"].textContent = "Wake the five world cores";
    ui["objective-copy"].textContent = "Mines guard every sleeping core. Dodge, land, wake it.";
  }
}

function renderFrame() {
  updateVisuals();
  updateHUD();
  updateFloats();
  renderer.render(scene, camera);
}

function screenToWorld(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(ndc, camera);
  const point = new THREE.Vector3();
  raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), point);
  return new THREE.Vector2(point.x, point.y);
}

function worldToScreen(world) {
  const projected = new THREE.Vector3(world.x, world.y, 0.7).project(camera);
  return { x: (projected.x * 0.5 + 0.5) * window.innerWidth, y: (-projected.y * 0.5 + 0.5) * window.innerHeight };
}

// Scripted pilot for ?capture: tours each world, sidesteps meteor strikes, jets toward its target.
const demo = {
  route: [1, 2, 3, 4, 0], routeIndex: 0, target: 1, phase: "tour", phaseStart: 0,
  landedPlanet: 0, tourDirection: 1, cursorWorld: null, cursorElement: null,
  reset() {
    this.routeIndex = 0;
    this.target = 1;
    this.phase = "tour";
    this.phaseStart = 0;
    this.landedPlanet = 0;
    this.tourDirection = 1;
    this.cursorWorld = null;
    this.cursorElement = ui["move-right"];
    ui["demo-cursor"].classList.toggle("visible", CAPTURE);
  },
  press(axis) {
    input.setMove(-1, axis < 0);
    input.setMove(1, axis > 0);
    if (!axis) return;
    this.cursorElement = axis > 0 ? ui["move-right"] : ui["move-left"];
    this.cursorWorld = null;
  },
  beginTour(planetIndex) {
    input.clear();
    this.landedPlanet = planetIndex;
    this.phase = "tour";
    this.phaseStart = simTime;
    this.tourDirection = this.routeIndex % 2 === 0 ? 1 : -1;
  },
  dodge() {
    const planet = planets[player.grounded];
    const offset = player.position.clone().sub(planet.center);
    const angle = Math.atan2(offset.y, offset.x);
    for (const zone of hazards.zones) {
      if (!zone.active || zone.impacted || zone.planet !== player.grounded || zone.impactAt - simTime > 1.25) continue;
      const gap = wrapAngle(angle - zone.angle);
      if (Math.abs(gap) > ZONE_HALF + 0.24) continue;
      if (this.phase === "aim") {
        input.endAim(planets[this.target].center);
        this.phase = "flight";
        return true;
      }
      const axis = gap >= 0 ? -1 : 1;
      if (this.phase === "tour") this.tourDirection = axis;
      else this.phaseStart = simTime;
      this.press(axis);
      return true;
    }
    return false;
  },
  fly() {
    this.phase = "flight";
    this.cursorElement = null;
    const target = planets[this.target];
    const grace = Math.max(0, Math.ceil(player.jumpGrace / STEP - 1e-9) - 1);
    const landing = predictLanding(player.position, player.velocity, 110, player.lastPlanet, grace);
    const far = player.position.distanceTo(target.center) > target.r + 0.9;
    if (landing !== this.target && player.fuel > 0.02 && far) {
      const aim = player.position.clone().lerp(target.center, 0.55);
      if (input.jetting) input.updateAim(aim);
      else input.beginAim(aim, "demo");
      this.cursorWorld = aim;
    } else {
      if (input.jetting) input.endJet();
      this.cursorWorld = player.position;
    }
  },
  update() {
    if (!CAPTURE || !started || ended) return;
    if (player.grounded < 0) {
      this.fly();
      return;
    }
    if (input.jetting) input.endJet();
    if (player.grounded !== this.landedPlanet) {
      if (player.grounded === this.target) this.routeIndex += 1;
      this.target = this.route[this.routeIndex] ?? 0;
      this.beginTour(player.grounded);
    } else if (this.phase === "flight") {
      input.clear();
      this.phase = "align";
      this.phaseStart = simTime;
    }
    if (this.routeIndex >= this.route.length || this.dodge()) return;
    if (this.phase === "tour") {
      if (simTime - this.phaseStart < TOUR_SECONDS) {
        this.press(this.tourDirection);
        return;
      }
      input.clear();
      this.phase = "align";
      this.phaseStart = simTime;
    }
    if (this.phase === "align") {
      const planet = planets[player.grounded];
      const desired = Math.atan2(planets[this.target].y - planet.y, planets[this.target].x - planet.x);
      const current = Math.atan2(player.position.y - planet.y, player.position.x - planet.x);
      const difference = wrapAngle(desired - current);
      if (Math.abs(difference) > 0.08 && simTime - this.phaseStart < 2.3) {
        this.press(difference > 0 ? -1 : 1);
        return;
      }
      input.clear();
      this.phase = "aim";
      this.phaseStart = simTime;
      input.beginAim(player.position, "demo");
      this.cursorElement = null;
    }
    if (this.phase === "aim") {
      const progress = clamp((simTime - this.phaseStart) / 0.72, 0, 1);
      const target = planets[this.target].center;
      const eased = 1 - Math.pow(1 - progress, 3);
      const pointer = player.position.clone().lerp(target, 0.35 + eased * 0.65);
      input.updateAim(pointer);
      this.cursorWorld = pointer;
      if (progress >= 1) {
        input.endAim(target);
        this.phase = "flight";
        this.phaseStart = simTime;
      }
    }
  }
};

function updateDemoCursor() {
  if (!CAPTURE) return;
  let position;
  if (demo.cursorWorld) position = worldToScreen(demo.cursorWorld);
  else if (demo.cursorElement) {
    const rect = demo.cursorElement.getBoundingClientRect();
    position = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  } else position = worldToScreen(player.position);
  ui["demo-cursor"].style.transform = `translate(${position.x}px, ${position.y}px) rotate(${simTime * 90}deg)`;
}

function bindHold(element, direction) {
  const press = (event) => {
    event.preventDefault();
    element.setPointerCapture?.(event.pointerId);
    element.classList.add("pressed");
    input.setMove(direction, true);
    tone(145, 0.035, "sine", 0.012);
  };
  const release = (event) => {
    event.preventDefault();
    element.classList.remove("pressed");
    input.setMove(direction, false);
  };
  element.addEventListener("pointerdown", press);
  element.addEventListener("pointerup", release);
  element.addEventListener("pointercancel", release);
  element.addEventListener("lostpointercapture", release);
}
bindHold(ui["move-left"], -1);
bindHold(ui["move-right"], 1);
ui["jump-button"].addEventListener("pointerdown", (event) => { event.preventDefault(); ui["jump-button"].classList.add("pressed"); input.hop(); });
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) ui["jump-button"].addEventListener(type, () => ui["jump-button"].classList.remove("pressed"));

const holdsPointer = (event) => (input.aiming || input.jetting) && input.pointerId === event.pointerId;
renderer.domElement.addEventListener("pointerdown", (event) => {
  if (input.beginAim(screenToWorld(event.clientX, event.clientY), event.pointerId)) renderer.domElement.setPointerCapture(event.pointerId);
});
renderer.domElement.addEventListener("pointermove", (event) => {
  if (holdsPointer(event)) input.updateAim(screenToWorld(event.clientX, event.clientY));
});
renderer.domElement.addEventListener("pointerup", (event) => {
  if (holdsPointer(event)) input.endAim(screenToWorld(event.clientX, event.clientY));
});
renderer.domElement.addEventListener("pointercancel", () => {
  input.jetting = false;
  input.cancelAim();
});

window.addEventListener("keydown", (event) => {
  if (["ArrowLeft", "ArrowRight", "Space", "KeyA", "KeyD"].includes(event.code)) event.preventDefault();
  if (event.code === "ArrowLeft" || event.code === "KeyA") input.setMove(-1, true);
  if (event.code === "ArrowRight" || event.code === "KeyD") input.setMove(1, true);
  if (event.code === "Space" && !event.repeat) input.hop();
});
window.addEventListener("keyup", (event) => {
  if (event.code === "ArrowLeft" || event.code === "KeyA") input.setMove(-1, false);
  if (event.code === "ArrowRight" || event.code === "KeyD") input.setMove(1, false);
});
window.addEventListener("blur", () => input.clear());
ui["sound-toggle"].addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  ui["sound-icon"].textContent = soundEnabled ? "♪" : "×";
});
ui["start-button"].addEventListener("click", () => {
  started = true;
  ui.intro.classList.add("dismissed");
  collectCore(0);
  tone(440, 0.16, "triangle", 0.05);
});
ui["restart-button"].addEventListener("click", () => resetGame(true));

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", () => { resize(); renderFrame(); }, { passive: true });

resize();
resetGame(CAPTURE);

if (CAPTURE) {
  window.render = (time) => {
    const targetSeconds = Number.isFinite(time) ? (time > 120 ? time / 1000 : Math.max(0, time)) : 0;
    if (targetSeconds + STEP * 0.5 < simTime) resetGame(true);
    const targetStep = Math.floor(targetSeconds / STEP + 1e-7);
    while (stepCount < targetStep) stepSimulation(STEP);
    renderFrame();
  };
  window.render(0);
} else {
  renderFrame();
  let previous = performance.now() / 1000;
  let accumulator = 0;
  function frame(nowMs) {
    const now = nowMs / 1000;
    accumulator += Math.min(0.1, now - previous);
    previous = now;
    while (accumulator >= STEP) {
      stepSimulation(STEP);
      accumulator -= STEP;
    }
    renderFrame();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
