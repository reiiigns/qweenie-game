const MAX_PHOTOS_PER_ROOM = 3;
const CAMERA_CONSTRAINTS = {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30 }
};
const OBS_CAMERA_CROP = {
    enabled: true,
    centerX: 0.35,
    centerY: 0.5,
    height: 0.845,
    aspect: 4 / 5
};

function isObsCamera(device) {
    const label = device.label.toLowerCase();
    return label.includes('obs') || label.includes('virtual');
}

function stopStream(stream) {
    stream?.getTracks?.().forEach(track => track.stop());
}

async function listVideoDevices() {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter(device => device.kind === 'videoinput');
}

async function getCameraStream() {
    if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices?.enumerateDevices) {
        throw new Error('Camera capture is not supported in this browser.');
    }

    let permissionProbe = null;

    try {
        let videoDevices = await listVideoDevices();
        
        console.log('Available video devices:', videoDevices.map(d => d.label));

        if (videoDevices.length > 0 && videoDevices.every(device => !device.label)) {
            permissionProbe = await navigator.mediaDevices.getUserMedia({ video: CAMERA_CONSTRAINTS });
            stopStream(permissionProbe);
            permissionProbe = null;
            videoDevices = await listVideoDevices();
            console.log('Available video devices after permission:', videoDevices.map(d => d.label));
        }
        
        const obsCamera = videoDevices.find(isObsCamera);
        
        if (!obsCamera) {
            throw new Error('OBS Virtual Camera not found. Start OBS Studio, enable Virtual Camera, then try again.');
        }
        
        console.log('Using OBS Virtual Camera:', obsCamera.label);
        const stream = await navigator.mediaDevices.getUserMedia({ 
            video: { 
                deviceId: { exact: obsCamera.deviceId },
                ...CAMERA_CONSTRAINTS
            }
        });
        return stream;
        
    } catch (error) {
        stopStream(permissionProbe);
        console.error('Error accessing camera:', error);
        if (error.name === 'NotReadableError') {
            throw new Error('OBS Virtual Camera is unavailable or already in use. Check OBS Studio and try again.');
        }
        if (error.name === 'NotAllowedError') {
            throw new Error('Camera permission denied. Please allow camera access in your browser.');
        }
        if (error.name === 'NotFoundError') {
            throw new Error('No camera found. Please connect a camera or enable OBS Virtual Camera.');
        }
        throw error;
    }
}

async function waitForVideoFrame(video, timeoutMs = 5000) {
    const startedAt = performance.now();

    while (performance.now() - startedAt < timeoutMs) {
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0 && video.videoHeight > 0) {
            return;
        }

        await new Promise(resolve => requestAnimationFrame(resolve));
    }

    throw new Error('Camera timeout or no video data');
}

async function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (!blob) {
                reject(new Error('Photo capture failed'));
                return;
            }

            resolve(blob);
        }, 'image/png');
    });
}

function getObsCameraCropRect(video) {
    if (!OBS_CAMERA_CROP.enabled) {
        return {
            x: 0,
            y: 0,
            width: video.videoWidth,
            height: video.videoHeight
        };
    }

    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    const height = Math.max(1, Math.round(sourceHeight * OBS_CAMERA_CROP.height));
    const width = Math.max(1, Math.round(height * OBS_CAMERA_CROP.aspect));
    const centerX = Math.round(sourceWidth * OBS_CAMERA_CROP.centerX);
    const centerY = Math.round(sourceHeight * OBS_CAMERA_CROP.centerY);
    const x = Math.max(0, Math.min(sourceWidth - width, centerX - Math.round(width / 2)));
    const y = Math.max(0, Math.min(sourceHeight - height, centerY - Math.round(height / 2)));

    return { x, y, width, height };
}

async function capturePhoto(stream) {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;

    try {
        await video.play();
        await waitForVideoFrame(video);

        console.log('Capturing OBS frame:', video.videoWidth, 'x', video.videoHeight);

        const crop = getObsCameraCropRect(video);
        const canvas = document.createElement('canvas');
        canvas.width = crop.width;
        canvas.height = crop.height;
        
        const ctx = canvas.getContext('2d');
        ctx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
        
        const blob = await canvasToBlob(canvas);
        console.log('Blob created:', blob.size, 'bytes');

        return { canvas, blob };
    } finally {
        stopStream(stream);
        video.pause();
        video.srcObject = null;
    }
}

export {
    getCameraStream,
    capturePhoto,
    MAX_PHOTOS_PER_ROOM
};
