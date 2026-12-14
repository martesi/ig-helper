import { triggerDownload } from '../../shared/download';
import { _i18n } from '../../shared/i18n';
import { logger } from '../../shared/logger';
import { showToast } from '../../shared/ui/status.tsx';

export function findVisibleVideo(container: Element): HTMLVideoElement | null {
    const matches = Array.from(container.querySelectorAll('video')).filter(video => {
        if (!video.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
        const rect = video.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0
            && rect.left < innerWidth && rect.top < innerHeight;
    });
    return matches.length === 1 ? matches[0] : null;
}

export async function saveCurrentVideoFrame(video: HTMLVideoElement | null) {
    if (!video?.isConnected || video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
        || !video.videoWidth || !video.videoHeight) {
        showToast(_i18n('SAVE_FRAME_UNAVAILABLE'), 'warning');
        return;
    }

    await captureFrame(video)
        .then(frame => triggerDownload(frame, `instagram-frame-${Date.now()}.png`))
        .catch(error => {
            logger('saveCurrentVideoFrame', error);
            showToast(_i18n('SAVE_FRAME_FAILED'));
        });
}

function captureFrame(video: HTMLVideoElement): Promise<Blob> {
    return new Promise((resolve, reject) => {
        if (video.mediaKeys) throw new Error('Protected video cannot be captured');
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas 2D context unavailable');
        // Draw at the click, before PNG encoding. The browser enforces the canvas origin check.
        context.drawImage(video, 0, 0);
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG conversion failed')), 'image/png');
    });
}
