export function createRoomController({
  rand,
  chatData,
  audioSystem,
  chatSystem,
}) {
  let currentRoom = 1;
  let previousRoom = 1;

  let lastZ = 0;
  let hasTriggeredRoom = false;
  let roomLock = false; // 🔧 prevents multi-trigger bursts

  const ROOM_TRIGGER_Z = -7.5;
  const ROOM_RESET_Z = -6.5;

  function enterRoom(room) {
    console.log('Entering Room', room);
    previousRoom = currentRoom;
    currentRoom = room;

    if (audioSystem?.setRoom) {
      audioSystem.setRoom(room);
    }


    switch (room) {
      case 1:
        // 🔧 ensure room 1 always starts clean
        console.log('Room 1 initialized');
        break;

      case 2:
      case 3:
      case 4:
      case 5:
        break;
    }
  }

  function nextRoom() {
    currentRoom++;
    enterRoom(currentRoom);
  }

  function update(delta, { player, screenMessages }) {
    const z = player.object.position.z;

    // ---------------- ROOM TRANSITION ----------------
    const crossedForward =
      lastZ > ROOM_TRIGGER_Z && z <= ROOM_TRIGGER_Z;

    if (crossedForward && !hasTriggeredRoom && !roomLock) {
      hasTriggeredRoom = true;
      roomLock = true; // 🔒 lock prevents double triggers
      nextRoom();
    }

    if (z > ROOM_RESET_Z) {
      hasTriggeredRoom = false;
      roomLock = false; // 🔓 unlock when player clearly resets
    }

    lastZ = z;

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