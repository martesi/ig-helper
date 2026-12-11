import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import { IgHelperE2E, VITE_URL } from './harness.ts';

const frameLabel = 'Save current frame';
const firstClip = '/tests/fixtures/frames/green-yellow.webm';
const secondClip = '/tests/fixtures/frames/red-blue.webm';
const fixtureStyle = `<style>
    body { margin: 16px; }
    video, img { display:block; width:320px; height:245px; }
    .viewport { width:320px; overflow:hidden; }
    ul { display:flex; margin:0; padding:0; list-style:none; }
    li { flex:0 0 320px; }
    .reels { display:flex; gap:35px; }
    .rail { display:inline-flex; align-items:center; gap:12px; }
    svg { width:24px; height:24px; }
</style>`;

test.describe('Save current frame with local video fixtures', { tag: ['@ui', '@execution'] }, () => {
    const e2e = new IgHelperE2E();
    let page: Page;

    test.beforeEach(async ({}, testInfo) => {
        await e2e.connectBrowser(testInfo.project.name);
        page = await e2e.createPage();
        await page.addInitScript(() => {
            window.GM_getValue = (key, fallback) => key === 'UI_LANGUAGE' ? 'en-US' : fallback;
        });
    });

    test.afterEach(async () => { await page?.close(); });

    test('Post menu exports the selected slide at click time, with video pixels only', async () => {
        await fixture(page, '/p/frame-fixture/', `
            <article>
                <div><div><div><div><div class="viewport" role="group"><div id="slides">
                    <ul class="carousel">
                        <li class="slide">${video('other', firstClip)}</li>
                        <li class="slide">${video('active', secondClip, ' poster="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'96\' height=\'64\'%3E%3Crect width=\'96\' height=\'64\' fill=\'green\'/%3E%3C/svg%3E"')}</li>
                        <li class="slide"><img alt="A photo" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='64'/%3E"></li>
                    </ul>
                </div></div></div></div></div></div>
                <section><span><svg aria-label="Save"></svg></span></section>
            </article>`,
        `import { createDownloadButton } from '/src/features/post/post.ts'; createDownloadButton();`);

        const trigger = page.locator('.IG_DW_MAIN');
        const openMenu = () => trigger.press('ArrowDown');
        const waitForClose = () => expect(trigger).toHaveAttribute('aria-expanded', 'false');
        const frame = page.getByRole('menuitem', { name: frameLabel });
        await goToFrame(page.locator('#other'), 0.2);
        await goToFrame(page.locator('#active'), 0.2);
        await openMenu();
        await expectFrame(await clickAndDownload(page, frame), page, 80, 56, 1);

        await waitForClose();
        await openMenu();
        await expect(frame).toBeVisible();
        await selectSlide(page, 1);
        await waitForClose();
        await openMenu();
        await expectFrame(await clickAndDownload(page, frame), page, 96, 64, 0);
        await waitForClose();
        await goToFrame(page.locator('#active'), 1.6);
        await openMenu();
        await expectFrame(await clickAndDownload(page, frame), page, 96, 64, 2);
        await expect.poll(() => page.locator('#active').evaluate((element: HTMLVideoElement) => ({
            paused: element.paused, currentTime: element.currentTime, muted: element.muted, playbackRate: element.playbackRate,
        }))).toEqual({ paused: true, currentTime: 1.6, muted: true, playbackRate: 1 });

        await waitForClose();
        await selectSlide(page, 2);
        await expect(page.locator('.IG_SAVE_FRAME')).toHaveCount(0);
        await openMenu();
        await expect(page.locator('.IG_IMAGE_VIEWER')).toBeVisible();
    });

    test('Reel button captures its own video and reports missing or tainted frames without a file', async () => {
        const crossOrigin = 'https://example.test/red-blue.webm';
        await page.route(crossOrigin, route => route.fulfill({
            contentType: 'video/webm',
            path: 'tests/fixtures/frames/red-blue.webm',
        }));
        await fixture(page, '/reels/frame-fixture/', `<div class="reels">
            ${reel('first', firstClip)}
            ${reel('second', secondClip)}
            ${reel('protected-origin', crossOrigin)}
        </div>`, `import { refreshReelsControls } from '/src/features/reel.ts'; refreshReelsControls();`);

        const frame = (id: string) => page.locator(`#${id}-reel`).getByRole('button', { name: frameLabel });
        await goToFrame(page.locator('#first'), 0.2);
        await goToFrame(page.locator('#second'), 1.6);
        await expectFrame(await clickAndDownload(page, frame('second')), page, 96, 64, 2);
        await expectFrame(await clickAndDownload(page, frame('first')), page, 80, 56, 1);

        const downloads: Download[] = [];
        page.on('download', download => downloads.push(download));
        await page.locator('#second').evaluate((element: HTMLVideoElement) => {
            element.removeAttribute('src');
            element.load();
        });
        await frame('second').click();
        await expect(page.getByRole('status')).toHaveText(/No video frame is ready/);

        await goToFrame(page.locator('#protected-origin'), 0.2);
        await frame('protected-origin').click();
        await expect(page.getByRole('alert')).toHaveText(/Could not save this frame/);
        expect(downloads).toHaveLength(0);
    });

    test('An ambiguous Reel rail retains download controls and cannot save an unrelated frame', async () => {
        const primaryRail = (id: string) => `<div class="rail" id="${id}">
            <span><svg aria-label="Share"></svg></span><span><svg aria-label="Save"></svg></span>
        </div>`;
        const clip = (id: string, source: string) => `<div><div>${video(id, source)}</div></div>`;
        await fixture(page, '/reels/ambiguous-rail/', `
            <section>
                ${clip('primary', firstClip)}
                ${primaryRail('primary-rail')}
                <aside><svg aria-label="Save"></svg></aside>
            </section>
            <section style="display:flex">
                ${clip('single-rail-first', firstClip)}
                ${clip('single-rail-second', secondClip)}
                ${primaryRail('single-rail')}
            </section>`, `
                import { refreshReelsControls } from '/src/features/reel.ts';
                import { USER_SETTING } from '/src/settings/state.ts';
                USER_SETTING.SHOW_OPEN_IN_NEW_TAB_BUTTON = true;
                refreshReelsControls();
            `);

        const primary = page.locator('#primary-rail');
        await expect(primary.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
        await expect(primary.getByRole('button', { name: 'Open in New Tab', exact: true })).toBeVisible();
        await expect(primary.getByRole('button', { name: frameLabel })).toHaveCount(0);

        const shared = page.locator('#single-rail');
        await expect(shared.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
        await expect(shared.getByRole('button', { name: 'Open in New Tab', exact: true })).toBeVisible();
        const frame = shared.getByRole('button', { name: frameLabel });
        if (await frame.count()) {
            await goToFrame(page.locator('#single-rail-first'), 0.2);
            await goToFrame(page.locator('#single-rail-second'), 0.2);
            const downloads: Download[] = [];
            page.on('download', download => downloads.push(download));
            await frame.click();
            await expect(page.getByRole('status')).toHaveText(/No video frame is ready/);
            expect(downloads).toHaveLength(0);
        }
    });
});

async function fixture(page: Page, path: string, body: string, script: string) {
    const url = VITE_URL + path;
    await page.route(url, route => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><meta charset="utf-8">${fixtureStyle}<body>${body}
            <script type="module">${script}</script></body>`,
    }));
    await page.goto(url);
}

function video(id: string, source: string, attributes = '') {
    return `<video id="${id}" muted playsinline preload="auto" src="${source}"${attributes}></video>`;
}

function reel(id: string, source: string) {
    return `<div id="${id}-reel"><div>
        <div>${video(id, source)}</div>
        <div class="rail"><span><svg aria-label="Share"></svg></span><span><svg aria-label="Save"></svg></span></div>
    </div></div>`;
}

async function selectSlide(page: Page, index: number) {
    await page.locator('#slides').evaluate((element: HTMLElement, index) => {
        element.style.transform = `translateX(-${index * 320}px)`;
    }, index);
}

async function goToFrame(video: Locator, time: number) {
    await video.evaluate(async (element: HTMLVideoElement, time) => {
        await element.play();
        element.pause();
        const settled = new Promise<void>(resolve => element.addEventListener('seeked', () => resolve(), { once: true }));
        element.currentTime = time;
        await settled;
    }, time);
}

async function clickAndDownload(page: Page, button: Locator) {
    await expect(button).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 6000 }), button.click()]);
    return download;
}

async function expectFrame(download: Download, page: Page, width: number, height: number, channel: number) {
    expect(download.suggestedFilename()).toMatch(/^instagram-frame-\d+\.png$/);
    const path = await download.path();
    if (!path) throw new Error('Browser did not save the frame');
    const bytes = await readFile(path);
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    const result = await page.evaluate(async data => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas 2D context unavailable');
        context.drawImage(bitmap, 0, 0);
        return { width: bitmap.width, height: bitmap.height, pixel: Array.from(context.getImageData(16, 16, 1, 1).data) };
    }, Array.from(bytes));
    expect([result.width, result.height]).toEqual([width, height]);
    expect(result.pixel[channel]).toBeGreaterThan(220);
    expect(result.pixel.filter((_, index) => index !== channel && index < 3).every(value => value < 30)).toBe(true);
    expect(result.pixel[3]).toBe(255);
}
