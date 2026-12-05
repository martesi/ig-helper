import { mock } from 'bun:test';
import { fileURLToPath } from 'node:url';

const testMediaState = {
    userIdCache: new Map(),
    state: { GL_logger: [], fileRenameFormat: '%SHORTCODE%' },
    USER_SETTING: { AUTO_RENAME: true, USE_EXTERNAL_DOWNLOAD_MODE: true },
};

export function mockMediaState() {
    mock.module(fileURLToPath(new URL('../../../src/settings/state.ts', import.meta.url)), () => testMediaState);
}
