import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

// ═══════════════════════════════════════════════════════════════════
// TWEAK — ROOM & DOOR DIMENSIONS (safe to adjust; changes carry to every room)
// ═══════════════════════════════════════════════════════════════════
export const ROOM_SIZE   = 8;    // floor is ROOM_SIZE × ROOM_SIZE
export const ROOM_HEIGHT = 4;    // ceiling height
const DOOR_W             = 2.5;  // doorway opening width (must be ≤ corridor width)
const DOOR_H             = 2.7;  // doorway opening height

// TWEAK — TV SCREEN POSITION (the chat canvas)
// Local Z of screen — negative pushes it toward the back (-Z) wall. Monitor front
// face sits at local.z = -3.02, so screen at -2.95 is just in front of the monitor.
const SCREEN_Z        = -2.95;
const SCREEN_WIDTH    = 3;
const SCREEN_HEIGHT   = 2;
const SCREEN_Y        = 2;      // vertical center of the screen

// TWEAK — TV GLOW LIGHT
const SCREEN_GLOW_COLOR     = 0x6666ff;
const SCREEN_GLOW_INTENSITY = 2;
const SCREEN_GLOW_RANGE     = 5;

// TWEAK — MONITOR BOX (the black rectangle the screen sits in front of)
const MONITOR_Z    = -3.12; // local z (box depth 0.2 → front face at -3.02)
const MONITOR_WIDTH  = 3.2;
const MONITOR_HEIGHT = 2.2;
const MONITOR_DEPTH  = 0.2;

// TWEAK — DESK
const DESK_Z = -2.5;

function wallCanvasMaterial() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#183132');   // dark (top)
  g.addColorStop(0.3, '#183031'); // light (middle)
  g.addColorStop(0.7, '#183031'); // light (middle)
  g.addColorStop(1, '#183132');   // dark (bottom)
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  return new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide });
}

function floorCanvasMaterial() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 20, 128, 128, 180);
  g.addColorStop(0, '#000000');
  g.addColorStop(1, '#000000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return new THREE.MeshStandardMaterial({ map: tex });
}

// TWEAK — MATERIAL COLORS (change these freely; wall/floor gradients live in the functions above)
export const sharedMaterials = {
  wall:     wallCanvasMaterial(),
  floor:    floorCanvasMaterial(),
  ceiling:  new THREE.MeshStandardMaterial({ color: 0x15181e }),
  prop:     new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.9 }),
  propDark: new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8 }),
  monitor:  new THREE.MeshStandardMaterial({ color: 0x111111 }),
};

function buildWall(group, localBoxes, { axis, offset, facing, width, height, door, material }) {
  const push = (lx, ly, lz, sx, sy, sz) => {
    localBoxes.push({
      pos: new THREE.Vector3(lx, ly, lz),
      size: new THREE.Vector3(sx, sy, sz),
    });
  };

  if (!door) {
    const geo = new THREE.PlaneGeometry(width, height);
    const mesh = new THREE.Mesh(geo, material);
    if (axis === 'x') {
      mesh.position.set(0, height / 2, offset);
      mesh.rotation.y = facing === 1 ? Math.PI : 0;
      push(0, height / 2, offset, width, height, 0.3);
    } else {
      mesh.position.set(offset, height / 2, 0);
      mesh.rotation.y = facing === 1 ? -Math.PI / 2 : Math.PI / 2;
      push(offset, height / 2, 0, 0.3, height, width);
    }
    group.add(mesh);
    return;
  }

  const dW = door.width ?? DOOR_W;
  const dH = door.height ?? DOOR_H;
  const jambW = (width - dW) / 2;
  const jambCenter = (dW + jambW) / 2;

  const makePlane = (w, h, axisOffset, y) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mesh = new THREE.Mesh(geo, material);
    if (axis === 'x') {
      mesh.position.set(axisOffset, y, offset);
      mesh.rotation.y = facing === 1 ? Math.PI : 0;
    } else {
      mesh.position.set(offset, y, axisOffset);
      mesh.rotation.y = facing === 1 ? -Math.PI / 2 : Math.PI / 2;
    }
    group.add(mesh);
  };

  makePlane(jambW, height, -jambCenter, height / 2);
  makePlane(jambW, height, +jambCenter, height / 2);
  const headerH = height - dH;
  if (headerH > 0) {
    makePlane(dW, headerH, 0, dH + headerH / 2);
  }

  if (axis === 'x') {
    push(-jambCenter, height / 2, offset, jambW, height, 0.3);
    push(+jambCenter, height / 2, offset, jambW, height, 0.3);
  } else {
    push(offset, height / 2, -jambCenter, 0.3, height, jambW);
    push(offset, height / 2, +jambCenter, 0.3, height, jambW);
  }

  if (door.sealed) {
    makePlane(dW, dH, 0, dH / 2);
    if (axis === 'x') push(0, dH / 2, offset, dW, dH, 0.8);
    else              push(offset, dH / 2, 0, 0.8, dH, dW);
  }
}

export function createRoom({ doors = {}, scene }) {
  const group = new THREE.Group();
  const H = ROOM_HEIGHT;
  const S = ROOM_SIZE;

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(S, S), sharedMaterials.floor);
  floor.rotation.x = -Math.PI / 2;
  group.add(floor);

  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(S, S), sharedMaterials.ceiling);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = H;
  group.add(ceil);

  const localBoxes = [];

  buildWall(group, localBoxes, { axis: 'x', offset: -S / 2, facing: 1, width: S, height: H, door: doors['-z'], material: sharedMaterials.wall });
  buildWall(group, localBoxes, { axis: 'x', offset: +S / 2, facing: -1, width: S, height: H, door: doors['+z'], material: sharedMaterials.wall });
  buildWall(group, localBoxes, { axis: 'z', offset: -S / 2, facing: -1, width: S, height: H, door: doors['-x'], material: sharedMaterials.wall });
  buildWall(group, localBoxes, { axis: 'z', offset: +S / 2, facing: 1, width: S, height: H, door: doors['+x'], material: sharedMaterials.wall });

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, 512, 512);
  const texture = new THREE.CanvasTexture(canvas);

  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(SCREEN_WIDTH, SCREEN_HEIGHT),
    new THREE.MeshBasicMaterial({ map: texture })
  );
  screen.position.set(0, SCREEN_Y, SCREEN_Z);
  group.add(screen);

  const glowLight = new THREE.PointLight(SCREEN_GLOW_COLOR, SCREEN_GLOW_INTENSITY, SCREEN_GLOW_RANGE);
  glowLight.position.set(0, SCREEN_Y, SCREEN_Z + 0.9);
  group.add(glowLight);

  scene.add(group);
  return {
    group,
    screen,
    screenCtx: ctx,
    screenTexture: texture,
    glowLight,
    localBoxes,
  };
}

export function createProps({ group, localBoxes }) {
  const desk = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.1, 1.2), sharedMaterials.prop);
  desk.position.set(0, 1, DESK_Z);
  group.add(desk);
  localBoxes.push({ pos: desk.position.clone(), size: new THREE.Vector3(2.7, 1, 1.4) });

  for (const dx of [-1.1, 1.1]) {
    for (const dz of [-0.45, 0.45]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1, 0.12), sharedMaterials.propDark);
      leg.position.set(dx, 0.5, DESK_Z + dz);
      group.add(leg);
    }
  }
  const monitor = new THREE.Mesh(
    new THREE.BoxGeometry(MONITOR_WIDTH, MONITOR_HEIGHT, MONITOR_DEPTH),
    sharedMaterials.monitor
  );
  monitor.position.set(0, SCREEN_Y, MONITOR_Z);
  group.add(monitor);
}

function buildCorridorSegment({ from, to, width, height, scene, openStart = false, openEnd = false }) {
  const group = new THREE.Group();
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.001) return null;

  const midX = (from.x + to.x) / 2;
  const midZ = (from.z + to.z) / 2;
  const yaw = Math.atan2(dz, dx);

  group.position.set(midX, 0, midZ);
  group.rotation.y = yaw;

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(length, width), sharedMaterials.floor);
  floor.rotation.x = -Math.PI / 2;
  group.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(length, width), sharedMaterials.ceiling);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = height;
  group.add(ceil);

  const localBoxes = [];
  const makeSideWall = (zOffset, facing) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(length, height), sharedMaterials.wall);
    mesh.position.set(0, height / 2, zOffset);
    mesh.rotation.y = facing === 1 ? Math.PI : 0;
    group.add(mesh);
    localBoxes.push({
      pos: new THREE.Vector3(0, height / 2, zOffset),
      size: new THREE.Vector3(length, height, 0.3),
    });
  };
  makeSideWall(-width / 2, 1);
  makeSideWall(+width / 2, -1);

  const capEnd = (xOffset, facing) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), sharedMaterials.wall);
    mesh.position.set(xOffset, height / 2, 0);
    mesh.rotation.y = facing === 1 ? -Math.PI / 2 : Math.PI / 2;
    group.add(mesh);
    localBoxes.push({
      pos: new THREE.Vector3(xOffset, height / 2, 0),
      size: new THREE.Vector3(0.3, height, width),
    });
  };
  if (!openStart) capEnd(-length / 2, -1);
  if (!openEnd)   capEnd(+length / 2, 1);

  scene.add(group);
  return {
    group,
    colliderGroup: {
      origin: new THREE.Vector3(midX, 0, midZ),
      yaw,
      boxes: localBoxes,
    },
  };
}

export function createCurvedCorridor({
  from, to,
  outwardFrom = null, outwardTo = null,
  segments = 6, bulge = -3, tangentStrength = 0.45,
  width = 2.5, height = 2.8, scene,
}) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const chordLen = Math.hypot(dx, dz) || 1;

  let sample;
  if (outwardFrom && outwardTo) {
    const k = chordLen * tangentStrength;
    const c1 = new THREE.Vector3(from.x + outwardFrom.x * k, 0, from.z + outwardFrom.z * k);
    const c2 = new THREE.Vector3(to.x + outwardTo.x * k, 0, to.z + outwardTo.z * k);
    sample = (t) => {
      const u = 1 - t;
      const b0 = u*u*u, b1 = 3*u*u*t, b2 = 3*u*t*t, b3 = t*t*t;
      return new THREE.Vector3(
        b0*from.x + b1*c1.x + b2*c2.x + b3*to.x, 0,
        b0*from.z + b1*c1.z + b2*c2.z + b3*to.z,
      );
    };
  } else {
    const perpX = -dz / chordLen;
    const perpZ =  dx / chordLen;
    const midX = (from.x + to.x) / 2;
    const midZ = (from.z + to.z) / 2;
    const ctrl = new THREE.Vector3(midX + perpX * bulge, 0, midZ + perpZ * bulge);
    sample = (t) => {
      const u = 1 - t;
      return new THREE.Vector3(
        u*u*from.x + 2*u*t*ctrl.x + t*t*to.x, 0,
        u*u*from.z + 2*u*t*ctrl.z + t*t*to.z,
      );
    };
  }

  const visualSteps = Math.max(segments * 4, 16);
  const pts = [];
  for (let i = 0; i <= visualSteps; i++) pts.push(sample(i / visualSteps));

  const perps = pts.map((_, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const tx = b.x - a.x, tz = b.z - a.z;
    const len = Math.hypot(tx, tz) || 1;
    return { x: -tz / len, z: tx / len };
  });

  const buildRibbon = (vertsPerSection, material) => {
    const geo = new THREE.BufferGeometry();
    const positions = [];
    const uvs = [];
    const indices = [];
    let cumLen = 0;
    for (let i = 0; i <= visualSteps; i++) {
      if (i > 0) {
        const dx = pts[i].x - pts[i - 1].x;
        const dz = pts[i].z - pts[i - 1].z;
        cumLen += Math.hypot(dx, dz);
      }
      const section = vertsPerSection(pts[i], perps[i]);
      for (const v of section) {
        positions.push(v.x, v.y, v.z);
        uvs.push(cumLen / width, v.u ?? 0);
      }
    }
    const vps = 2;
    for (let i = 0; i < visualSteps; i++) {
      const a = i * vps, b = a + 1, c = a + vps, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, material);
  };

  const halfW = width / 2;
  const H = height;
  const floor = buildRibbon((p, n) => [{ x: p.x - n.x * halfW, y: 0, z: p.z - n.z * halfW, u: 0 }, { x: p.x + n.x * halfW, y: 0, z: p.z + n.z * halfW, u: 1 }], sharedMaterials.floor);
  const ceil = buildRibbon((p, n) => [{ x: p.x + n.x * halfW, y: H, z: p.z + n.z * halfW, u: 0 }, { x: p.x - n.x * halfW, y: H, z: p.z - n.z * halfW, u: 1 }], sharedMaterials.ceiling);
  const rightWall = buildRibbon((p, n) => [{ x: p.x + n.x * halfW, y: 0, z: p.z + n.z * halfW, u: 0 }, { x: p.x + n.x * halfW, y: H, z: p.z + n.z * halfW, u: 1 }], sharedMaterials.wall);
  const leftWall = buildRibbon((p, n) => [{ x: p.x - n.x * halfW, y: H, z: p.z - n.z * halfW, u: 1 }, { x: p.x - n.x * halfW, y: 0, z: p.z - n.z * halfW, u: 0 }], sharedMaterials.wall);

  const corridorGroup = new THREE.Group();
  corridorGroup.add(floor, ceil, rightWall, leftWall);
  const hallwayLight = new THREE.PointLight(0xff0000, 10, 30);
  hallwayLight.position.set(0, 3, 0);
  corridorGroup.add(hallwayLight);
  scene.add(corridorGroup);

  return {
    colliderGroups: [{ type: 'tube', points: pts, radius: halfW }],
  };
}

// ═══════════════════════════════════════════════════════════════════
// TWEAK — WALL IMAGES (Room 3+ "stuck to the wall" photos)
// ═══════════════════════════════════════════════════════════════════
const WALL_IMAGE_HEIGHT = 0.9;   // base plane height in world units; width scales by image aspect
const WALL_IMAGE_Y_BASE = 1.8;   // vertical center (eye-ish level)
const WALL_IMAGE_Y_JITTER = 1.2; // random ± jitter around Y_BASE
const WALL_IMAGE_INSET  = 0.06;  // offset from wall surface to prevent z-fighting
const WALL_IMAGE_TILT   = 0.12;  // max random roll (radians) per image, 0 = all upright
const DOORWAY_KEEPOUT_Z = 1.7;   // on -X/+X walls, no images within this |z| of center (doorway zone)

const WALL_IMAGE_PADDING  = 0.08; // min gap between neighboring images (world units)
const WALL_IMAGE_MAX_TRIES = 30;  // rejection-sampling attempts before we skip this image

// Place `count` image planes randomly on the room's interior walls (skips the
// TV wall). `textures` is an array of preloaded THREE.Textures. `rand` is the
// seeded PRNG so layout is deterministic per seed.
export function createWallImages({ group, count, rand, textures }) {
  if (!textures?.length || count <= 0) return;
  const S = ROOM_SIZE;

  // Each wall is treated as its own 2D AABB space (u = along-wall, v = vertical).
  // We reject placements that overlap already-placed rects on the same wall, with
  // WALL_IMAGE_PADDING breathing room. If no slot found in MAX_TRIES attempts, skip.
  const placed = [[], [], []]; // per-wall: 0=+Z, 1=-X, 2=+X
  const recentTextures = [];
  const overlaps = (wall, u, v, hu, hv) => {
    for (const r of placed[wall]) {
      if (Math.abs(u - r.u) < hu + r.hu + WALL_IMAGE_PADDING &&
          Math.abs(v - r.v) < hv + r.hv + WALL_IMAGE_PADDING) return true;
    }
    return false;
  };
  const hasNearbyDuplicate = (wall, u, v, hu, hv, tex) => {
    for (const r of placed[wall]) {
      if (r.tex !== tex) continue;
      if (Math.abs(u - r.u) < hu + r.hu + 0.9 &&
          Math.abs(v - r.v) < hv + r.hv + 0.9) return true;
    }
    return false;
  };
  const pickTexture = () => {
    if (textures.length <= 1) return textures[0];
    for (let tries = 0; tries < 8; tries++) {
      const tex = textures[Math.floor(rand() * textures.length)];
      if (!recentTextures.includes(tex)) return tex;
    }
    return textures[Math.floor(rand() * textures.length)];
  };

  for (let i = 0; i < count; i++) {
    let placedIt = false;
    for (let tries = 0; tries < WALL_IMAGE_MAX_TRIES && !placedIt; tries++) {
      const tex = pickTexture();
      const img = tex.image;
      const aspect = (img && img.width && img.height) ? (img.width / img.height) : 1;
      const h  = WALL_IMAGE_HEIGHT;
      const w  = h * aspect;
      const hu = w / 2;
      const hv = h / 2;

      // Per-wall usable v range (vertical) — leave a little floor/ceiling breathing room.
      const vMin = 0.2 + hv;
      const vMax = ROOM_HEIGHT - 0.2 - hv;
      if (vMax <= vMin) continue; // image too tall for the room — give up

      // Pick wall: 0 = +Z (outer), 1 = -X, 2 = +X. Never -Z (TV wall).
      const wall = Math.floor(rand() * 3);
      let u, px, pz, rotY;

      if (wall === 0) {
        // +Z wall: u runs along X ∈ [-(S/2 - hu - 0.2), +(S/2 - hu - 0.2)]
        const uMax = S / 2 - hu - 0.2;
        if (uMax <= -uMax) continue;
        u = (rand() * 2 - 1) * uMax;
        px = u;
        pz = S / 2 - WALL_IMAGE_INSET;
        rotY = Math.PI;
      } else {
        // -X/+X wall: u runs along Z, split into two bands either side of the doorway.
        const bandMin = DOORWAY_KEEPOUT_Z + hu;
        const bandMax = S / 2 - hu - 0.2;
        if (bandMax <= bandMin) continue;
        const side = rand() < 0.5 ? -1 : 1;
        u = side * (bandMin + rand() * (bandMax - bandMin));
        pz = u;
        if (wall === 1) { px = -S / 2 + WALL_IMAGE_INSET; rotY = Math.PI / 2; }
        else            { px =  S / 2 - WALL_IMAGE_INSET; rotY = -Math.PI / 2; }
      }

      const v = vMin + rand() * (vMax - vMin);
      if (overlaps(wall, u, v, hu, hv)) continue;
      if (hasNearbyDuplicate(wall, u, v, hu, hv, tex)) continue;

      placed[wall].push({ u, v, hu, hv, tex });
      recentTextures.push(tex);
      if (recentTextures.length > Math.min(6, textures.length - 1)) recentTextures.shift();
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true })
      );
      mesh.position.set(px, v, pz);
      mesh.rotation.set(0, rotY, (rand() - 0.5) * WALL_IMAGE_TILT * 2);
      group.add(mesh);
      placedIt = true;
    }
  }
}

let _gltfLoader = null;

function getGLTFLoader() {
  if (_gltfLoader) return _gltfLoader;
  _gltfLoader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
  _gltfLoader.setDRACOLoader(draco);
  return _gltfLoader;
}

export function createHotdogSilhouette() {
  const group = new THREE.Group();
  group.userData.mixer = null;

  getGLTFLoader().load(`${import.meta.env.BASE_URL}hotdog-new.glb`, (gltf) => {
    const model = gltf.scene;
    model.scale.setScalar(3.0);
    model.rotation.y = -Math.PI / 2;
    group.add(model);

    if (gltf.animations && gltf.animations.length) {
      const mixer = new THREE.AnimationMixer(model);
      const action = mixer.clipAction(gltf.animations[0]);
      action.play();
      group.userData.mixer = mixer;
    }
  });

  return group;
}

export function createCameraButton() {
  const group = new THREE.Group();

  const buttonBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.35, 0.45, 0.12),
    new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8 })
  );
  buttonBase.position.set(0, 0, 0.06);
  group.add(buttonBase);

  const buttonTop = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, 0.1, 16),
    new THREE.MeshStandardMaterial({ color: 0xcc0000, roughness: 0.4, emissive: 0x440000 })
  );
  buttonTop.rotation.x = Math.PI / 2;
  buttonTop.position.set(0, 0, 0.16);
  buttonTop.userData.isInteractable = true;
  buttonTop.userData.interactionType = 'camera';
  group.add(buttonTop);

  group.userData.isInteractable = true;
  group.userData.interactionType = 'camera';

  return group;
}
