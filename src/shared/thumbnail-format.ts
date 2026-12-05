/** Check the downloaded thumbnail bytes instead of trusting the URL or response MIME type. */
export async function thumbnailFileType(blob: Blob): Promise<string | null> {
    const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const matches = (offset: number, signature: number[]) =>
        signature.every((byte, index) => bytes[offset + index] === byte);
    const ascii = (offset: number, length: number) => String.fromCharCode(...bytes.subarray(offset, offset + length));

    if (matches(0, [0xff, 0xd8, 0xff])) return 'jpg';
    if (matches(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
    if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
    if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'gif';
    if (ascii(4, 4) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 4))) return 'avif';
    return null;
}
