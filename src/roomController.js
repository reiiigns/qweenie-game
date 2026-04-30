export function createRoomController({
  rand,
  chatData,
  audioSystem,
  chatSystem,
  roomCenters,
  roomYaws,
}) {
  let currentRoom = 1;
  let previousRoom = 1;

  let lastZ = 0;
  let hasTriggeredRoom = false;
  let roomLock = false;

  const ROOM_TRIGGER_Z = -7.5;
  const ROOM_RESET_Z = -6.5;
  const ROOM_SIZE = 8;
  const ROOM_DETECTION_THRESHOLD = ROOM_SIZE / 2 + 1;

  function enterRoom(room) {
    previousRoom = currentRoom;
    currentRoom = room;

    if (audioSystem?.setRoom) {
      audioSystem.setRoom(room);
    }

  }

  function nextRoom() {
    currentRoom++;
    if (currentRoom > 5) currentRoom = 1;
    enterRoom(currentRoom);
  }

  function isPlayerInRoom(playerPos, roomCenter, roomYaw) {
    const localPos = playerPos.clone().sub(roomCenter);
    const cy = Math.cos(-roomYaw);
    const sy = Math.sin(-roomYaw);
    const localX = localPos.x * cy - localPos.z * sy;
    const localZ = localPos.x * sy + localPos.z * cy;
    
    return Math.abs(localX) < ROOM_SIZE / 2 && Math.abs(localZ) < ROOM_SIZE / 2;
  }

  function isValidTransition(fromRoom, toRoom) {
    const validTransitions = {
      1: [2, 5],
      2: [1, 3],
      3: [2, 4],
      4: [3, 5],
      5: [4, 1]
    };
    return validTransitions[fromRoom]?.includes(toRoom);
  }

  function update(delta, { player, screenMessages }) {
    const playerPos = player.object.position;

    if (roomCenters && roomCenters.length > 0) {
      let detectedRoom = null;
      let minDist = Infinity;

      for (let i = 0; i < roomCenters.length; i++) {
        if (isPlayerInRoom(playerPos, roomCenters[i], roomYaws[i])) {
          const dist = playerPos.distanceTo(roomCenters[i]);
          if (dist < minDist) {
            minDist = dist;
            detectedRoom = i + 1;
          }
        }
      }

      if (detectedRoom && detectedRoom !== currentRoom) {
        if (isValidTransition(currentRoom, detectedRoom)) {
          enterRoom(detectedRoom);
        }
      }
    } else {
      const z = playerPos.z;

      const crossedForward =
        lastZ > ROOM_TRIGGER_Z && z <= ROOM_TRIGGER_Z;

      if (crossedForward && !hasTriggeredRoom && !roomLock) {
        hasTriggeredRoom = true;
        roomLock = true;
        nextRoom();
      }

      if (z > ROOM_RESET_Z) {
        hasTriggeredRoom = false;
        roomLock = false;
      }

      lastZ = z;
    }

    // ---------------- ROOM BEHAVIOR ----------------

    // ROOM 2 — awareness begins
    if (currentRoom >= 2) {
      if (Math.random() > 0.997) {
        screenMessages.push({
          user: '???',
          text: 'did that camera just move?',
        });
      }
    }

    // ROOM 3 — subtle drift
    if (currentRoom >= 3) {
      const t = Date.now() * 0.001;

      player.object.position.x += Math.sin(t) * 0.0005;
      player.object.position.z += Math.cos(t * 0.7) * 0.0003;

      if (Math.random() > 0.998) {
        screenMessages.push({
          user: 'viewer42',
          text: 'stop moving.',
        });
      }
    }

    // ROOM 4 — stronger pull
    if (currentRoom >= 4) {
      if (Math.random() > 0.995) {
        screenMessages.push({
          user: 'mod_bot',
          text: 'you are not supposed to be here',
        });
      }

      player.object.position.z -= 0.0008;
    }

    // ROOM 5 — identity collapse
    if (currentRoom >= 5) {
      if (Math.random() > 0.99) {
        screenMessages.push({
          user: 'STREAMER',
          text: 'why are you controlling me?',
        });
      }
    }

    // ---------------- SAFETY ----------------
    if (screenMessages.length > 25) {
      screenMessages.shift();
    }
  }

  // initial sync
  enterRoom(currentRoom);

  function jumpTo(room) {
    currentRoom = Math.max(1, Math.min(5, room));
    hasTriggeredRoom = true;
    roomLock = true;
    enterRoom(currentRoom);
  }

  return {
    update,
    nextRoom,
    jumpTo,
    getCurrentRoom: () => currentRoom,
    getPreviousRoom: () => previousRoom,
  };
}
