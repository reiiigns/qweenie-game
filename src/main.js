import * as THREE from 'three';
import { createPlayer } from './player.js';
import { createSeededRandom } from './seed.js';
import { createChatSystem } from './chatSystem.js';
import { chatData } from './chatData.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { createAudioSystem } from './audioSystem.js';
import { createRoomController } from './roomController.js';

// -------------------- UTIL --------------------
function hashString(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}
let nextMessageDelay = 500 + Math.random() * 1500;
const emotes = {
  ':smile:': '🙂',
  ':skull:': '☠',
  ':glitch:': '⟡',
  ':eye:': '👁',
};

function parseEmotes(text) {
  return text.replace(/:\w+:/g, (match) => emotes[match] || match);
}

function getUserColor(name) {
  const colors = [
    '#9146FF',
    '#FF4D6D',
    '#4CC9F0',
    '#80FFDB',
    '#F9C74F',
    '#B5179E',
    '#43AA8B',
  ];
  return colors[hashString(name) % colors.length];
}

function pick(list, r) {
  return list[Math.floor(r() * list.length)];
}

// -------------------- CORE --------------------
RectAreaLightUniformsLib.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a0a);
scene.fog = new THREE.FogExp2(0x0a0a0a, 0.08);

const camera = new THREE.PerspectiveCamera(
  75,
  window.innerWidth / window.innerHeight,
  0.1,
  1000
);
camera.position.y = 1.6;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

// -------------------- SYSTEMS --------------------
const rand = createSeededRandom(Date.now());
const player = createPlayer(camera);
scene.add(player.object);

const chatSystem = createChatSystem(scene, rand);
const audioSystem = createAudioSystem(rand);
audioSystem.setRoom(0);

const roomController = createRoomController({
  rand,
  chatData,
  audioSystem,
  chatSystem,
});

// -------------------- PROGRESSION STATE --------------------
// One username becomes the "chosen one" — the final entity in Room 5.
const seedUser = pick(chatData.usernames, rand);
audioSystem.setSeedUser?.(seedUser);
console.log('[seed user]', seedUser);

const progression = {
  seedUser,
  seedPhrases: [],      // ring buffer of recent things the seed user "said"
  lastPlayerPos: new THREE.Vector3(),
  lastMoveTime: 0,
  idleSeconds: 0,
  roomEnteredAt: 0,
  dontMove: { state: 'idle', startedAt: 0 }, // Room 5 signature beat
};

function rememberSeedPhrase(text) {
  progression.seedPhrases.push(text);
  if (progression.seedPhrases.length > 6) progression.seedPhrases.shift();
}

// -------------------- LIGHT --------------------
const ambient = new THREE.AmbientLight(0x555566, 0.25);
scene.add(ambient);

const fluorescent = new THREE.RectAreaLight(0x99bbff, 3, 4, 0.5);
fluorescent.position.set(0, 3.5, 0);
fluorescent.lookAt(0, 0, 0);
scene.add(fluorescent);

// -------------------- COLLISION --------------------
const colliders = [];

// -------------------- ROOM --------------------
let screenCtx, screenTexture;

function createRoom(offsetZ = 0) {
  const roomSize = 8;

  const group = new THREE.Group();
  group.position.z = offsetZ;

  // WALL TEXTURE
  const wallCanvas = document.createElement('canvas');
  const wallCtx = wallCanvas.getContext('2d');
  wallCanvas.width = 256;
  wallCanvas.height = 256;

  const gradient = wallCtx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, '#1f2630');
  gradient.addColorStop(1, '#2c3440');

  wallCtx.fillStyle = gradient;
  wallCtx.fillRect(0, 0, 256, 256);

  const wallTexture = new THREE.CanvasTexture(wallCanvas);
  wallTexture.wrapS = THREE.RepeatWrapping;
  wallTexture.wrapT = THREE.RepeatWrapping;
  wallTexture.repeat.set(4, 2);

  const wallMaterial = new THREE.MeshStandardMaterial({
    map: wallTexture,
    side: THREE.BackSide,
  });

  const room = new THREE.Mesh(
    new THREE.BoxGeometry(roomSize, roomSize, roomSize),
    wallMaterial
  );
  room.position.y = roomSize / 2;
  group.add(room);

  // FLOOR
  const carpetCanvas = document.createElement('canvas');
  const carpetCtx = carpetCanvas.getContext('2d');

  carpetCanvas.width = 256;
  carpetCanvas.height = 256;

  const carpetGradient = carpetCtx.createRadialGradient(
    128,
    128,
    20,
    128,
    128,
    180
  );
  carpetGradient.addColorStop(0, '#303030');
  carpetGradient.addColorStop(1, '#1f1f1f');

  carpetCtx.fillStyle = carpetGradient;
  carpetCtx.fillRect(0, 0, 256, 256);

  const carpetTexture = new THREE.CanvasTexture(carpetCanvas);
  carpetTexture.wrapS = THREE.RepeatWrapping;
  carpetTexture.wrapT = THREE.RepeatWrapping;
  carpetTexture.repeat.set(8, 8);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(20, 20),
    new THREE.MeshStandardMaterial({ map: carpetTexture })
  );

  floor.rotation.x = -Math.PI / 2;
  group.add(floor);

  // SCREEN
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;

  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);

  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(3, 2),
    new THREE.MeshBasicMaterial({ map: texture })
  );

  screen.position.set(0, 2, -3);
  group.add(screen);

  // init screen
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, 512, 512);
  texture.needsUpdate = true;

  // SCREEN GLOW (keeps your vibe intact)
  const glowLight = new THREE.PointLight(0x6666ff, 1, 5);
  glowLight.position.set(0, 2, -2.5);
  group.add(glowLight);

  scene.add(group);

  return {
    group,
    room,
    screen,
    screenCtx: ctx,
    screenTexture: texture,
    glowLight,
  };
}

// -------------------- PROPS --------------------
function createProps(offsetZ = 0) {
  const material = new THREE.MeshStandardMaterial({
    color: 0x2a2a2a,
    roughness: 0.9,
    metalness: 0.1,
  });

  const desk = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.1, 1.2), material);
  desk.position.set(0, 1, -2.5 + offsetZ);
  scene.add(desk);

  colliders.push({
    mesh: desk,
    size: new THREE.Vector3(2.7, 1, 1.4),
  });
  // desk legs (more visible)
  for (let x of [-1.1, 1.1]) {
    for (let z of [-0.45, 0.45]) {
      const leg = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 1, 0.12),
        new THREE.MeshStandardMaterial({
          color: 0x1a1a1a,
          roughness: 0.8,
        })
      );
      leg.position.set(x, 0.5, -2.5 + z + offsetZ);
      scene.add(leg);
    }
  }
  const monitor = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 2.2, 0.2),
    new THREE.MeshStandardMaterial({ color: 0x111111 })
  );
  monitor.position.set(0, 2, -3.12 + offsetZ);
  scene.add(monitor);
}

const rooms = [];

for (let i = 0; i < 5; i++) {
  const offset = -i * 8;

  const room = createRoom(offset);
  rooms.push(room);

  createProps(offset); // 👈 attach props to each room
}

// 👇 NOW this is valid
screenCtx = rooms[0].screenCtx;
screenTexture = rooms[0].screenTexture;

// -------------------- COLLISION LOGIC --------------------
function handleCollisions(player) {
  const playerPos = player.object.position;

  colliders.forEach((c) => {
    const half = c.size.clone().multiplyScalar(0.5);
    const cPos = c.mesh.position;

    const dx = playerPos.x - cPos.x;
    const dz = playerPos.z - cPos.z;

    if (Math.abs(dx) < half.x && Math.abs(dz) < half.z) {
      if (Math.abs(dx) > Math.abs(dz)) {
        playerPos.x = cPos.x + Math.sign(dx) * half.x;
      } else {
        playerPos.z = cPos.z + Math.sign(dz) * half.z;
      }
    }
  });
}

// -------------------- CHAT --------------------
let screenMessages = [];
let lastMessageTime = 0;
let lastRoomSeen = 1;

// Pick the next chat message based on room, seed-user bias, and idle behavior.
// Returns { user, text, unified } where `unified` means "render without a username".
function pickNextMessage(room) {
  const userList = chatData.usernames || [];
  const textList = chatData.messages || [];
  if (!userList.length || !textList.length) return null;

  const otherUsers = userList.filter((u) => u !== progression.seedUser);

  // ---- Room 5: direct address, unified voice, identity reveal ----
  if (room >= 5) {
    // Occasional "don't move" beat is injected separately, not here.
    // 80% unified reveal lines, 20% seed user direct
    if (rand() < 0.8) {
      return { user: null, text: pick(chatData.revealLines, rand), unified: true };
    }
    return { user: progression.seedUser, text: pick(chatData.revealLines, rand), unified: false };
  }

  // ---- Room 4: collapse — mostly unified voice, usernames fading ----
  if (room >= 4) {
    if (rand() < 0.6) {
      return { user: null, text: pick(chatData.unifiedLines, rand), unified: true };
    }
    if (rand() < 0.5) {
      return { user: progression.seedUser, text: pick(chatData.bleedLines, rand), unified: false };
    }
    return { user: pick(otherUsers, rand), text: pick(chatData.unifiedLines, rand), unified: false };
  }

  // ---- Room 3: identity bleed — others copy seed user's recent phrases ----
  if (room >= 3) {
    // 30% chance another user echoes a recent seed phrase
    if (progression.seedPhrases.length && rand() < 0.3) {
      return {
        user: pick(otherUsers, rand),
        text: pick(progression.seedPhrases, rand),
        unified: false,
      };
    }
    // 25% seed user speaks a new bleed phrase (and we remember it)
    if (rand() < 0.25) {
      const text = pick(chatData.bleedLines, rand);
      rememberSeedPhrase(text);
      return { user: progression.seedUser, text, unified: false };
    }
    // 20% someone says a bleed line themselves
    if (rand() < 0.2) {
      return { user: pick(otherUsers, rand), text: pick(chatData.bleedLines, rand), unified: false };
    }
    // Otherwise: normal chatter
    return { user: pick(otherUsers, rand), text: pick(textList, rand), unified: false };
  }

  // ---- Room 2: awareness — chat reacts to idle player, seed user appears more ----
  if (room >= 2) {
    // If player idle > 3s, 40% chance to inject an awareness line
    if (progression.idleSeconds > 3 && rand() < 0.4) {
      const user = rand() < 0.5 ? progression.seedUser : pick(otherUsers, rand);
      return { user, text: pick(chatData.awarenessLines, rand), unified: false };
    }
    // 35% chance seed user speaks normally
    if (rand() < 0.35) {
      const text = pick(textList, rand);
      rememberSeedPhrase(text);
      return { user: progression.seedUser, text, unified: false };
    }
    return { user: pick(otherUsers, rand), text: pick(textList, rand), unified: false };
  }

  // ---- Room 1: baseline — random chat, seed user is silent/hidden ----
  const user = pick(userList, rand);
  const text = pick(textList, rand);
  if (user === progression.seedUser) rememberSeedPhrase(text);
  return { user, text, unified: false };
}

// Update idle tracking and fire the Room 5 "don't move" beat.
function updateProgression(delta, time, room) {
  const pos = player.object.position;
  const moved = pos.distanceTo(progression.lastPlayerPos) > 0.01;
  if (moved) {
    progression.lastMoveTime = time;
    progression.idleSeconds = 0;
  } else {
    progression.idleSeconds += delta;
  }
  progression.lastPlayerPos.copy(pos);

  if (room !== lastRoomSeen) {
    progression.roomEnteredAt = time;
    // Reset don't-move beat on room change
    progression.dontMove = { state: 'idle', startedAt: 0 };
  }

  // Room 5 signature beat: every ~25s of room-5 time, fire a "don't move" challenge.
  if (room >= 5) {
    const secondsInRoom = (time - progression.roomEnteredAt) / 1000;
    const beat = progression.dontMove;

    if (beat.state === 'idle' && secondsInRoom > 12 && rand() < 0.003) {
      // Inject the line directly, unified (no username)
      const text = pick(chatData.dontMove, rand);
      screenMessages.push({ user: null, text, unified: true });
      audioSystem.playMessage({ user: progression.seedUser, text, isSeed: true });
      beat.state = 'armed';
      beat.startedAt = time;
    }

    if (beat.state === 'armed') {
      const elapsed = (time - beat.startedAt) / 1000;
      if (moved) {
        // Player moved during the challenge → distort
        audioSystem.setDistort?.(1);
        beat.state = 'failed';
        beat.startedAt = time;
      } else if (elapsed > 3) {
        // Player stayed still → voices soften
        audioSystem.setDistort?.(-0.5);
        beat.state = 'passed';
        beat.startedAt = time;
      }
    }

    if (
      (beat.state === 'failed' || beat.state === 'passed') &&
      (time - beat.startedAt) / 1000 > 4
    ) {
      audioSystem.setDistort?.(0);
      beat.state = 'idle';
    }
  }
}

function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, offset = 0) {
  const words = text.split(' ');
  let line = '';
  let currentY = y;
  let isFirst = true;

  for (let i = 0; i < words.length; i++) {
    const word = words[i] + ' ';
    const testLine = line + word;

    const width = ctx.measureText(testLine).width + (isFirst ? offset : 0);

    if (width > maxWidth && line !== '') {
      ctx.fillText(line, x + (isFirst ? offset : 0), currentY);
      line = word;
      currentY += lineHeight;
      isFirst = false;
    } else {
      line = testLine;
    }
  }

  ctx.fillText(line, x + (isFirst ? offset : 0), currentY);
}
function measureTextLines(ctx, text, maxWidth, offset = 0) {
  const words = text.split(' ');
  let line = '';
  let lines = 1;
  let isFirst = true;

  for (let i = 0; i < words.length; i++) {
    const word = words[i] + ' ';
    const testLine = line + word;

    let width = ctx.measureText(testLine).width;
    if (isFirst) width += offset;

    if (width > maxWidth && line !== '') {
      line = word;
      isFirst = false;
      lines++;
    } else {
      line = testLine;
    }
  }

  return lines;
}
function drawScreenChat(time) {
  const room = roomController.getCurrentRoom();

  if (room !== lastRoomSeen) {
    lastRoomSeen = room;
    lastMessageTime = 0;
    nextMessageDelay = 0; // force immediate spawn in new room
  }

  screenCtx.save();
  screenCtx.beginPath();
  screenCtx.rect(0, 0, 512, 512);
  screenCtx.clip();

  screenCtx.fillStyle = 'rgba(0,0,0,0.3)';
  screenCtx.fillRect(0, 0, 512, 512);

  if (time - lastMessageTime > nextMessageDelay) {
    lastMessageTime = time;
    // Message cadence speeds up slightly in later rooms
    const roomPace = Math.max(0.4, 1 - (room - 1) * 0.12);
    nextMessageDelay = (400 + Math.random() * 2200) * roomPace;

    const msg = pickNextMessage(room);
    if (msg) {
      screenMessages.push(msg);
      audioSystem.playMessage({
        user: msg.user || progression.seedUser,
        text: msg.text,
        isSeed: msg.user === progression.seedUser,
        unified: msg.unified,
      });

      // Room 2 screen glow flicker when chat addresses the player
      if (room === 2 && chatData.awarenessLines.includes(msg.text)) {
        flashGlow();
      }
    }
  }

  if (screenMessages.length > 20) screenMessages.shift();

  screenCtx.font = '18px monospace';
  const lineHeight = 22;
  const paddingX = 10;
  const maxWidth = 512 - paddingX * 2;

  // Username alpha fades from 1.0 in rooms 1-3, down to 0 by room 5
  const nameAlpha = Math.max(0, Math.min(1, 1 - (room - 3) * 0.5));

  let y = 480;

  for (let i = screenMessages.length - 1; i >= 0; i--) {
    const msg = screenMessages[i];
    if (!msg || !msg.text) continue;

    const cleanText = parseEmotes(msg.text);
    const showUser = !msg.unified && msg.user && nameAlpha > 0.01;

    const name = showUser ? msg.user + ': ' : '';
    const nameWidth = showUser ? screenCtx.measureText(name).width : 0;

    const textLines = measureTextLines(
      screenCtx,
      cleanText,
      maxWidth,
      nameWidth
    );

    const blockHeight = textLines * lineHeight;

    y -= blockHeight;
    const startY = y;

    // username
    if (showUser) {
      const color = getUserColor(msg.user);
      screenCtx.fillStyle = hexWithAlpha(color, nameAlpha);
      screenCtx.fillText(name, paddingX, startY);
    }

    // message — unified lines render in a pale desaturated tone
    screenCtx.fillStyle = msg.unified ? '#e8d7ff' : 'white';
    drawWrappedText(
      screenCtx,
      cleanText,
      paddingX,
      startY,
      maxWidth,
      lineHeight,
      nameWidth
    );
  }

  screenTexture.needsUpdate = true;
  screenCtx.restore();
}

function hexWithAlpha(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 0xff;
  const g = (n >> 8) & 0xff;
  const b = n & 0xff;
  return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

// Screen glow flash hook — main screen's point light per room
let glowFlashUntil = 0;
function flashGlow() {
  glowFlashUntil = performance.now() + 220;
}

// -------------------- DEV SHORTCUTS --------------------
// Number keys 1-5 jump straight to that room (skip the z-threshold walk).
// Useful for playtesting the final arc without walking the whole hallway.
document.addEventListener('keydown', (e) => {
  if (e.key >= '1' && e.key <= '5') {
    const target = parseInt(e.key, 10);
    roomController.jumpTo?.(target);
    // Snap the player into that physical room so the geometry lines up.
    player.object.position.z = -(target - 1) * 8;
    console.log('[dev] jumped to room', target);
  }
});

// Expose handles for manual probing in the devtools console.
window.qwn = { rand, player, rooms, roomController, audioSystem, progression };

// -------------------- LOOP --------------------
let lastTime = 0;

function animate(time) {
  const delta = (time - lastTime) / 1000;
  lastTime = time;

  player.update(delta);
  handleCollisions(player);
  const playerPos = player.object.position;

  // 🚧 WALL COLLISION (put it here)
  const ROOM_BOUND = 3.8;

  playerPos.x = THREE.MathUtils.clamp(playerPos.x, -ROOM_BOUND, ROOM_BOUND);
  //playerPos.z = THREE.MathUtils.clamp(playerPos.z, -ROOM_BOUND, ROOM_BOUND);
  audioSystem.update(delta, camera);

  roomController.update(delta, {
    player,
    camera,
    screenMessages,
  });
  const currentRoomIndex = roomController.getCurrentRoom();
  audioSystem.setRoom(currentRoomIndex);
  // Rooms are human-numbered 1..5; the rooms[] array is 0-indexed.
  const physicalIndex = currentRoomIndex - 1;
  if (rooms[physicalIndex]) {
    screenCtx = rooms[physicalIndex].screenCtx;
    screenTexture = rooms[physicalIndex].screenTexture;
  }

  updateProgression(delta, time, currentRoomIndex);
  drawScreenChat(time);

  // Fluorescent flicker intensifies with room progression
  const flickerAmp = 0.05 + (currentRoomIndex - 1) * 0.04;
  const flicker = 0.9 + Math.sin(time * 0.02) * flickerAmp + Math.random() * flickerAmp;
  fluorescent.intensity = 3 * flicker;

  // Screen glow: base color + flash pulse for Room 2 meta lines
  const now = performance.now();
  const flashing = now < glowFlashUntil;
  const currentRoomObj = rooms[physicalIndex];
  if (currentRoomObj?.glowLight) {
    const base = 1 + (currentRoomIndex - 1) * 0.3;
    currentRoomObj.glowLight.intensity = flashing ? base * 3.5 : base;
    // Room 4+: brightness pulses with audio intensity (readable from audioSystem)
    if (currentRoomIndex >= 4 && audioSystem.getIntensity) {
      const rms = audioSystem.getIntensity();
      currentRoomObj.glowLight.intensity += rms * 1.5 * (0.8 + Math.sin(time * 0.01) * 0.2);
    }
  }

  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

animate(0);

// -------------------- INPUT --------------------
document.body.addEventListener('click', async () => {
  document.body.requestPointerLock();

  await audioSystem.resume();

  if (speechSynthesis.speaking) {
    speechSynthesis.cancel();
  }
  speechSynthesis.resume?.();

  console.log('Audio unlocked');
}, { once: true });

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
