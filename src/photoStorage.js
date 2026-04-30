class PhotoStorage {
  constructor() {
    this.photos = new Map();
    this.MAX_PHOTOS_PER_ROOM = 3;
  }

  addPhoto(roomIndex, photoData) {
    if (!this.photos.has(roomIndex)) {
      this.photos.set(roomIndex, []);
    }
    
    const roomPhotos = this.photos.get(roomIndex);
    if (roomPhotos.length >= this.MAX_PHOTOS_PER_ROOM) {
      roomPhotos.shift();
    }
    
    const photoId = `${roomIndex}_${Date.now()}`;
    const photo = {
      id: photoId,
      roomIndex,
      data: photoData,
      timestamp: Date.now()
    };
    
    roomPhotos.push(photo);
    return photo;
  }

  getRoomPhotos(roomIndex) {
    return this.photos.get(roomIndex) || [];
  }

  removePhoto(roomIndex, photoId) {
    const roomPhotos = this.photos.get(roomIndex);
    if (roomPhotos) {
      const index = roomPhotos.findIndex(p => p.id === photoId);
      if (index !== -1) {
        roomPhotos.splice(index, 1);
        return true;
      }
    }
    return false;
  }

  clearRoom(roomIndex) {
    this.photos.delete(roomIndex);
  }

  getPhotoCount(roomIndex) {
    return this.photos.get(roomIndex)?.length || 0;
  }

  getAllPhotos() {
    const allPhotos = {};
    this.photos.forEach((roomPhotos, roomIndex) => {
      allPhotos[roomIndex] = roomPhotos.map(p => ({
        id: p.id,
        timestamp: p.timestamp
      }));
    });
    return allPhotos;
  }
}

export const photoStorage = new PhotoStorage();