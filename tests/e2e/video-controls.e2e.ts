import { expect, test } from '@playwright/test';
import { IgHelperE2E, VITE_URL } from './harness.ts';

test('Post and Reel video controls keep Download without a thumbnail action', { tag: '@ui' }, async ({}, info) => {
    const e2e = new IgHelperE2E();
    await e2e.connectBrowser(info.project.name);
    const page = await e2e.createPage();
    try {
        await page.goto(`${VITE_URL}/src/features/reel/controls.jsx`, { waitUntil: 'domcontentloaded' });
        const result = await page.evaluate(async () => {
            globalThis.GM_getResourceText = () => '{}';
            globalThis.GM_getValue = (_key, fallback) => fallback;
            document.body.innerHTML = `
                <article data-snig="canDownload">
                    <div><div><div><div><div role="region" style="width:300px;overflow:hidden"><div>
                        <ul class="slides" style="display:flex;margin:0;padding:0">
                            <li class="slide" style="flex:0 0 300px"><video controls></video><img alt="Video poster" src="/fixture-selected.png"></li>
                            <li class="slide" style="flex:0 0 300px"><img alt="Image" src="/fixture-selected.png"></li>
                        </ul>
                    </div></div></div></div></div></div>
                    <div id="post"></div>
                </article>
                <div id="reel"></div>
                <div id="story"></div>
                <div id="highlight"></div>
            `;
            const { mountMediaControls, mountPostControls } = await import('/src/features/post/controls.jsx');
            const { copyPostResourceToClipboard } = await import('/src/features/post/actions.js');
            const { mountReelControls } = await import('/src/features/reel/controls.jsx');
            const post = document.querySelector('#post');
            const reel = document.querySelector('#reel');
            let downloads = 0;
            let newTabs = 0;
            let copies = 0;
            let separateThumbnails = 0;
            const actions = { download: () => downloads++, newTab: () => newTabs++, thumbnail: () => { throw new Error('removed action ran'); } };
            const postOptions = { showMediaPreview: true, showOpenInNewTab: true, showDownloadAll: true, actions };
            mountPostControls(post, { ...postOptions, mediaType: 'video' });
            const reelHost = mountReelControls(reel, null, actions);
            for (const selector of ['#story', '#highlight']) {
                const host = document.querySelector(selector);
                mountMediaControls(host, { mediaType: 'video', actions: { thumbnail: () => separateThumbnails++ } });
                host.shadowRoot.querySelector('.IG_THUMBNAIL_MAIN').click();
            }

            const controls = (root, prefix) => ({
                thumbnail: Boolean(root.querySelector('.IG_THUMBNAIL_MAIN, .IG_REELS_THUMBNAIL, [data-ih-locale-title="VIDEO_THUMBNAIL"]')),
                download: Boolean(root.querySelector(prefix.download)),
                newTab: Boolean(root.querySelector(prefix.newTab)),
            });
            const postVideo = controls(post.shadowRoot, { download: '.IG_DW_MAIN', newTab: '.IG_NEWTAB_MAIN' });
            const reelVideo = controls(reelHost.shadowRoot, { download: '.IG_REELS', newTab: '.IG_REELS_NEWTAB' });
            const batch = Boolean(post.shadowRoot.querySelector('.IG_DW_ALL_MAIN'));
            post.shadowRoot.querySelector('.IG_DW_MAIN').click();
            reelHost.shadowRoot.querySelector('.IG_REELS').click();
            reelHost.shadowRoot.querySelector('.IG_REELS_NEWTAB').click();

            Object.defineProperty(navigator, 'clipboard', { value: { write: async () => { copies++; } } });
            globalThis.ClipboardItem ??= class ClipboardFixtureItem {};
            const fetchImage = globalThis.fetch;
            globalThis.fetch = async () => new Response(new Blob(['fixture'], { type: 'image/png' }));
            try {
                const copiedVideo = await copyPostResourceToClipboard(post);
                document.querySelector('.slides').style.transform = 'translateX(-300px)';
                mountPostControls(post, { ...postOptions, mediaType: 'image' });
                const copiedImage = await copyPostResourceToClipboard(post);
                return {
                    postVideo, reelVideo, batch, downloads, newTabs, copies, copiedVideo, copiedImage, separateThumbnails,
                    imageViewer: Boolean(post.shadowRoot.querySelector('.IG_IMAGE_VIEWER')),
                };
            } finally {
                globalThis.fetch = fetchImage;
            }
        });
        expect(result).toEqual({
            postVideo: { thumbnail: false, download: true, newTab: true },
            reelVideo: { thumbnail: false, download: true, newTab: true },
            batch: true,
            downloads: 2,
            newTabs: 1,
            copies: 1,
            separateThumbnails: 2,
            copiedVideo: false,
            copiedImage: true,
            imageViewer: true,
        });
    } finally {
        await page.close();
    }
});
