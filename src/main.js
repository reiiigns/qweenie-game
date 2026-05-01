import * as THREE from 'three';
import { createPlayer } from './player.js';
import { createSeededRandom } from './seed.js';
import { createChatSystem } from './chatSystem.js';
import { chatData } from './chatData.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { createAudioSystem } from './audioSystem.js';
import { createRoomController } from './roomController.js';
import { createRoom, createProps, createCurvedCorridor, createHotdogSilhouette, createWallImages, createCameraButton, ROOM_SIZE, sharedMaterials } from './geometry.js';
import { createPSXEffect } from './psxEffect.js';
import { getCameraStream, capturePhoto, MAX_PHOTOS_PER_ROOM } from './cameraSystem.js';
import { photoStorage } from './photoStorage.js';

const DEBUG = false;
const CAMERA_FEATURE_ENABLED = true;
const GAME_SCREENS = {
    START: 'start',
    PLAYING: 'playing',
    CREDITS: 'credits',
};
const ROOM_FIVE_BLACKOUT_TRIGGER_MS = 30000;
const FINALE_EXIT_BUTTON_DELAY_MS = 25000;
const FINALE_EXIT_BUTTON_DISTANCE = 2.15;
const TARGET_FRAME_MS = 1000 / 30;

function debugLog(...args) {
    if (DEBUG) console.log(...args);
}

// Auto-discover wall images dropped into src/qweenie-imgs/. Vite's import.meta.glob
// scans the source tree at build time - add/remove files and they're picked up
// automatically (requires a dev-server hot reload or fresh build).
const _wallImageMods = import.meta.glob('./qweenie-imgs/*.{png,jpg,jpeg,webp,gif,PNG,JPG,JPEG,WEBP,GIF}', {
    eager: true,
    import: 'default',
});
const _wallTexLoader = new THREE.TextureLoader();
const WALL_TEXTURES = Object.values(_wallImageMods).map((url) => {
    const tex = _wallTexLoader.load(url);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
});

// TWEAK — wall image frequency per room (index 0 = Room 1). Increases with dread.
// Room 1-2 are clean; Room 3 has a few scattered images, Room 5 is covered in them.
const WALL_IMAGE_COUNTS = [0, 1, 5, 12, 30];

// ------------------- UTIL -------------------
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
    ":smile:": "😄",
    ":grin:": "😁",
    ":laugh:": "😂",
    ":lol:": "🤣",
    ":sad:": "😢",
    ":cry:": "😭",
    ":angry:": "😠",
    ":rage:": "😡",
    ":shock:": "😲",
    ":surprised:": "😯",
    ":neutral:": "😐",
    ":blush:": "😊",
    ":wink:": "😉",
    ":cool:": "😎",
    ":thinking:": "🤔",
    ":love:": "❤️",
    ":fire:": "🔥",
    ":star:": "⭐",
    ":sparkles:": "✨",
    ":thumbs_up:": "👍",
    ":thumbs_down:": "👎",
    ":clap:": "👏",
    ":skull:": "💀",
    ":ghost:": "👻",
    ":alien:": "👽",
    ":robot:": "🤖",
    ":eye:": "👁️",
    ":eyes:": "👀",
    ":warning:": "⚠️",
    ":boom:": "💥",
    ":zzz:": "💤",
    ":glitch:": "💎",
};

function parseEmotes(text) {
    return text.replace(/:[a-z0-9_+-]+:/gi, (match) => emotes[match.toLowerCase()] || match);
}

const userColors = {
    sameesa: "#7607e6",
    afk_weil_durchfall: "#d2691d",
    theHandyRandy: "#b22222",
    McSkwid: "#f7653a",
    REIIIGNS: "#c8ff0b",
    Surtseyan: "#bdc914",
    Moonhowler22: "#2e8b57",
    lick_my_potatoes: "#1d76cf",
    FuzzySnuggleKitty: "#2e7d38",
    bumblebounce: "#ffffff",
    FoxieWitch: "#b9b4ec",
    dongle13: "#8a2be2",
    justsomekat: "#8a2bdc",
    brifney: "#e7522e",
	lurker: "#272c35",
    justdollymama: "#f9538f",
    lurking: "#181818",
	hamflavoring: "#f96053",
	sean3728: "#33952f",
	spooghett_: "#047c2c",
	TheDarkGothicLord: "0b4bb1",
};

function getUserColor(name) {
    return userColors[name] || "#FFFFFF";
}

function pick(list, r) {
    return list[Math.floor(r * list.length)];
}

// ------------------- CORE -------------------
RectAreaLightUniformsLib.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a0a);
scene.fog = new THREE.FogExp2(0x0a0a0a, 0.02);

const camera = new THREE.PerspectiveCamera(
    75,
    window.innerWidth / window.innerHeight,
    0.1,
    1000
);
camera.position.y = 1.6;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.domElement.id = 'game-canvas';
document.body.appendChild(renderer.domElement);

// ------------------- SYSTEMS -------------------
const rand = createSeededRandom(Date.now());
const player = createPlayer(camera);
scene.add(player.object);

const chatSystem = createChatSystem(scene, rand);
const audioSystem = createAudioSystem(rand);
audioSystem.setRoom(0);

// roomController is created later (needs ROOM_CENTERS to be built first).
let roomController;

// ------------------- PROGRESSION STATE -------------------
// One username becomes the "chosen one" - the final entity in Room 5.
const seedUser = pick(chatData.usernames, rand());
audioSystem.setSeedUser?.(seedUser);

const progression = {
    seedUser,
    seedPhrases: [], // ring buffer of recent things the seed user "said"
    lastPlayerPos: new THREE.Vector3(),
    lastMoveTime: 0,
    idleSeconds: 0,
    roomEnteredAt: 0,
    dontMove: { state: 'idle', startedAt: 0 }, // Room 5 signature beat
    // TWEAK - AWARENESS METER (hidden). Rises when idle + facing screen, decays when moving.
    // Feeds awareness-line frequency, TTS slip-through bonus, don't-move fire rate.
    // 0 = oblivious, 1 = fully aware. Check `window.qwn.progression.awareness` to debug.
    awareness: 0,
    blackoutTriggered: false,
};

const gameFlow = {
    screen: GAME_SCREENS.START,
    pointerLockFailed: false,
};

// TWEAK - AWARENESS tuning
const AWARENESS_GAIN_IDLE_FACING = 0.08; // per-sec rise when still AND facing the TV
const AWARENESS_GAIN_IDLE = 0.03; // per-sec rise when just still
const AWARENESS_DECAY_MOVING = 0.15; // per-sec drop while moving
const AWARENESS_DECAY_PASSIVE = 0.01; // baseline passive decay

// TWEAK - CORRUPTION text injection probabilities (per message roll).
const CORRUPT_CHANCE_R3 = 0.05; // Room 3: rare glitches on seed-phrase echoes
const CORRUPT_CHANCE_R4 = 0.02; // Room 4: occasional system-instability messages
const CORRUPT_BURST_ON_DONTMOVE_FAIL = 2; // # corrupted msgs injected when player fails the beat

// TWEAK - REPEAT PROTECTION. Block a message text from showing if it appeared in the
// last N picks. Larger window = more variety / more retries. Too large with a small
// message pool will exhaust candidates - we fall back to "best effort" after MAX_TRIES.
const REPEAT_WINDOW = 8;
const REPEAT_MAX_TRIES = 6;
const recentTexts = []; // ring buffer of recently-shown message text
let lastChatUser = null;

function rememberRecent(text) {
    if (!text) return;
    recentTexts.push(text);
    if (recentTexts.length > REPEAT_WINDOW) recentTexts.shift();
}
function wasRecent(text) {
    return recentTexts.includes(text);
}

function pickChatUser(list) {
    if (!list.length) return null;
    const candidates = list.length > 1
        ? list.filter((name) => name !== lastChatUser)
        : list;
    return pick(candidates.length ? candidates : list, rand());
}

function rememberSeedPhrase(text) {
    progression.seedPhrases.push(text);
    if (progression.seedPhrases.length > 6) progression.seedPhrases.shift();
}

// True when camera forward vector points roughly at the TV wall (-Z of current room).
// Used by the awareness meter - staring at the screen raises awareness faster.
const _fwdVec = new THREE.Vector3();
function isFacingScreen() {
    // Rooms are rotated so their local -Z points at world origin. That means the
    // TV-wall direction (in world) is the unit vector from the current room center
    // toward (0,0,0). Player faces the screen when their forward vector aligns.
    camera.getWorldDirection(_fwdVec);
    const r = roomController?.getCurrentRoom?.() ?? 1;
    const center = ROOM_CENTERS?.[r - 1];
    if (!center) return false;
    const tx = -center.x, tz = -center.z;
    const len = Math.hypot(tx, tz) || 1;
    const dot = (_fwdVec.x * tx + _fwdVec.z * tz) / len;
    return dot > 0.55;
}

// Inject a corrupted message into chat + audio. Used by the don't-move failure beat
// and by rare room-3/4 glitches. Bypasses the normal pickNextMessage path.
function injectCorruption(count = 1) {
    for (let i = 0; i < count; i++) {
        const text = pick(chatData.corrupted, rand());
        screenMessages.push({ user: null, text, unified: true, corrupted: true });
        audioSystem.playMessage({ user: null, text, isSeed: false, unified: true, skipTts: true });
    }
    if (screenMessages.length > 25) screenMessages.shift();
}

// ------------------- LIGHT -------------------
// TWEAK - AMBIENT & FLUORESCENT (color, intensity, size)
const AMBIENT_COLOR = 0x555566;
const AMBIENT_INTENSITY = 0.77;
const FLUORESCENT_COLOR = 0x99bbff;
const FLUORESCENT_ROOM_COLORS = [0x99bbff, 0x7f95df, 0x6a6aa8, 0x78475a, 0xff1f2d];
const FLUORESCENT_ROOM_DIMMERS = [1, 0.82, 0.64, 0.46, 0.28];
const AMBIENT_ROOM_DIMMERS = [1, 0.78, 0.58, 0.38, 0.16];
const FLUORESCENT_INTENSITY_BASE = 5; // base RectAreaLight intensity, multiplied each frame by
// flicker
const FLUORESCENT_WIDTH = 3.5;
const FLUORESCENT_HEIGHT = 1.8;
const FLUORESCENT_Y = 2.5;

const ambient = new THREE.AmbientLight(AMBIENT_COLOR, AMBIENT_INTENSITY);
scene.add(ambient);

const fluorescent = new THREE.RectAreaLight(
    FLUORESCENT_COLOR, FLUORESCENT_INTENSITY_BASE, FLUORESCENT_WIDTH, FLUORESCENT_HEIGHT
);
fluorescent.position.set(0, FLUORESCENT_Y, 0);
fluorescent.lookAt(0, 0, 0);
scene.add(fluorescent);

// ------------------- COLLISION -------------------
// Each collider group has its own origin+yaw (world) and a list of local AABBs.
// Rooms and corridor segments push their own group so rotated walls still
// resolve cleanly - see handleCollisions below.
const colliderGroups = [];

// ------------------- ROOM LAYOUT (CIRCULAR) -------------------
// 5 rooms arranged on a ring around the origin. Each room is rotated so its
// local -Z (TV wall) points toward the ring center - i.e. rooms face inward.
// Corridors curve from each room's +X door to the next room's -X door, closing
// the loop (Room 5 -> Room 1). To revert to the old straight-line layout, bypass
// this section and feed positions/yaws of zero to createRoom/createCurvedCorridor.
//
// TWEAK - ring geometry
const ROOM_RADIUS = 18;
const CORRIDOR_BULGE = -3;
// bezier control-point offset, negative = bulge outward
// (away from center)
const CORRIDOR_SEGMENTS = 6;
// straight segments per curved corridor (higher = smoother
// + more draws)
const CORRIDOR_WIDTH = 2.5;
const CORRIDOR_HEIGHT = 2.8;

let screenCtx, screenTexture;

// Per-room world-space centers + yaws
const ROOM_CENTERS = [];
const ROOM_YAWS = [];
for (let i = 0; i < 5; i++) {
    const theta = (i / 5) * Math.PI * 2;
    const P = new THREE.Vector3(Math.cos(theta) * ROOM_RADIUS, 0, Math.sin(theta) * ROOM_RADIUS);
    // Yaw chosen so local -Z points at origin. Derivation: we want local vector
    // (0,0,-1) rotated by y to equal (-Px,0,-Pz)/|P|. Solving gives y = atan2(Px, Pz).
    const yaw = Math.atan2(P.x, P.z);
    ROOM_CENTERS.push(P);
    ROOM_YAWS.push(yaw);
}

// Local-space door positions on the room's ±X wall, at floor level.
// Pipeline: take local door offset, apply room yaw, add room center -> world door position.
const DOOR_LOCAL_PLUS_X = new THREE.Vector3(ROOM_SIZE / 2, 0, 0);
const DOOR_LOCAL_MINUS_X = new THREE.Vector3(-ROOM_SIZE / 2, 0, 0);
const _yAxis = new THREE.Vector3(0, 1, 0);

function worldDoor(roomIndex, localOffset) {
    const v = localOffset.clone();
    v.applyAxisAngle(_yAxis, ROOM_YAWS[roomIndex]);
    v.add(ROOM_CENTERS[roomIndex]);
    return v;
}
// Outward (wall-normal) direction of a door, in world space.
function worldDoorDir(roomIndex, localDirUnit) {
    return localDirUnit.clone().applyAxisAngle(_yAxis, ROOM_YAWS[roomIndex]);
}

const DIR_MINUS_X = new THREE.Vector3(-1, 0, 0);
const DIR_PLUS_X = new THREE.Vector3(+1, 0, 0);

// TWEAK - wall image frequency per room (index 0 = Room 1). Increases with dread.
// Room 1-2 are clean; Room 3 has a few scattered images, Room 5 is covered in them.

const photoManager = photoStorage;

const cameraButtons = [];
const cameraButtonStates = [];
const forwardDoorGates = [];
const backDoorGates = [];
const rooms = [];

const FORWARD_GATE_ROOM_COUNT = 4;
const FORWARD_GATE_W = 2.35;
const FORWARD_GATE_H = 2.62;
const FORWARD_GATE_THICKNESS = 0.72;
const FORWARD_GATE_VISUAL_THICKNESS = 0.04;
const FORWARD_GATE_CLOSED_OPACITY = 1;
const FORWARD_GATE_OPEN_DURATION = 1.05;
const ROOM_ONE_CAMERA_BUTTON_REVEAL_MS = 10000;
const CAMERA_BUTTON_REVEAL_MIN_MS = 5000;
const CAMERA_BUTTON_REVEAL_MAX_MS = 10000;
const BACK_GATE_CLOSE_DELAY_MS = 2000;
const FORWARD_GATE_MATERIAL = sharedMaterials.wall.clone();
FORWARD_GATE_MATERIAL.transparent = true;
FORWARD_GATE_MATERIAL.opacity = FORWARD_GATE_CLOSED_OPACITY;

function createDoorGate(room, roomIndex, side, { closed = false, visible = true } = {}) {
    const xSign = side === 'forward' ? -1 : 1;
    const collider = {
        pos: new THREE.Vector3(xSign * ROOM_SIZE / 2, FORWARD_GATE_H / 2, 0),
        size: new THREE.Vector3(FORWARD_GATE_THICKNESS, FORWARD_GATE_H, FORWARD_GATE_W),
        isDoorGate: true,
        gateSide: side,
        roomIndex,
    };
    if (closed) room.localBoxes.push(collider);

    const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(FORWARD_GATE_VISUAL_THICKNESS, FORWARD_GATE_H, FORWARD_GATE_W),
        FORWARD_GATE_MATERIAL.clone()
    );
    mesh.position.set(xSign * (ROOM_SIZE / 2 - FORWARD_GATE_VISUAL_THICKNESS / 2), FORWARD_GATE_H / 2, 0);
    mesh.userData.isDoorGate = true;
    mesh.userData.gateSide = side;
    mesh.visible = visible;
    room.group.add(mesh);

    return {
        roomIndex,
        side,
        mesh,
        collider,
        boxes: room.localBoxes,
        open: !closed,
        opening: false,
        closed,
        openedAt: 0,
        startY: mesh.position.y,
        targetY: mesh.position.y + FORWARD_GATE_H + 0.35,
    };
}

function createForwardDoorGate(room, roomIndex) {
    return createDoorGate(room, roomIndex, 'forward', { closed: true, visible: true });
}

function createBackDoorGate(room, roomIndex) {
    return createDoorGate(room, roomIndex, 'back', { closed: false, visible: false });
}
for (let i = 0; i < 5; i++) {
    // Every room is part of a loop, but Room 1's +X door (player's right when facing TV)
    // is sealed so the directional cue is unambiguous - only the -X exit is open.
    const doors = {
        '-x': { width: 2.5, height: 2.7, sealed: i === 4 },
        '+x': { width: 2.5, height: 2.7, sealed: i === 0 },
    };
    const room = createRoom({ doors, scene });
    room.group.position.copy(ROOM_CENTERS[i]);
    room.group.rotation.y = ROOM_YAWS[i];
    createProps({ group: room.group, localBoxes: room.localBoxes });
    createWallImages({
        group: room.group,
        count: WALL_IMAGE_COUNTS[i],
        rand,
        textures: WALL_TEXTURES,
    });

    if (i < FORWARD_GATE_ROOM_COUNT) {
        forwardDoorGates.push(createForwardDoorGate(room, i));
    }
    if (i > 0) {
        backDoorGates[i] = createBackDoorGate(room, i);
    }

    if (CAMERA_FEATURE_ENABLED && i !== 4) {
        const cameraButton = createCameraButton();
        const buttonX = (rand() - 0.5) * (ROOM_SIZE - 2.2);
        const buttonY = 1.25 + rand() * 0.65;
        cameraButton.position.set(buttonX, buttonY, ROOM_SIZE / 2 - 0.15);
        cameraButton.rotation.y = Math.PI;
        cameraButton.visible = false;
        room.group.add(cameraButton);
        cameraButtons.push(cameraButton);
        cameraButtonStates.push({
            roomIndex: i,
            button: cameraButton,
            revealed: false,
            revealAt: Infinity,
        });
    }

    rooms.push(room);

    // Collider group per room (shared origin/yaw for all walls+props)
    colliderGroups.push({
        origin: ROOM_CENTERS[i].clone(),
        yaw: ROOM_YAWS[i],
        boxes: room.localBoxes,
    });
}

const interactableObjects = [];
cameraButtons.forEach(button => {
    if (!button.visible) return;
    button.traverse(child => {
        if (child.isMesh) {
            child.userData.roomIndex = cameraButtons.indexOf(button);
            child.userData.isInteractable = true;
            interactableObjects.push(child);
        }
    });
});

player.setInteractableObjects(interactableObjects);

function updatePhotoInteractables() {
    interactableObjects.length = 0;

    if (finaleBlackoutActive) {
        if (finaleExitButtonShown) {
            interactableObjects.push(...finaleExitButtonMeshes);
        }
        player.setInteractableObjects(interactableObjects);
        return;
    }
    
    cameraButtons.forEach(button => {
        if (!button.visible) return;
        button.traverse(child => {
            if (child.isMesh) {
                child.userData.roomIndex = cameraButtons.indexOf(button);
                child.userData.isInteractable = true;
                interactableObjects.push(child);
            }
        });
    });
    
    rooms.forEach((room, roomIndex) => {
        room.group.traverse(child => {
            if (child.userData.isPhoto) {
                child.userData.isInteractable = true;
                interactableObjects.push(child);
            }
        });
    });

    if (finaleExitButtonShown) {
        interactableObjects.push(...finaleExitButtonMeshes);
    }

    player.setInteractableObjects(interactableObjects);
}

function scheduleCameraButtonReveal(roomIndex, now = performance.now()) {
    const state = cameraButtonStates[roomIndex];
    if (!state || state.revealed || state.revealAt !== Infinity) return;
    const delay = roomIndex === 0
        ? ROOM_ONE_CAMERA_BUTTON_REVEAL_MS
        : CAMERA_BUTTON_REVEAL_MIN_MS + rand() * (CAMERA_BUTTON_REVEAL_MAX_MS - CAMERA_BUTTON_REVEAL_MIN_MS);
    state.revealAt = now + delay;
}

function revealCameraButton(roomIndex) {
    const state = cameraButtonStates[roomIndex];
    if (!state || state.revealed) return;
    state.revealed = true;
    state.button.visible = true;
    updatePhotoInteractables();
    if (roomController?.getCurrentRoom?.() === roomIndex + 1) {
        showInteractionMessage('Something was revealed', '#b8ffcf', 1600);
        audioSystem.playCue?.('button', { volume: 0.65 });
    }
}

function updateCameraButtonReveals(now) {
    for (const state of cameraButtonStates) {
        if (!state.revealed && now >= state.revealAt) {
            revealCameraButton(state.roomIndex);
        }
    }
}

function getRoomPhotos(roomIndex) {
    return photoStorage.getRoomPhotos(roomIndex);
}

function addPhotoToRoom(roomIndex, photoData) {
    return photoStorage.addPhoto(roomIndex, photoData);
}

function deletePhoto(roomIndex, photoId) {
    const room = rooms[roomIndex];
    if (!room) return;
    
    const photos = getRoomPhotos(roomIndex);
    const photoIndex = photos.findIndex(p => p.id === photoId);
    
    if (photoIndex !== -1) {
        const photoToRemove = room.group.children.find(child => 
            child.userData.isPhoto && child.userData.photoId === photoId
        );
        
        if (photoToRemove) {
            room.group.remove(photoToRemove);
            disposeObjectTree(photoToRemove);
        }
        
        photoStorage.removePhoto(roomIndex, photoId);
        repositionPhotos(roomIndex);
        updatePhotoInteractables();
        
        debugLog('Photo deleted from room:', roomIndex, 'id:', photoId);
        audioSystem.playCue?.('photoDelete');
        
        interactionPrompt.textContent = 'Photo deleted';
        interactionPrompt.style.color = '#ff6666';
        setTimeout(() => {
            interactionPrompt.style.color = 'white';
        }, 1500);
    }
}

function repositionPhotos(roomIndex) {
    const room = rooms[roomIndex];
    if (!room) return;
    
    const photos = getRoomPhotos(roomIndex);
    
    room.group.children.forEach(child => {
        if (child.userData.isPhoto) {
            const photoId = child.userData.photoId;
            const photoIndex = photos.findIndex(p => p.id === photoId);
            
            if (photoIndex !== -1) {
                child.position.copy(getPhotoWallPosition(photoIndex));
                child.userData.photoIndex = photoIndex;
            }
        }
    });
}

function getPhotoWallPosition(photoIndex) {
    const wallInset = 0.07;
    const localX = -ROOM_SIZE / 2 + wallInset;
    const localZ = -ROOM_SIZE / 2 + 0.9;
    const yStart = 1.18;
    const ySpacing = 1.02;

    return new THREE.Vector3(localX, yStart + photoIndex * ySpacing, localZ);
}

function disposeObjectTree(object) {
    object.traverse(child => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
            if (child.material.map) child.material.map.dispose();
            child.material.dispose();
        }
    });
}

function prunePhotoMeshes(roomIndex) {
    const room = rooms[roomIndex];
    if (!room) return;

    const liveIds = new Set(getRoomPhotos(roomIndex).map(photo => photo.id));

    [...room.group.children].forEach(child => {
        if (!child.userData.isPhoto || liveIds.has(child.userData.photoId)) return;

        room.group.remove(child);
        disposeObjectTree(child);
    });
}

function displayPhotoInRoom(roomIndex, photoData, photoObj) {
    const room = rooms[roomIndex];
    if (!room || !photoObj) return;

    debugLog('Displaying photo in room:', roomIndex, 'Canvas size:', photoData.canvas.width, 'x', photoData.canvas.height);

    const photos = getRoomPhotos(roomIndex);
    const photoIndex = Math.max(0, photos.findIndex(photo => photo.id === photoObj.id));

    const aspect = photoData.canvas.width / photoData.canvas.height;
    const photoHeight = 0.99;
    const photoWidth = photoHeight * aspect;

    const photoGroup = new THREE.Group();
    photoGroup.userData.roomIndex = roomIndex;
    photoGroup.userData.isPhoto = true;
    photoGroup.userData.photoId = photoObj.id;
    photoGroup.userData.photoIndex = photoIndex;

    // Create texture from canvas
    const texture = new THREE.CanvasTexture(photoData.canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    texture.flipY = true;
    texture.userData.isPhotoTexture = true;

    // Create material with texture
    const photoMaterial = new THREE.MeshBasicMaterial({
        map: texture,
        side: THREE.FrontSide
    });

    const photoMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(photoWidth, photoHeight),
        photoMaterial
    );
    photoMesh.userData.isPhotoMesh = true;
    photoMesh.userData.isPhoto = true;
    photoMesh.userData.roomIndex = roomIndex;
    photoMesh.userData.photoId = photoObj.id;
    photoGroup.add(photoMesh);

    photoGroup.position.copy(getPhotoWallPosition(photoIndex));
    photoGroup.rotation.y = Math.PI / 2;
    
    room.group.add(photoGroup);

    prunePhotoMeshes(roomIndex);
    repositionPhotos(roomIndex);
    updatePhotoInteractables();
    
    psx?.rescan?.();
}

function openForwardDoorGate(roomIndex) {
    const gate = forwardDoorGates[roomIndex];
    if (!gate || gate.open || gate.opening) return false;

    const colliderIndex = gate.boxes.indexOf(gate.collider);
    if (colliderIndex !== -1) gate.boxes.splice(colliderIndex, 1);

    gate.opening = true;
    gate.openedAt = performance.now();
    gate.mesh.material.emissive?.setHex(0x5c1736);
    audioSystem.playCue?.('doorOpen');
    return true;
}

function closeBackDoorGate(roomIndex) {
    const gate = backDoorGates[roomIndex];
    if (!gate || gate.closed) return false;

    if (!gate.boxes.includes(gate.collider)) gate.boxes.push(gate.collider);
    gate.closed = true;
    gate.open = false;
    gate.opening = false;
    gate.mesh.position.y = gate.startY;
    gate.mesh.material.opacity = FORWARD_GATE_CLOSED_OPACITY;
    gate.mesh.material.emissive?.setHex(0x050707);
    gate.mesh.visible = true;
    audioSystem.playCue?.('doorOpen', { volume: 0.55 });
    return true;
}

function updateForwardDoorGates(time) {
    for (const gate of forwardDoorGates) {
        if (!gate.opening) continue;

        const t = Math.min(1, (time - gate.openedAt) / (FORWARD_GATE_OPEN_DURATION * 1000));
        const eased = 1 - Math.pow(1 - t, 3);
        gate.mesh.position.y = gate.startY + (gate.targetY - gate.startY) * eased;
        gate.mesh.material.opacity = FORWARD_GATE_CLOSED_OPACITY * (1 - eased);

        if (t >= 1) {
            gate.opening = false;
            gate.open = true;
            gate.mesh.visible = false;
        }
    }
}

async function handleCameraCapture(roomIndex) {
    try {
        debugLog('Capturing photo for room:', roomIndex);
        
        const flash = document.getElementById('camera-flash');
        flash.style.opacity = '0.9';
        setTimeout(() => { flash.style.opacity = '0'; }, 150);
        
        const stream = await getCameraStream();
        const photoData = await capturePhoto(stream);
        
        // Store photo and get the photo object
        const photo = photoStorage.addPhoto(roomIndex, photoData);
        debugLog('Photo captured and stored:', photo);
        
        // Display the photo
        displayPhotoInRoom(roomIndex, photoData, photo);
        audioSystem.playCue?.('cameraSuccess');
        const openedDoor = openForwardDoorGate(roomIndex);
        showInteractionMessage(openedDoor ? 'Photo saved - door opened' : 'Photo saved', '#b8ffcf', 1800);
    } catch (error) {
        console.error('Failed to capture photo:', error);
        audioSystem.playCue?.('cameraError');
        const flash = document.getElementById('camera-flash');
        flash.style.background = 'red';
        flash.style.opacity = '0.4';
        setTimeout(() => { 
            flash.style.opacity = '0'; 
            flash.style.background = 'white';
        }, 300);
        
        interactionPrompt.textContent = 'Camera error: ' + error.message;
        interactionPrompt.style.color = '#ff6666';
        setTimeout(() => {
            interactionPrompt.style.color = 'white';
        }, 3000);
    }
}

player.setInteractionCallback((object) => {
    if (!CAMERA_FEATURE_ENABLED) return;
    if (object.userData.interactionType === 'camera') {
        audioSystem.playCue?.('cameraPress');
        handleCameraCapture(object.userData.roomIndex);
    } else if (object.userData.isPhoto) {
        const roomIndex = object.userData.roomIndex;
        const photoId = object.userData.photoId;
        deletePhoto(roomIndex, photoId);
    } else if (object.userData.interactionType === 'finaleCredits') {
        audioSystem.playCue?.('button', { volume: 1.2 });
        showCredits();
    }
});

let highlightedObject = null;
const interactionPrompt = document.getElementById('interaction-prompt');
const startOverlay = document.getElementById('start-overlay');
const startButton = document.getElementById('start-button');
const startStatus = document.getElementById('start-status');
const creditsOverlay = document.getElementById('credits-overlay');
const creditsSummary = document.getElementById('credits-summary');
const restartButton = document.getElementById('restart-button');
const returnButton = document.getElementById('return-button');
const settingsOverlay = document.getElementById('settings-overlay');
const settingsCloseButton = document.getElementById('settings-close-button');
const settingsResetButton = document.getElementById('settings-reset-button');
const audioLevelInputs = Array.from(document.querySelectorAll('[data-audio-level]'));
let settingsOpen = false;

function showInteractionMessage(text, color = 'white', timeoutMs = 2400) {
    if (!interactionPrompt) return;
    interactionPrompt.textContent = text;
    interactionPrompt.style.color = color;
    interactionPrompt.style.opacity = '1';

    if (timeoutMs > 0) {
        window.setTimeout(() => {
            if (interactionPrompt.textContent === text) {
                interactionPrompt.style.opacity = '0';
                interactionPrompt.style.color = 'white';
            }
        }, timeoutMs);
    }
}

function setScreen(screen) {
    gameFlow.screen = screen;
    startOverlay?.classList.toggle('hidden', screen !== GAME_SCREENS.START);
    creditsOverlay?.classList.toggle('hidden', screen !== GAME_SCREENS.CREDITS);

    if (screen !== GAME_SCREENS.PLAYING && interactionPrompt) {
        interactionPrompt.style.opacity = '0';
    }
}

function handlePointerLockFailure() {
    gameFlow.pointerLockFailed = true;
    const fallback = 'Pointer lock is unavailable here. Use the arrow keys to look around.';
    if (startStatus) startStatus.textContent = fallback;
    showInteractionMessage(fallback, '#ffd36b', 5000);
}

function setAudioLevelInputs(levels = audioSystem.getAudioLevels?.()) {
    if (!levels) return;
    for (const input of audioLevelInputs) {
        const key = input.dataset.audioLevel;
        const percent = Math.round((levels[key] ?? 1) * 100);
        input.value = String(percent);
        const output = document.getElementById(`${input.id}-value`);
        if (output) output.value = `${percent}%`;
        if (output) output.textContent = `${percent}%`;
    }
}

function applyAudioLevelInput(input) {
    const key = input.dataset.audioLevel;
    const value = Number(input.value) / 100;
    audioSystem.setAudioLevels?.({ [key]: value });
    const output = document.getElementById(`${input.id}-value`);
    const label = `${Math.round(value * 100)}%`;
    if (output) output.value = label;
    if (output) output.textContent = label;
}

function openSettings() {
    if (settingsOpen || !settingsOverlay) return;
    settingsOpen = true;
    setAudioLevelInputs();
    settingsOverlay.classList.remove('hidden');
    document.exitPointerLock?.();
    audioSystem.playCue?.('button', { volume: 0.8 });
}

function closeSettings({ recapture = true } = {}) {
    if (!settingsOpen || !settingsOverlay) return;
    settingsOpen = false;
    settingsOverlay.classList.add('hidden');
    audioSystem.playCue?.('button', { volume: 0.65 });
    if (recapture && gameFlow.screen === GAME_SCREENS.PLAYING) {
        void requestGamePointerLock();
    }
}

function toggleSettings() {
    if (gameFlow.screen !== GAME_SCREENS.PLAYING) return;
    if (settingsOpen) closeSettings();
    else openSettings();
}

async function requestGamePointerLock() {
    const target = renderer.domElement;
    if (!target?.requestPointerLock) {
        handlePointerLockFailure();
        return;
    }

    try {
        const maybePromise = target.requestPointerLock();
        if (maybePromise?.catch) {
            await maybePromise.catch(() => handlePointerLockFailure());
        }
    } catch (_error) {
        handlePointerLockFailure();
    }
}

function showCredits() {
    if (gameFlow.screen === GAME_SCREENS.CREDITS) return;
    closeSettings({ recapture: false });
    document.exitPointerLock?.();
    creditsSummary.textContent = 'made by REIIIGNS';
    setScreen(GAME_SCREENS.CREDITS);
    audioSystem.playCue?.('credits');
}

function resetForwardDoorGates() {
    for (const gate of forwardDoorGates) {
        if (!gate.boxes.includes(gate.collider)) gate.boxes.push(gate.collider);
        gate.open = false;
        gate.opening = false;
        gate.closed = true;
        gate.openedAt = 0;
        gate.mesh.position.y = gate.startY;
        gate.mesh.material.opacity = 0.96;
        gate.mesh.material.emissive?.setHex(0x050707);
        gate.mesh.visible = true;
    }
    for (const gate of backDoorGates) {
        if (!gate) continue;
        const colliderIndex = gate.boxes.indexOf(gate.collider);
        if (colliderIndex !== -1) gate.boxes.splice(colliderIndex, 1);
        gate.open = true;
        gate.opening = false;
        gate.closed = false;
        gate.mesh.position.y = gate.startY;
        gate.mesh.material.opacity = 0.96;
        gate.mesh.material.emissive?.setHex(0x050707);
        gate.mesh.visible = false;
    }
    for (const state of cameraButtonStates) {
        state.revealed = false;
        state.revealAt = Infinity;
        state.button.visible = false;
    }
    scheduleCameraButtonReveal(0);
    updatePhotoInteractables();
}

async function startDemo() {
    closeSettings({ recapture: false });
    progression.roomEnteredAt = performance.now();
    progression.blackoutTriggered = false;
    finaleBlackoutStartedAt = 0;
    finaleExitButtonShown = false;
    finaleExitButton.visible = false;
    lastMechanicRoom = roomController?.getCurrentRoom?.() ?? 1;
    pendingBackDoorClose = null;
    resetForwardDoorGates();
    setScreen(GAME_SCREENS.PLAYING);
    await Promise.allSettled([audioSystem.resume(), requestGamePointerLock()]);
    audioSystem.playCue?.('start');
}

startButton?.addEventListener('click', () => {
    audioSystem.playCue?.('button');
    void startDemo();
});
startOverlay?.addEventListener('pointerdown', () => {
    audioSystem.setRoom(0);
    void audioSystem.resume();
}, { once: true });
restartButton?.addEventListener('click', () => {
    audioSystem.playCue?.('button');
    window.setTimeout(() => window.location.reload(), 90);
});
returnButton?.addEventListener('click', () => {
    audioSystem.playCue?.('button');
    window.setTimeout(() => window.location.reload(), 90);
});
settingsCloseButton?.addEventListener('click', () => closeSettings());
settingsResetButton?.addEventListener('click', () => {
    audioSystem.setAudioLevels?.({ master: 1, ambience: 1, sfx: 1, music: 1, tts: 1 });
    setAudioLevelInputs();
    audioSystem.playCue?.('button');
});
for (const input of audioLevelInputs) {
    input.addEventListener('input', () => applyAudioLevelInput(input));
}
renderer.domElement.addEventListener('click', () => {
    if (gameFlow.screen === GAME_SCREENS.PLAYING && !settingsOpen) {
        void Promise.allSettled([audioSystem.resume(), requestGamePointerLock()]);
    }
});

document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    toggleSettings();
});

function updateInteractionFeedback() {
    if (!CAMERA_FEATURE_ENABLED) {
        interactionPrompt.style.opacity = '0';
        return;
    }

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    const intersects = raycaster.intersectObjects(interactableObjects, false);
    
    if (highlightedObject) {
        const baseEmissive = highlightedObject.userData.interactionType === 'finaleCredits'
            ? 0x661133
            : 0x440000;
        highlightedObject.material.emissive?.setHex(baseEmissive);
        highlightedObject = null;
    }
    
    if (intersects.length > 0 && intersects[0].distance < 3) {
        const object = intersects[0].object;
        
        if (object.userData.interactionType === 'camera') {
            object.material.emissive?.setHex(0x880000);
            highlightedObject = object;
            interactionPrompt.textContent = 'Press E to reveal something';
            interactionPrompt.style.opacity = '1';
            interactionPrompt.style.color = 'white';
            
            const ledRing = object.parent?.children.find(child => child.userData.isLED);
            if (ledRing) {
                ledRing.material.color.setHex(0x00ff00);
            }
        } else if (object.userData.isPhoto) {
            const parentGroup = object.parent;
            if (parentGroup && parentGroup.userData.isPhoto) {
                highlightedObject = object;
                interactionPrompt.textContent = 'Press E to delete photo';
                interactionPrompt.style.opacity = '1';
                interactionPrompt.style.color = '#ff6666';
            }
        } else if (object.userData.interactionType === 'finaleCredits') {
            object.material.emissive?.setHex(0xffd6f2);
            highlightedObject = object;
            interactionPrompt.textContent = 'Press E';
            interactionPrompt.style.opacity = '1';
            interactionPrompt.style.color = '#ffd7ea';
        }
    } else {
        interactionPrompt.style.opacity = '0';
        interactionPrompt.style.color = 'white';
        
        cameraButtons.forEach(button => {
            const ledRing = button.children.find(child => child.userData.isLED);
            if (ledRing) {
                ledRing.material.color.setHex(0x00ff00);
            }
        });
        
    }
}

// Curved corridors connecting the loop.
// With TV walls facing inward, the -X door (player's left when facing TV) opens
// toward the NEXT room CCW around the ring; +X opens toward the previous room.
// Store corridor information for room transition blocking
const corridorInfo = [];
const corridorVisualGroups = [];
for (let i = 0; i < 5; i++) {
    const next = (i + 1) % 5;
    const from = worldDoor(i, DOOR_LOCAL_MINUS_X);
    const to = worldDoor(next, DOOR_LOCAL_PLUS_X);
    // Wall normals at each door - corridor exits perpendicular to each wall.
    const outwardFrom = worldDoorDir(i, DIR_MINUS_X);
    const outwardTo = worldDoorDir(next, DIR_PLUS_X);
    const sceneChildrenBefore = new Set(scene.children);
    const { colliderGroups: segGroups } = createCurvedCorridor({
        from, to,
        outwardFrom, outwardTo,
        segments: CORRIDOR_SEGMENTS,
        width: CORRIDOR_WIDTH,
        height: CORRIDOR_HEIGHT,
        scene,
    });
    for (const child of scene.children) {
        if (!sceneChildrenBefore.has(child)) corridorVisualGroups.push(child);
    }
    // Store which rooms this corridor connects for blocking logic
    corridorInfo.push({
        fromRoom: i + 1, // Rooms are 1-indexed
        toRoom: next + 1,
        colliderGroups: segGroups
    });
    for (const g of segGroups) colliderGroups.push(g);
}

// Room 5 silhouette - placed in Room 5's LOCAL frame, then transformed into world.
// TWEAK - silhouette placement in Room 5 (local to the room).
const HOTDOG_LOCAL_X = -2.2; // local X offset (left of TV when facing it)
const HOTDOG_LOCAL_Y = 0; // GLB pivot at feet
const HOTDOG_LOCAL_Z = -2.2; // local Z - near the -Z (TV) wall
const hotdog = createHotdogSilhouette();
// Parent the silhouette to Room 5's group so it rotates with the room.
hotdog.position.set(HOTDOG_LOCAL_X, HOTDOG_LOCAL_Y, HOTDOG_LOCAL_Z);
rooms[4].group.add(hotdog);

let finaleBlackoutActive = false;
const hotdogWorldPosition = new THREE.Vector3();
const finaleLookTarget = new THREE.Vector3();
const finaleViewPosition = new THREE.Vector3();

function createFinaleSignTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.82)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#ff4d8d';
    ctx.lineWidth = 12;
    ctx.strokeRect(18, 18, canvas.width - 36, canvas.height - 36);
    ctx.font = 'bold 58px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd7ea';
    ctx.shadowColor = '#ff4d8d';
    ctx.shadowBlur = 14;
    ctx.fillText('HAPPY 8 YEAR', canvas.width / 2, 92);
    ctx.fillText('STREAMIVERSARY', canvas.width / 2, 166);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    return texture;
}

function createFinaleDecor() {
    const group = new THREE.Group();
    group.visible = false;

    const signMaterial = new THREE.MeshBasicMaterial({
        map: createFinaleSignTexture(),
        transparent: true,
        side: THREE.DoubleSide,
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(5.8, 1.45), signMaterial);
    sign.position.set(HOTDOG_LOCAL_X, 3.55, HOTDOG_LOCAL_Z - 0.35);
    group.add(sign);

    const balloonMaterial = new THREE.MeshBasicMaterial({ color: 0xff4d8d });
    const stringMaterial = new THREE.LineBasicMaterial({ color: 0xffb3cd });
    const balloonPositions = [
        [-5.0, 3.25, -2.25], [-4.45, 2.55, -2.45], [-3.85, 3.65, -2.35],
        [0.65, 3.45, -2.25], [1.2, 2.65, -2.45], [1.85, 3.15, -2.35],
        [-4.75, 1.95, -2.25], [1.55, 2.05, -2.25],
    ];

    balloonPositions.forEach(([x, y, z], index) => {
        const balloon = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 16), balloonMaterial);
        balloon.scale.set(0.82, 1.08, 0.82);
        balloon.position.set(x, y, z);
        group.add(balloon);

        const string = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(x, y - 0.28, z),
                new THREE.Vector3(x + (index % 2 === 0 ? 0.08 : -0.08), y - 1.0, z),
            ]),
            stringMaterial
        );
        group.add(string);
    });

    return group;
}

const finaleDecor = createFinaleDecor();
rooms[4].group.add(finaleDecor);

function createFinaleExitButton() {
    const group = new THREE.Group();
    group.visible = false;

    const base = new THREE.Mesh(
        new THREE.BoxGeometry(0.72, 0.42, 0.18),
        new THREE.MeshBasicMaterial({ color: 0x1a0b14 })
    );
    base.position.set(0, 1.05, 0);
    group.add(base);

    const button = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.24, 0.16, 24),
        new THREE.MeshStandardMaterial({
            color: 0xff4d8d,
            emissive: 0x661133,
            roughness: 0.35,
        })
    );
    button.rotation.x = Math.PI / 2;
    button.position.set(0, 1.08, 0.13);
    button.userData.interactionType = 'finaleCredits';
    button.userData.isInteractable = true;
    group.add(button);

    const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.34, 0.43, 32),
        new THREE.MeshBasicMaterial({
            color: 0xffd7ea,
            transparent: true,
            opacity: 0.72,
            side: THREE.DoubleSide,
        })
    );
    halo.position.set(0, 1.08, 0.15);
    group.add(halo);

    return group;
}

const finaleExitButton = createFinaleExitButton();
const finaleExitButtonMeshes = [];
finaleExitButton.traverse((child) => {
    if (child.isMesh && child.userData.interactionType === 'finaleCredits') {
        finaleExitButtonMeshes.push(child);
    }
});
scene.add(finaleExitButton);

let finaleBlackoutStartedAt = 0;
let finaleExitButtonShown = false;
const finaleBehindDirection = new THREE.Vector3();

function isHotdogOrChild(object) {
    let current = object;
    while (current) {
        if (current === hotdog) return true;
        current = current.parent;
    }
    return false;
}

function positionFinaleLight() {
    hotdog.getWorldPosition(hotdogWorldPosition);
    fluorescent.position.set(hotdogWorldPosition.x, FLUORESCENT_Y + 0.8, hotdogWorldPosition.z + 0.15);
    fluorescent.lookAt(hotdogWorldPosition.x, hotdogWorldPosition.y + 1.55, hotdogWorldPosition.z);
    fluorescent.color.setHex(0xff1f2d);
    ambient.color.setHex(0x2b0508);
    ambient.intensity = AMBIENT_INTENSITY * 0.08;
    fluorescent.intensity = FLUORESCENT_INTENSITY_BASE * 0.6;
}

function stageFinaleView() {
    const room = rooms[4].group;
    finaleLookTarget.set(HOTDOG_LOCAL_X, HOTDOG_LOCAL_Y + 1.55, HOTDOG_LOCAL_Z);
    finaleViewPosition.set(HOTDOG_LOCAL_X, 0, HOTDOG_LOCAL_Z + 6.2);
    room.localToWorld(finaleLookTarget);
    room.localToWorld(finaleViewPosition);
    player.object.position.copy(finaleViewPosition);

    const direction = finaleLookTarget.clone().sub(finaleViewPosition).normalize();
    player.object.rotation.y = Math.atan2(-direction.x, -direction.z);
    if (camera.parent) {
        const flatDistance = Math.hypot(direction.x, direction.z);
        camera.parent.rotation.x = Math.atan2(direction.y, flatDistance);
    }
}

function positionFinaleExitButton() {
    camera.getWorldDirection(finaleBehindDirection);
    finaleExitButton.position.copy(player.object.position);
    finaleExitButton.position.addScaledVector(finaleBehindDirection, -FINALE_EXIT_BUTTON_DISTANCE);
    finaleExitButton.position.y = 0;
    finaleExitButton.lookAt(player.object.position.x, 1.1, player.object.position.z);
}

function revealFinaleExitButton() {
    if (finaleExitButtonShown) return;
    finaleExitButtonShown = true;
    positionFinaleExitButton();
    finaleExitButton.visible = true;
    updatePhotoInteractables();
    showInteractionMessage('Press E', '#ffd7ea', 2400);
    audioSystem.playCue?.('button', { volume: 0.7 });
}

function triggerFinaleBlackout() {
    if (finaleBlackoutActive) return;
    finaleBlackoutActive = true;
    finaleBlackoutStartedAt = performance.now();
    finaleExitButtonShown = false;
    finaleExitButton.visible = false;
    updatePhotoInteractables();
    audioSystem.playCue?.('blackout');
    void audioSystem.playBlackoutMusic?.().catch((error) => {
        console.warn('Blackout music failed to play', error);
    });
    screenMessages.length = 0;
    if (interactionPrompt) interactionPrompt.style.opacity = '0';

    scene.background = new THREE.Color(0x000000);
    scene.fog = null;
    ambient.visible = false;
    corridorVisualGroups.forEach((group) => { group.visible = false; });
    stageFinaleView();

    rooms.forEach((room, roomIndex) => {
        room.group.visible = roomIndex === 4;
    });
    rooms[4].group.traverse((child) => {
        child.visible = child === rooms[4].group || child === finaleDecor || isHotdogOrChild(child);
    });
    hotdog.visible = true;
    hotdog.traverse((child) => { child.visible = true; });
    finaleDecor.visible = true;
    finaleDecor.traverse((child) => { child.visible = true; });
    fluorescent.visible = true;
    positionFinaleLight();
}

// Spawn the player inside Room 1, facing the TV (toward ring center).
player.object.position.set(ROOM_CENTERS[0].x, 0, ROOM_CENTERS[0].z);
player.object.rotation.y = ROOM_YAWS[0];

// Now that ROOM_CENTERS exists, build the room controller.
roomController = createRoomController({
    rand,
    chatData,
    audioSystem,
    chatSystem,
    roomCenters: ROOM_CENTERS,
    roomYaws: ROOM_YAWS,
});

// PSX post-process - created AFTER the scene is built so the initial material
// sweep can patch every mesh in one go. See psxEffect.js for TWEAK knobs.
const psx = createPSXEffect(renderer, scene, camera);

screenCtx = rooms[0].screenCtx;
screenTexture = rooms[0].screenTexture;

// ------------------- COLLISION LOGIC -------------------
// TWEAK - player radius for wall collision (bigger = more clearance from walls).
const PLAYER_RADIUS = 0.3;
// Resolve multiple times per frame so corners (two walls at once) don't leak.
const COLLISION_ITERATIONS = 3;

// Per-group local-space AABB resolution. For each colliderGroup:
// 1. Transform player pos into local frame (translate by -origin, rotate by -yaw)
// 2. Resolve against all boxes as axis-aligned
// 3. Transform resolved local pos back to world
// This handles rotated rooms/corridors without full OBB math.
const _localPos = new THREE.Vector3();

// Tube (corridor) collider - polyline `points` with radius `radius`. Player is
// constrained to within (radius - PLAYER_RADIUS) of the polyline, but ONLY when
// their projection falls within a segment's [0,1] range. Outside that range
// (player is past either endpoint = inside an adjoining room), no constraint.
// "Capture radius" - how far outside the tube's radius the player still counts
// as "inside the tube's influence volume". Past this, the player is in some
// other part of the world that just happens to project onto this polyline -
// don't drag them back. Must be generous enough to catch glancing exits but
// tight enough that another tube/room isn't hijacked. ~radius works well.
const TUBE_CAPTURE_SLACK = 1.0;

function resolveTubeCollider(playerPos, points, radius) {
    const effR = radius - PLAYER_RADIUS;
    if (effR <= 0) return;
    const capture = effR + TUBE_CAPTURE_SLACK;
    const cap2 = capture * capture;
    let bestDist = Infinity, bestCx = 0, bestCz = 0, matched = false;
    for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        const ex = b.x - a.x, ez = b.z - a.z;
        const segLen2 = ex * ex + ez * ez;
        if (segLen2 < 1e-6) continue;
        const px = playerPos.x - a.x, pz = playerPos.z - a.z;
        const t = (px * ex + pz * ez) / segLen2;
        if (t < 0 || t > 1) continue; // projection outside this segment - skip
        const cx = a.x + ex * t, cz = a.z + ez * t;
        const dx = playerPos.x - cx, dz = playerPos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 > cap2) continue; // too far - player isn't in this tube's influence
        if (d2 < bestDist) { bestDist = d2; bestCx = cx; bestCz = cz; matched = true; }
    }
    if (!matched) return;
    const d = Math.sqrt(bestDist);
    if (d <= effR) return;
    // Push player inward to the tube's inner surface.
    const t = effR / d;
    playerPos.x = bestCx + (playerPos.x - bestCx) * t;
    playerPos.z = bestCz + (playerPos.z - bestCz) * t;
}

function handleCollisions(player) {
    const playerPos = player.object.position;

    for (let iter = 0; iter < COLLISION_ITERATIONS; iter++) {
        for (const grp of colliderGroups) {
            if (grp.type === 'tube') {
                resolveTubeCollider(playerPos, grp.points, grp.radius);
                continue;
            }

            // World -> local using R_y(-yaw) (Three.js Y-rotation is right-handed).
            // Correct formula:
            // local.x = wrel.x*cos(yaw) - wrel.z*sin(yaw)
            // local.z = wrel.x*sin(yaw) + wrel.z*cos(yaw)
            // (Earlier version used cos(-yaw)/sin(-yaw) with subtraction, which flipped
            // the effective rotation direction - rooms with yaw=π/2 had their collider
            // boxes checked on the MIRROR side of where the player actually stood.)
            _localPos.copy(playerPos).sub(grp.origin);
            const cy = Math.cos(grp.yaw);
            const sy = Math.sin(grp.yaw);
            let lx = _localPos.x * cy - _localPos.z * sy;
            let lz = _localPos.x * sy + _localPos.z * cy;

            for (const c of grp.boxes) {
                const hx = c.size.x * 0.5 + PLAYER_RADIUS;
                const hz = c.size.z * 0.5 + PLAYER_RADIUS;
                const dx = lx - c.pos.x;
                const dz = lz - c.pos.z;
                if (Math.abs(dx) < hx && Math.abs(dz) < hz) {
                    const penX = hx - Math.abs(dx);
                    const penZ = hz - Math.abs(dz);
                    if (penX < penZ) {
                        lx = c.pos.x + Math.sign(dx || 1) * hx;
                    } else {
                        lz = c.pos.z + Math.sign(dz || 1) * hz;
                    }
                }
            }

            // Local -> world using R_y(+yaw):
            // world.x = local.x*cos(yaw) + local.z*sin(yaw)
            // world.z = -local.x*sin(yaw) + local.z*cos(yaw)
            playerPos.x = lx * cy + lz * sy + grp.origin.x;
            playerPos.z = -lx * sy + lz * cy + grp.origin.z;
        }
    }
}
// ------------------- CHAT -------------------
let screenMessages = [];
let lastMessageTime = 0;
let lastRoomSeen = 1;

// Pick the next chat message based on room, seed-user bias, and idle behavior.
// Returns { user, text, unified } where `unified` means "render without a username".
// Wrapper that retries pickNextMessageRaw up to REPEAT_MAX_TRIES to avoid recently-shown text.
// Commits the chosen text to the ring buffer before returning.
function pickNextMessage(room) {
    let msg = null;
    for (let i = 0; i < REPEAT_MAX_TRIES; i++) {
        msg = pickNextMessageRaw(room);
        if (!msg) return null;
        if (!wasRecent(msg.text)) break;
    }
    if (msg) rememberRecent(msg.text);
    if (msg?.user) lastChatUser = msg.user;
    return msg;
}

function pickNextMessageRaw(room) {
    const userList = chatData.usernames || [];
    const textList = chatData.messages || [];
    if (!userList.length || !textList.length) return null;

    const otherUsers = userList.filter((u) => u !== progression.seedUser);

    // ---- Room 5: direct address, unified voice, identity reveal ----
    if (room >= 5) {
        // Occasional "don't move" beat is injected separately, not here.
        // 80% unified reveal lines, 20% seed user direct
        if (rand() < 0.8) {
            return { user: null, text: pick(chatData.revealLines, rand()), unified: true };
        }
        return { user: progression.seedUser, text: pick(chatData.revealLines, rand()), unified: false };
    }

    // ---- Room 4: collapse - mostly unified voice, usernames fading ----
    if (room >= 4) {
        // Rare corrupted "system instability" message
        if (rand() < CORRUPT_CHANCE_R4) {
            return { user: null, text: pick(chatData.corrupted, rand()), unified: true, corrupted: true };
        }
        if (rand() < 0.6) {
            return { user: null, text: pick(chatData.unifiedLines, rand()), unified: true };
        }
        if (rand() < 0.5) {
            return { user: progression.seedUser, text: pick(chatData.bleedLines, rand()), unified: false };
        }
        return { user: pickChatUser(otherUsers), text: pick(chatData.unifiedLines, rand()), unified: false };
    }

    // ---- Room 3: identity bleed - others copy seed user's recent phrases ----
    if (room >= 3) {
        // Rare: a seed-phrase echo comes back corrupted (the bleed glitches)
        if (progression.seedPhrases.length && rand() < CORRUPT_CHANCE_R3) {
            return { user: pickChatUser(otherUsers), text: pick(chatData.corrupted, rand()), unified: false, corrupted: true };
        }
        // Keep familiar chat present while awareness starts bleeding through.
        if (rand() < 0.35) {
            return { user: pickChatUser(otherUsers), text: pick(textList, rand()), unified: false };
        }
        if (rand() < 0.25) {
            return { user: pickChatUser(otherUsers), text: pick(chatData.awarenessLines, rand()), unified: false };
        }
        // 30% chance another user echoes a recent seed phrase
        if (progression.seedPhrases.length && rand() < 0.3) {
            return {
                user: pickChatUser(otherUsers),
                text: pick(progression.seedPhrases, rand()),
                unified: false,
            };
        }
        // 25% seed user speaks a new bleed phrase (and we remember it)
        if (rand() < 0.25) {
            const text = pick(chatData.bleedLines, rand());
            rememberSeedPhrase(text);
            return { user: progression.seedUser, text, unified: false };
        }
        // 20% someone says a bleed line themselves
        if (rand() < 0.2) {
            return { user: pickChatUser(otherUsers), text: pick(chatData.bleedLines, rand()), unified: false };
        }
        // Otherwise: normal chatter
        return { user: pickChatUser(otherUsers), text: pick(textList, rand()), unified: false };
    }

    // ---- Room 2: awareness - chat reacts to idle player, seed user appears more ----
    if (room >= 2) {
        // Awareness-boosted: higher awareness -> more addressed lines.
        // Base 40% at idle, +30% scaled by awareness meter (max 70% when fully aware).
        const awarenessBonus = progression.awareness * 0.3;
        if (progression.idleSeconds > 3 && rand() < 0.4 + awarenessBonus) {
            const user = rand() < 0.5 ? progression.seedUser : pickChatUser(otherUsers);
            return { user, text: pick(chatData.awarenessLines, rand()), unified: false };
        }
        // 35% chance seed user speaks normally
        if (rand() < 0.35) {
            const text = pick(textList, rand());
            rememberSeedPhrase(text);
            return { user: progression.seedUser, text, unified: false };
        }
        return { user: pickChatUser(otherUsers), text: pick(textList, rand()), unified: false };
    }

    // ---- Room 1: baseline - random chat, seed user is silent/hidden ----
    const user = pickChatUser(userList);
    const text = pick(textList, rand());
    if (user === progression.seedUser) rememberSeedPhrase(text);
    return { user, text, unified: false };
}
// Update idle tracking, awareness, and the timed Room 5 finale.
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

    // Awareness meter (hidden). Rises when still + facing the TV; decays when moving.
    // Only active Room 2+ so Room 1 stays truly baseline.
    if (room >= 2) {
        const facing = isFacingScreen();
        let rate;
        if (moved) rate = -AWARENESS_DECAY_MOVING;
        else if (facing) rate = AWARENESS_GAIN_IDLE_FACING;
        else rate = AWARENESS_GAIN_IDLE;
        progression.awareness += rate * delta;
        progression.awareness -= AWARENESS_DECAY_PASSIVE * delta;
        progression.awareness = Math.max(0, Math.min(1, progression.awareness));
    }

    if (room !== lastRoomSeen) {
        progression.roomEnteredAt = time;
        // Reset don't-move beat on room change
        progression.dontMove = { state: 'idle', startedAt: 0 };
    }

    // Room 5 signature beat: every ~25s of room-5 time, fire a "don't move" challenge.
    if (room >= 5) {
        const secondsInRoom = (time - progression.roomEnteredAt) / 1000;
        const beat = progression.dontMove;

        if (!progression.blackoutTriggered && secondsInRoom * 1000 >= ROOM_FIVE_BLACKOUT_TRIGGER_MS) {
            progression.blackoutTriggered = true;
            beat.state = 'idle';
        }

        // Fire rate scales with awareness - aware player gets challenged sooner/more often.
        const fireChance = 0.003 * (1 + progression.awareness * 2);
        if (beat.state === 'idle' && secondsInRoom > 12 && rand() < fireChance) {
            // Inject the line directly, unified (no username)
            const text = pick(chatData.dontMove, rand());
            screenMessages.push({ user: null, text, unified: true });
            audioSystem.playMessage({ user: progression.seedUser, text, isSeed: true });
            beat.state = 'armed';
            beat.startedAt = time;
        }

        if (beat.state === 'armed') {
            const elapsed = (time - beat.startedAt) / 1000;
            if (moved) {
                // Player moved during the challenge -> visual corruption only.
                injectCorruption(CORRUPT_BURST_ON_DONTMOVE_FAIL);
                beat.state = 'failed';
                beat.startedAt = time;
            } else if (elapsed > 3) {
                beat.state = 'passed';
                beat.startedAt = time;
            }
        }

        if (
            (beat.state === 'failed' || beat.state === 'passed') &&
            (time - beat.startedAt) / 1000 > 4
        ) {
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

    screenCtx.clearRect(0, 0, 512, 512);
    screenCtx.fillStyle = '#000000';
    screenCtx.fillRect(0, 0, 512, 512);

    if (time - lastMessageTime > nextMessageDelay) {
        lastMessageTime = time;
        // TWEAK - MESSAGE CADENCE. roomPace scales delay per room (smaller = faster).
        // Base delay is 400-2600 ms scaled by roomPace. Room 1 pace=1.0, Room 5 pace≈0.52.
        const roomPace = Math.max(0.4, 1 - (room - 1) * 0.12);
        nextMessageDelay = (400 + Math.random() * 2000) * roomPace;

        const msg = pickNextMessage(room);
        if (msg) {
            screenMessages.push(msg);
            audioSystem.playMessage({
                user: msg.user || progression.seedUser,
                text: msg.text,
                isSeed: msg.user === progression.seedUser,
                unified: msg.unified,
                skipTts: msg.corrupted,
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

        // message - unified lines render in a pale desaturated tone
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

// Screen glow flash hook - main screen's point light per room
let glowFlashUntil = 0;
function flashGlow() {
    glowFlashUntil = performance.now() + 220;
}

// ------------------- DEV SHORTCUTS -------------------
// Number keys 1-5 jump straight to that room (skip the z-threshold walk).
// Useful for playtesting the final arc without walking the whole hallway.
document.addEventListener('keydown', (e) => {
    if (!DEBUG) return;
    if (e.key >= '1' && e.key <= '5') {
        const target = parseInt(e.key, 10);
        roomController.jumpTo?.(target);
        // Teleport into the room's world position and face the TV (toward ring center).
        const c = ROOM_CENTERS[target - 1];
        player.object.position.set(c.x, player.object.position.y, c.z);
        // Player yaw: face toward origin. yawObject forward = -Z by default,
        // so rotating by ROOM_YAWS[target-1] aligns its -Z with world "toward-origin".
        player.object.rotation.y = ROOM_YAWS[target - 1];
        debugLog('[dev] jumped to room', target);
    }
});

if (DEBUG) {
    window.qwn = { rand, player, rooms, roomController, audioSystem, progression, handleCollisions, colliderGroups };
}

// ------------------- LOOP -------------------
let lastTime = null;
const _tmpVec = new THREE.Vector3();
let lastMechanicRoom = 1;
let pendingBackDoorClose = null;

function scheduleBackDoorClose(roomIndex, now = performance.now()) {
    if (roomIndex <= 0) {
        pendingBackDoorClose = null;
        return;
    }
    pendingBackDoorClose = {
        roomIndex,
        dueAt: now + BACK_GATE_CLOSE_DELAY_MS,
    };
}

function updatePendingBackDoorClose(now) {
    if (!pendingBackDoorClose || now < pendingBackDoorClose.dueAt) return;
    closeBackDoorGate(pendingBackDoorClose.roomIndex);
    pendingBackDoorClose = null;
}

function animate(time) {
    if (lastTime !== null && time - lastTime < TARGET_FRAME_MS) {
        requestAnimationFrame(animate);
        return;
    }

    const delta = lastTime === null ? 0 : Math.min((time - lastTime) / 1000, 0.1);
    lastTime = time;

    if (gameFlow.screen !== GAME_SCREENS.PLAYING) {
        audioSystem.update(delta, camera);
        psx.render();
        requestAnimationFrame(animate);
        return;
    }

    player.update(delta);
    player.checkInteractionKey();
    updateInteractionFeedback();
    handleCollisions(player);
    const playerPos = player.object.position;

    // Wall collisions now handled by colliders[] from geometry.js. Corridors gate X.
    audioSystem.update(delta, camera);

    roomController.update(delta, {
        player,
        camera,
        screenMessages,
    });
    const currentRoomIndex = roomController.getCurrentRoom();
    const now = performance.now();
    if (currentRoomIndex !== lastMechanicRoom) {
        scheduleBackDoorClose(currentRoomIndex - 1, now);
        scheduleCameraButtonReveal(currentRoomIndex - 1, now);
        lastMechanicRoom = currentRoomIndex;
    }
    updatePendingBackDoorClose(now);
    updateCameraButtonReveals(now);
    audioSystem.setRoom(finaleBlackoutActive ? 5 : currentRoomIndex);
    // Rooms are human-numbered 1..5; the rooms[] array is 0-indexed.
    const physicalIndex = currentRoomIndex - 1;
    if (rooms[physicalIndex]) {
        screenCtx = rooms[physicalIndex].screenCtx;
        screenTexture = rooms[physicalIndex].screenTexture;
    }

    updateProgression(delta, time, currentRoomIndex);
    if (progression.blackoutTriggered) {
        triggerFinaleBlackout();
    }
    if (
        finaleBlackoutActive &&
        !finaleExitButtonShown &&
        performance.now() - finaleBlackoutStartedAt >= FINALE_EXIT_BUTTON_DELAY_MS
    ) {
        revealFinaleExitButton();
    }
    if (!finaleBlackoutActive) {
        drawScreenChat(time);
    }
    updateForwardDoorGates(time);

    // Fluorescent follows the player directly (rooms AND corridors). We lerp its
    // XZ toward the player each frame so corridors aren't dark - a hard snap
    // would look teleport-y when you cross a doorway.
    if (finaleBlackoutActive) {
        positionFinaleLight();
    } else {
        const lerpF = 1 - Math.pow(0.001, delta); // framerate-independent smoothing
        fluorescent.position.x += (playerPos.x - fluorescent.position.x) * lerpF;
        fluorescent.position.z += (playerPos.z - fluorescent.position.z) * lerpF;
        fluorescent.position.y = FLUORESCENT_Y;
        fluorescent.lookAt(fluorescent.position.x, 0, fluorescent.position.z);
        // TWEAK - FLICKER. flickerAmp = base + (room-1)*step. Higher = more unstable.
        const flickerAmp = 0.02 + (currentRoomIndex - 1) * 0.04;
        const flicker = 0.9 + Math.sin(time * 0.01) * flickerAmp + Math.random() * flickerAmp;
        const lightIndex = Math.max(0, Math.min(4, currentRoomIndex - 1));
        fluorescent.color.setHex(FLUORESCENT_ROOM_COLORS[lightIndex]);
        ambient.color.setHex(currentRoomIndex >= 5 ? 0x2b0508 : AMBIENT_COLOR);
        ambient.intensity = AMBIENT_INTENSITY * AMBIENT_ROOM_DIMMERS[lightIndex];
        fluorescent.intensity = FLUORESCENT_INTENSITY_BASE * FLUORESCENT_ROOM_DIMMERS[lightIndex] * flicker;
        // Fluorescent light stays in current room only (doesn't follow into corridors)
        // Position it at the center of the current room
        if (rooms[physicalIndex]) {
            const roomCenter = rooms[physicalIndex].group.position;
            fluorescent.position.x = roomCenter.x;
            fluorescent.position.z = roomCenter.z;
            fluorescent.position.y = FLUORESCENT_Y;
            fluorescent.lookAt(fluorescent.position.x, 0, fluorescent.position.z);
        }
    }

    // Hotdog GLB: tick its idle animation mixer (real 3D model, no billboard).
    if (hotdog.userData.mixer) hotdog.userData.mixer.update(delta);
    // Add a static hallway light that illuminates corridor midpoints
    // This will be handled by modifying the corridor creation in geometry.js

    // Make hotdog face the player
    hotdog.lookAt(playerPos.x, hotdog.position.y, playerPos.z);

    // Screen glow: base color + flash pulse for Room 2 meta lines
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

    psx.render();
    requestAnimationFrame(animate);
}

animate(0);

window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    psx?.setSize(window.innerWidth, window.innerHeight);
});
