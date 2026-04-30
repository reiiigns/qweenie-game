import * as THREE from 'three';

export function createPlayer(camera) {
  const yawObject = new THREE.Object3D();
  const pitchObject = new THREE.Object3D();

  yawObject.add(pitchObject);
  pitchObject.add(camera);

  const velocity = new THREE.Vector3();
  const direction = new THREE.Vector3();

  const keys = {
    w: false,
    a: false,
    s: false,
    d: false,
    e: false,
    arrowleft: false,
    arrowright: false,
    arrowup: false,
    arrowdown: false,
  };

  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() in keys) keys[e.key.toLowerCase()] = true;
  });

  document.addEventListener('keyup', (e) => {
    if (e.key.toLowerCase() in keys) keys[e.key.toLowerCase()] = false;
  });

  document.addEventListener('mousemove', (e) => {
    if (!document.pointerLockElement) return;

    yawObject.rotation.y -= e.movementX * 0.002;
    pitchObject.rotation.x -= e.movementY * 0.002;

    pitchObject.rotation.x = Math.max(
      -Math.PI / 2,
      Math.min(Math.PI / 2, pitchObject.rotation.x)
    );
  });

  function update(delta) {
    direction.set(0, 0, 0);

    if (keys.w) direction.z += 1;
    if (keys.s) direction.z -= 1;
    if (keys.a) direction.x -= 1;
    if (keys.d) direction.x += 1;

    direction.normalize();

    const speed = 5;
    const keyboardLookSpeed = 1.9;

    if (!document.pointerLockElement) {
      if (keys.arrowleft) yawObject.rotation.y += keyboardLookSpeed * delta;
      if (keys.arrowright) yawObject.rotation.y -= keyboardLookSpeed * delta;
      if (keys.arrowup) pitchObject.rotation.x += keyboardLookSpeed * delta;
      if (keys.arrowdown) pitchObject.rotation.x -= keyboardLookSpeed * delta;

      pitchObject.rotation.x = Math.max(
        -Math.PI / 2,
        Math.min(Math.PI / 2, pitchObject.rotation.x)
      );
    }

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
      yawObject.quaternion
    );
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
      yawObject.quaternion
    );

    yawObject.position.add(forward.multiplyScalar(direction.z * speed * delta));
    yawObject.position.add(right.multiplyScalar(direction.x * speed * delta));
  }

  const raycaster = new THREE.Raycaster();
  const interactableObjects = [];
  let interactionCallback = null;

  function setInteractableObjects(objects) {
    interactableObjects.length = 0;
    interactableObjects.push(...objects);
  }

  function setInteractionCallback(callback) {
    interactionCallback = callback;
  }

  function checkInteraction() {
    if (!interactionCallback || interactableObjects.length === 0) return;

    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    const intersects = raycaster.intersectObjects(interactableObjects, false);

    if (intersects.length > 0 && intersects[0].distance < 3) {
      interactionCallback(intersects[0].object);
    }
  }

  function checkInteractionKey() {
    if (keys.e) {
      keys.e = false; // Prevent multiple firings
      checkInteraction();
    }
  }

  return { update, object: yawObject, setInteractableObjects, setInteractionCallback, checkInteractionKey };
}
