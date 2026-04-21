import * as THREE from 'three';
import { createPlayer } from './player.js';
import { createSeededRandom } from './seed.js';
import { createChatSystem } from './chatSystem.js';
import { chatData } from './chatData.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { createAudioSystem } from './audioSystem.js';
import { createRoomController } from './roomController.js';
import { createRoom, createProps, createCurvedCorridor, createHotdogSilhouette, createWallImages, ROOM_SIZE } from './geometry.js';
import { createPSXEffect } from './psxEffect.js';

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
console.log('[wall-images] loaded', WALL_TEXTURES.length, 'textures from src/qweenie-imgs/');

// TWEAK — wall image frequency per room (index 0 = Room 1). Increases with dread.
// Room 1-2 are clean; Room 3 has a few scattered images, Room 5 is covered in them.
const WALL_IMAGE_COUNTS = [0, 0, 3, 7, 12];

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
    return text.replace(/:w+: /g, (match) => emotes[match] || match);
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
    justdollymama: "#a3c2ff",
    lurking: "#181818",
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
console.log('[seed user]', seedUser);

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

function rememberRecent(text) {
    if (!text) return;
    recentTexts.push(text);
    if (recentTexts.length > REPEAT_WINDOW) recentTexts.shift();
}
function wasRecent(text) {
    return recentTexts.includes(text);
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
        audioSystem.playMessage({ user: null, text, isSeed: false, unified: true });
    }
    if (screenMessages.length > 25) screenMessages.shift();
}

// ------------------- LIGHT -------------------
// TWEAK - AMBIENT & FLUORESCENT (color, intensity, size)
const AMBIENT_COLOR = 0x555566;
const AMBIENT_INTENSITY = 0.77;
const FLUORESCENT_COLOR = 0x99bbff;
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

const rooms = [];
for (let i = 0; i < 5; i++) {
    // Every room is part of a loop, but Room 1's +X door (player's right when facing TV)
    // is sealed so the directional cue is unambiguous - only the -X exit is open.
    const doors = {
        '-x': { width: 2.5, height: 2.7 },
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
    rooms.push(room);

    // Collider group per room (shared origin/yaw for all walls+props)
    colliderGroups.push({
        origin: ROOM_CENTERS[i].clone(),
        yaw: ROOM_YAWS[i],
        boxes: room.localBoxes,
    });
}
// Curved corridors connecting the loop.
// With TV walls facing inward, the -X door (player's left when facing TV) opens
// toward the NEXT room CCW around the ring; +X opens toward the previous room.
// Store corridor information for room transition blocking
const corridorInfo = [];
for (let i = 0; i < 5; i++) {
    const next = (i + 1) % 5;
    const from = worldDoor(i, DOOR_LOCAL_MINUS_X);
    const to = worldDoor(next, DOOR_LOCAL_PLUS_X);
    // Wall normals at each door - corridor exits perpendicular to each wall.
    const outwardFrom = worldDoorDir(i, DIR_MINUS_X);
    const outwardTo = worldDoorDir(next, DIR_PLUS_X);
    const { colliderGroups: segGroups } = createCurvedCorridor({
        from, to,
        outwardFrom, outwardTo,
        segments: CORRIDOR_SEGMENTS,
        width: CORRIDOR_WIDTH,
        height: CORRIDOR_HEIGHT,
        scene,
    });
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
    const currentRoom = roomController.getCurrentRoom();
    const previousRoom = roomController.getPreviousRoom();

    for (let iter = 0; iter < COLLISION_ITERATIONS; iter++) {
        for (const grp of colliderGroups) {
            // Skip tube colliders for corridors that should be closed
            if (grp.type === 'tube') {
                // Check if this corridor should be blocked (connecting current and previous room)
                let shouldBlock = false;
                for (const corridor of corridorInfo) {
                    // Check if this corridor's collider group matches one we're checking
                    if (corridor.colliderGroups.includes(grp)) {
                        // Block if we're going from previousRoom to currentRoom or vice versa
                        if ((corridor.fromRoom === previousRoom && corridor.toRoom === currentRoom) ||
                            (corridor.fromRoom === currentRoom && corridor.toRoom === previousRoom)) {
                            shouldBlock = true;
                            break;
                        }
                    }
                }
                if (shouldBlock) {
                    // Don't apply collision for this corridor - effectively closing it
                    continue;
                }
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
        return { user: pick(otherUsers, rand()), text: pick(chatData.unifiedLines, rand()), unified: false };
    }

    // ---- Room 3: identity bleed - others copy seed user's recent phrases ----
    if (room >= 3) {
        // Rare: a seed-phrase echo comes back corrupted (the bleed glitches)
        if (progression.seedPhrases.length && rand() < CORRUPT_CHANCE_R3) {
            return { user: pick(otherUsers, rand()), text: pick(chatData.corrupted, rand()), unified: false, corrupted: true };
        }
        // 30% chance another user echoes a recent seed phrase
        if (progression.seedPhrases.length && rand() < 0.3) {
            return {
                user: pick(otherUsers, rand()),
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
            return { user: pick(otherUsers, rand()), text: pick(chatData.bleedLines, rand()), unified: false };
        }
        // Otherwise: normal chatter
        return { user: pick(otherUsers, rand()), text: pick(textList, rand()), unified: false };
    }

    // ---- Room 2: awareness - chat reacts to idle player, seed user appears more ----
    if (room >= 2) {
        // Awareness-boosted: higher awareness -> more addressed lines.
        // Base 40% at idle, +30% scaled by awareness meter (max 70% when fully aware).
        const awarenessBonus = progression.awareness * 0.3;
        if (progression.idleSeconds > 3 && rand() < 0.4 + awarenessBonus) {
            const user = rand() < 0.5 ? progression.seedUser : pick(otherUsers, rand());
            return { user, text: pick(chatData.awarenessLines, rand()), unified: false };
        }
        // 35% chance seed user speaks normally
        if (rand() < 0.35) {
            const text = pick(textList, rand());
            rememberSeedPhrase(text);
            return { user: progression.seedUser, text, unified: false };
        }
        return { user: pick(otherUsers, rand()), text: pick(textList, rand()), unified: false };
    }

    // ---- Room 1: baseline - random chat, seed user is silent/hidden ----
    const user = pick(userList, rand());
    const text = pick(textList, rand());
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
                // Player moved during the challenge -> distort + corruption burst
                audioSystem.setDistort?.(1);
                injectCorruption(CORRUPT_BURST_ON_DONTMOVE_FAIL);
                beat.state = 'failed';
                beat.startedAt = time;
            } else if (elapsed > 3) {
                // Player stayed still -> voices soften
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
    if (e.key >= '1' && e.key <= '5') {
        const target = parseInt(e.key, 10);
        roomController.jumpTo?.(target);
        // Teleport into the room's world position and face the TV (toward ring center).
        const c = ROOM_CENTERS[target - 1];
        player.object.position.set(c.x, player.object.position.y, c.z);
        // Player yaw: face toward origin. yawObject forward = -Z by default,
        // so rotating by ROOM_YAWS[target-1] aligns its -Z with world "toward-origin".
        player.object.rotation.y = ROOM_YAWS[target - 1];
        console.log('[dev] jumped to room', target);
    }
});

// Expose handles for manual probing in the devtools console.
window.qwn = { rand, player, rooms, roomController, audioSystem, progression, handleCollisions, colliderGroups };

// ------------------- LOOP -------------------
let lastTime = 0;
const _tmpVec = new THREE.Vector3();

function animate(time) {
    const delta = (time - lastTime) / 1000;
    lastTime = time;

    player.update(delta);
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
    audioSystem.setRoom(currentRoomIndex);
    // Rooms are human-numbered 1..5; the rooms[] array is 0-indexed.
    const physicalIndex = currentRoomIndex - 1;
    if (rooms[physicalIndex]) {
        screenCtx = rooms[physicalIndex].screenCtx;
        screenTexture = rooms[physicalIndex].screenTexture;
    }

    updateProgression(delta, time, currentRoomIndex);
    drawScreenChat(time);

    // Fluorescent follows the player directly (rooms AND corridors). We lerp its
    // XZ toward the player each frame so corridors aren't dark - a hard snap
    // would look teleport-y when you cross a doorway.
    const lerpF = 1 - Math.pow(0.001, delta); // framerate-independent smoothing
    fluorescent.position.x += (playerPos.x - fluorescent.position.x) * lerpF;
    fluorescent.position.z += (playerPos.z - fluorescent.position.z) * lerpF;
    fluorescent.position.y = FLUORESCENT_Y;
    fluorescent.lookAt(fluorescent.position.x, 0, fluorescent.position.z);
    // TWEAK - FLICKER. flickerAmp = base + (room-1)*step. Higher = more unstable.
    const flickerAmp = 0.02 + (currentRoomIndex - 1) * 0.04;
    const flicker = 0.9 + Math.sin(time * 0.01) * flickerAmp + Math.random() * flickerAmp;
    fluorescent.intensity = FLUORESCENT_INTENSITY_BASE * flicker;
    // Fluorescent light stays in current room only (doesn't follow into corridors)
    // Position it at the center of the current room
    if (rooms[physicalIndex]) {
        const roomCenter = rooms[physicalIndex].group.position;
        fluorescent.position.x = roomCenter.x;
        fluorescent.position.z = roomCenter.z;
        fluorescent.position.y = FLUORESCENT_Y;
        fluorescent.lookAt(fluorescent.position.x, 0, fluorescent.position.z);
    }

    // Hotdog GLB: tick its idle animation mixer (real 3D model, no billboard).
    if (hotdog.userData.mixer) hotdog.userData.mixer.update(delta);
    // Add a static hallway light that illuminates corridor midpoints
    // This will be handled by modifying the corridor creation in geometry.js

    // Make hotdog face the player
    hotdog.lookAt(playerPos.x, hotdog.position.y, playerPos.z);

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

    psx.render();
    requestAnimationFrame(animate);
}

animate(0);

// ------------------- INPUT -------------------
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
    psx?.setSize(window.innerWidth, window.innerHeight);
});
