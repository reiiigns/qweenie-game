import * as THREE from 'three';
import { chatData } from './chatData.js';

export function createTextSprite(text) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  canvas.width = 512;
  canvas.height = 128;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = 'white';
  ctx.font = '24px monospace';
  ctx.fillText(text, 10, 64);

  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.SpriteMaterial({ map: texture });

  const sprite = new THREE.Sprite(material);
  sprite.scale.set(2.5, 0.6, 1);

  return sprite;
}

export function createNPC(scene, rand) {
  const geometry = new THREE.BoxGeometry(0.6, 1.6, 0.6);
  const material = new THREE.MeshStandardMaterial({ color: 0x8888ff });

  const npc = new THREE.Mesh(geometry, material);

  npc.position.set((rand() - 0.5) * 4, 0.8, (rand() - 0.5) * 4);

  scene.add(npc);

  const username =
    chatData.usernames[Math.floor(rand() * chatData.usernames.length)];
  const isAnomaly = rand() > 0.7;

  let dialogueSprite = null;

  function getDialogue() {
    if (isAnomaly && rand() > 0.6) {
      return chatData.corrupted[Math.floor(rand() * chatData.corrupted.length)];
    }

    return chatData.messages[Math.floor(rand() * chatData.messages.length)];
  }

  function update(camera) {
    const target = new THREE.Vector3();
    target.copy(camera.position);
    target.y = npc.position.y;

    npc.lookAt(target);
  }

  return { npc, username, getDialogue, isAnomaly, dialogueSprite, update };
}
