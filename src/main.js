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

  if (room === 1 || time - lastMessageTime > nextMessageDelay) {
    lastMessageTime = time;

    // 👇 generate NEXT delay immediately
    nextMessageDelay = 400 + Math.random() * 2200;

    const userList = chatData.usernames || [];
    const textList = chatData.messages || [];

    if (userList.length && textList.length) {
      const user = userList[Math.floor(rand() * userList.length)];
      const text = textList[Math.floor(rand() * textList.length)];

      const msg = { user, text };
      screenMessages.push(msg);
      audioSystem.playMessage(msg);
    }
  }

  if (screenMessages.length > 20) screenMessages.shift();

  screenCtx.font = '18px monospace';
  const lineHeight = 22;
  const paddingX = 10;
  const maxWidth = 512 - paddingX * 2;

  let y = 480;

  for (let i = screenMessages.length - 1; i >= 0; i--) {
    const msg = screenMessages[i];
    if (!msg || !msg.user || !msg.text) continue;

    const name = msg.user + ': ';
    const nameWidth = screenCtx.measureText(name).width;

    const cleanText = parseEmotes(msg.text);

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
    screenCtx.fillStyle = getUserColor(msg.user);
    screenCtx.fillText(name, paddingX, startY);

    // message
    screenCtx.fillStyle = 'white';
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
  if (typeof roomController.forceInit === 'function') {
    roomController.forceInit();
  }
  const currentRoomIndex = roomController.getCurrentRoom();
  audioSystem.setRoom(currentRoomIndex);
  if (rooms[currentRoomIndex]) {
    screenCtx = rooms[currentRoomIndex].screenCtx;
    screenTexture = rooms[currentRoomIndex].screenTexture;
  }
  drawScreenChat(time);

  const flicker = 0.9 + Math.sin(time * 0.02) * 0.05 + Math.random() * 0.05;

  fluorescent.intensity = 3 * flicker;

  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

animate(0);

// -------------------- INPUT --------------------
document.body.addEventListener('click', async () => {
  document.body.requestPointerLock();

  await audioSystem.resume();

  console.log('Audio unlocked');
}, { once: true });

  // required for speech synthesis on some browsers
  if (speechSynthesis.speaking) {
    speechSynthesis.cancel();
  }
  speechSynthesis.resume?.();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
