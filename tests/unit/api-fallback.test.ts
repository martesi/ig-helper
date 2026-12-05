import { expect, mock, test } from 'bun:test';
import { mockMediaState } from './fixtures/media-state';

// The Media API needs only this state; no browser DOM or Instagram cookies are required.
mockMediaState();
mock.module('../../src/shared/ui/status.tsx', () => ({ updateLoadingBar() {} }));
const { saveThumbnailFile } = await import('../../src/shared/download.ts');
const { getBlobMedia, getBlobMediaWithQueryID, getVideoThumbnailFromMetadata } = await import('../../src/shared/api.ts');

const shortcode = 'DeitHxulGZK';
const videoURL = 'https://cdn.example.test/video.mp4';

function videoMedia(videoVersions: Array<{ url: string }> | null = [{ url: videoURL }]) {
    return {
        pk: '123', code: shortcode, taken_at: 1700000000,
        owner: { username: 'example' },
        media_type: 2,
        video_versions: videoVersions,
        image_versions2: { candidates: [{ url: 'https://cdn.example.test/thumb.jpg' }] },
    };
}

function webInfo(...items: unknown[]) {
    return { data: { xdt_api__v1__media__shortcode__web_info: { items } } };
}

function fakeRequests(...replies: Array<{ status?: number; body?: unknown }>) {
    const calls: Array<{ anonymous: boolean; url: string }> = [];
    const request = (details: Tampermonkey.Request) => {
        calls.push({ anonymous: details.anonymous === true, url: String(details.url) });
        const reply = replies[calls.length - 1];
        queueMicrotask(() => details.onload?.({
            status: reply?.status ?? 200,
            response: JSON.stringify(reply?.body ?? {}),
            finalUrl: String(details.url),
        } as Tampermonkey.Response<object>));
        return { abort() {} };
    };
    return { request, calls };
}

async function withFakePage<T>(action: () => Promise<T>, scripts: string[] = []): Promise<T> {
    const previousDocument = globalThis.document;
    const scriptNodes = scripts.map(textContent => ({ textContent, type: 'application/json' }));
    globalThis.document = { querySelectorAll: () => scriptNodes } as unknown as Document;
    try {
        return await action();
    } finally {
        globalThis.document = previousDocument;
    }
}

function webRequest(request: ReturnType<typeof fakeRequests>['request']) {
    return withFakePage(() => getBlobMediaWithQueryID(shortcode, request));
}

test('embedded page media avoids a rate-limited API lookup', async () => {
    const fake = fakeRequests();
    const embedded = {
        code: shortcode,
        pk: '123',
        taken_at: 1700000000,
        media_type: 2,
        user: { username: 'example', pk: '42' },
        image_versions2: { candidates: [{ url: 'https://cdn.example.test/thumb.jpg' }] },
        video_versions: [{ url: videoURL }],
        video_dash_manifest: null,
    };
    const result = await withFakePage(
        () => getBlobMedia(shortcode, fake.request),
        [JSON.stringify({ data: { media: { code: shortcode }, nested: embedded } })],
    );

    expect(result.type).toBe('query_id');
    if (result.type !== 'query_id') return;
    expect(result.data.video_versions?.[0]?.url).toBe(videoURL);
    expect(result.data.owner.username).toBe('example');
    expect(fake.calls).toHaveLength(0);
});

test('public media is returned anonymously without touching the session', async () => {
    const fake = fakeRequests({ body: webInfo(videoMedia()) });
    const media = await webRequest(fake.request);
    expect(media.video_versions?.[0].url).toBe(videoURL);
    expect(fake.calls.map(call => call.anonymous)).toEqual([true]);
});

test('public images and mixed carousels remain anonymous', async () => {
    const image = { ...videoMedia(null), media_type: 1 };
    const carousel = { ...image, media_type: 8, carousel_media: [image, videoMedia()] };
    const fake = fakeRequests({ body: webInfo(image) }, { body: webInfo(carousel) });
    expect((await webRequest(fake.request)).image_versions2.candidates).toHaveLength(1);
    expect((await webRequest(fake.request)).carousel_media).toHaveLength(2);
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, true]);
});

test('carousel without children does not silently become a photo', async () => {
    const incomplete = { ...videoMedia(null), media_type: 8 };
    const complete = { ...incomplete, carousel_media: [videoMedia()] };
    const fake = fakeRequests({ body: webInfo(incomplete) }, { body: webInfo(complete) });
    const media = await webRequest(fake.request);
    expect(media.carousel_media).toHaveLength(1);
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, false]);
});

test('200 response without media retries with the current session', async () => {
    const fake = fakeRequests({ body: webInfo() }, { body: webInfo(videoMedia()) });
    const media = await webRequest(fake.request);
    expect(media.video_versions?.[0].url).toBe(videoURL);
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, false]);
});

test.each([401, 403, 404])('HTTP %i retries once with session', async status => {
    const fake = fakeRequests({ status }, { body: webInfo(videoMedia()) });
    const media = await webRequest(fake.request);
    expect(media.video_versions?.[0].url).toBe(videoURL);
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, false]);
});

test('malformed anonymous payload retries with session', async () => {
    const fake = fakeRequests({ body: { status: 'ok', data: {} } }, { body: webInfo(videoMedia()) });
    await webRequest(fake.request);
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, false]);
});

test('HTTP 200 API rejection retries with session including throttled responses', async () => {
    const denied = fakeRequests({ body: { status: 'fail', message: 'Media not available' } }, { body: webInfo(videoMedia()) });
    expect((await webRequest(denied.request)).video_versions?.[0].url).toBe(videoURL);
    expect(denied.calls.map(call => call.anonymous)).toEqual([true, false]);

    const throttled = fakeRequests(
        { body: { status: 'fail', message: 'Please wait a few minutes before you try again.' } },
        { body: webInfo(videoMedia()) },
    );
    expect((await webRequest(throttled.request)).video_versions?.[0].url).toBe(videoURL);
    expect(throttled.calls.map(call => call.anonymous)).toEqual([true, false]);
});

test('missing video versions are not accepted as a downloadable video', async () => {
    const fake = fakeRequests({ body: webInfo(videoMedia([])) }, { body: webInfo(videoMedia()) });
    const media = await webRequest(fake.request);
    expect(media.video_versions?.[0].url).toBe(videoURL);
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, false]);
});

test('missing and invalid video URLs retry before accepting a download', async () => {
    const missing = fakeRequests({ body: webInfo(videoMedia(null)) }, { body: webInfo(videoMedia()) });
    expect((await webRequest(missing.request)).video_versions?.[0].url).toBe(videoURL);
    expect(missing.calls.map(call => call.anonymous)).toEqual([true, false]);

    const invalid = fakeRequests(
        { body: webInfo({ ...videoMedia(), video_versions: [{ url: 'javascript:alert(1)' }] }) },
        { body: webInfo(videoMedia()) },
    );
    expect((await webRequest(invalid.request)).video_versions?.[0].url).toBe(videoURL);
    expect(invalid.calls.map(call => call.anonymous)).toEqual([true, false]);
});

test('HTTP rate limits retry with the authenticated session', async () => {
    const fake = fakeRequests({ status: 429 }, { body: webInfo(videoMedia()) });
    expect((await webRequest(fake.request)).video_versions?.[0].url).toBe(videoURL);
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, false]);
});

test('denied session access stays an error instead of claiming the post is private', async () => {
    const fake = fakeRequests({ status: 403 }, { status: 403 });
    await expect(webRequest(fake.request)).rejects.toThrow();
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, false]);
});

test('legacy denial retries modern media anonymously before using the session', async () => {
    const fake = fakeRequests(
        { status: 403 },
        { body: webInfo() },
        { body: webInfo(videoMedia()) },
    );
    const result = await withFakePage(() => getBlobMedia(shortcode, fake.request));
    expect(result.type).toBe('query_id');
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, true, false]);
});

test('working legacy video still avoids the modern endpoint and session', async () => {
    const fake = fakeRequests({ body: {
        data: { shortcode_media: {
            __typename: 'GraphVideo', id: '123', shortcode, owner: { username: 'example' },
            taken_at_timestamp: 1700000000,
            video_url: videoURL,
            display_resources: [{ src: 'https://cdn.example.test/1.jpg' }, { src: 'https://cdn.example.test/2.jpg' }],
        } },
    } });
    const result = await withFakePage(() => getBlobMedia(shortcode, fake.request));
    expect(result.type).toBe('query_hash');
    expect(fake.calls.map(call => call.anonymous)).toEqual([true]);
});

test('legacy video without a video URL falls back to usable modern media', async () => {
    const fake = fakeRequests({ body: {
        data: { shortcode_media: {
            __typename: 'GraphVideo', id: '123', shortcode, owner: { username: 'example' },
            taken_at_timestamp: 1700000000,
            display_resources: [{ src: 'https://cdn.example.test/1.jpg' }, { src: 'https://cdn.example.test/2.jpg' }],
        } },
    } }, { body: webInfo(videoMedia()) });
    const result = await withFakePage(() => getBlobMedia(shortcode, fake.request));
    expect(result.type).toBe('query_id');
    expect(fake.calls.map(call => call.anonymous)).toEqual([true, true]);
});

test('thumbnail lookup bypasses posterless embedded video without changing video lookup', async () => {
    const fake = fakeRequests({ body: webInfo(videoMedia()) });
    const posterless = { ...videoMedia(), image_versions2: { candidates: [] } };
    await withFakePage(async () => {
        const ordinary = await getBlobMedia(shortcode, fake.request);
        expect(ordinary.type).toBe('query_id');
        if (ordinary.type !== 'query_id') throw new Error('Expected embedded modern media');
        expect(ordinary.data.video_versions?.[0]?.url).toBe(videoURL);
        expect(fake.calls).toHaveLength(0);
        expect(await getVideoThumbnailFromMetadata(shortcode, undefined, fake.request)).toBe('https://cdn.example.test/thumb.jpg');
    }, [JSON.stringify(posterless)]);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].url).toContain('query_id=');
});

test('thumbnail lookup saves no candidate when metadata still has no image', async () => {
    const fake = fakeRequests({ body: webInfo({ ...videoMedia(), image_versions2: { candidates: [] } }) });
    expect(await withFakePage(() => getVideoThumbnailFromMetadata(shortcode, undefined, fake.request))).toBeNull();
    expect(fake.calls).toHaveLength(1);
});

test('thumbnail fallback matches the selected carousel video without using another item', async () => {
    const first = { ...videoMedia(), pk: '501' };
    const second = { ...videoMedia(), pk: '502', image_versions2: { candidates: [{ url: 'https://cdn.example.test/second.jpg' }] } };
    const carousel = { ...videoMedia(null), media_type: 8, carousel_media: [first, second] };
    const fake = fakeRequests({ body: webInfo(carousel) }, { body: webInfo(carousel) }, { body: webInfo(carousel) });
    await withFakePage(async () => {
        expect(await getVideoThumbnailFromMetadata(shortcode, { position: 2, mediaId: '502' }, fake.request)).toBe('https://cdn.example.test/second.jpg');
        expect(await getVideoThumbnailFromMetadata(shortcode, { position: 2, mediaId: '501' }, fake.request)).toBeNull();
        expect(await getVideoThumbnailFromMetadata(shortcode, undefined, fake.request)).toBeNull();
    });
});

test('thumbnail metadata and byte-checked saving work together for Post and Reel fixtures', async () => {
    const picture = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0);
    const imageURL = 'https://cdn.example.test/thumb.jpg';
    const previousFetch = globalThis.fetch;
    const previousDownload = globalThis.GM_download;
    const assets: string[] = [];
    const files: Array<{ name: string; bytes: number[] }> = [];
    globalThis.fetch = ((url: string) => {
        assets.push(url);
        return Promise.resolve(new Response(picture));
    }) as typeof fetch;
    globalThis.GM_download = details => {
        if (typeof details === 'string') throw new Error('Expected named download request');
        void previousFetch(details.url).then(response => response.arrayBuffer()).then(buffer => {
            files.push({ name: details.name, bytes: [...new Uint8Array(buffer)] });
            details.onload?.();
        }, () => details.onerror?.({ error: 'not_permitted' } as Tampermonkey.DownloadErrorResponse));
        return { abort: () => false };
    };
    try {
        await withFakePage(async () => {
            for (const sourceType of ['thumbnail', 'reels']) {
                const fallback = fakeRequests({ body: webInfo(videoMedia()) });
                const source = await getVideoThumbnailFromMetadata(shortcode, undefined, fallback.request);
                expect(fallback.calls).toHaveLength(1);
                expect(source).toBe(imageURL);
                const metadata = { sourceType, shortcode, timestamp: 1700000000, filetype: 'jpg' };
                if (!source) throw new Error('Fixture metadata did not return an image');
                expect(await saveThumbnailFile(source, metadata)).toBe(true);
                const missing = fakeRequests({ body: webInfo({ ...videoMedia(), image_versions2: { candidates: [] } }) });
                const missingSource = await getVideoThumbnailFromMetadata(shortcode, undefined, missing.request);
                expect(missingSource).toBeNull();
                if (missingSource) await saveThumbnailFile(missingSource, metadata);
            }
        });
    } finally {
        globalThis.fetch = previousFetch;
        globalThis.GM_download = previousDownload;
    }
    expect(assets).toEqual([imageURL, imageURL]);
    expect(files).toEqual(Array.from({ length: 2 }, () => ({ name: shortcode + '.jpg', bytes: [...picture] })));
});
