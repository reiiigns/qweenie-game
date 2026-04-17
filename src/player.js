import * as THREE from 'three';

export function createPlayer(camera) {
  const yawObject = new THREE.Object3D();
  const pitchObject = new THREE.Object3D();

  yawObject.add(pitchObject);
  pitchObject.add(camera);

  const velocity = new THREE.Vector3();
  const direction = new THREE.Vector3();

  const keys = { w: false, a: false, s: false, d: false };

  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() in keys) keys[e.key.toLowerCase()] = true;
  });

  document.addEventListener('keyup', (e) => {
    if (e.key.toLowerCase() in keys) keys[e.key.toLowerCase()] = false;
  });

  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== document.body) return;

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

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
      yawObject.quaternion
    );
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
      yawObject.quaternion
    );

    yawObject.position.add(forward.multiplyScalar(direction.z * speed * delta));
    yawObject.position.add(right.multiplyScalar(direction.x * speed * delta));
  }

  return { update, object: yawObject };
}
