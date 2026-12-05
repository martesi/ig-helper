import { expect, test } from 'bun:test';
import { thumbnailFileType } from '../../src/shared/thumbnail-format';

test('thumbnail filename extension comes from the bytes, not the server content type', async () => {
    const jpeg = new Blob([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)], { type: 'application/octet-stream' });
    const webp = new Blob(['RIFF', Uint8Array.of(0, 0, 0, 0), 'WEBP'], { type: 'image/jpeg' });
    expect(await thumbnailFileType(jpeg)).toBe('jpg');
    expect(await thumbnailFileType(webp)).toBe('webp');
});

test('MP4, HTML errors and empty responses cannot be saved as thumbnails', async () => {
    const misleadingType = { type: 'image/jpeg' };
    const mp4 = new Blob([Uint8Array.of(0, 0, 0, 24), 'ftypisom'], misleadingType);
    expect(await thumbnailFileType(mp4)).toBeNull();
    expect(await thumbnailFileType(new Blob(['<html>Login required</html>'], misleadingType))).toBeNull();
    expect(await thumbnailFileType(new Blob())).toBeNull();
});
