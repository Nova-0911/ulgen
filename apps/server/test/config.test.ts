// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/ulgen' };

describe('server config', () => {
  it('fills defaults for development', () => {
    const c = loadConfig(base);
    expect(c).toMatchObject({ NODE_ENV: 'development', PORT: 8080, DEV_LOGIN: false });
  });

  it('refuses the development login in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://ulgen.example', DEV_LOGIN: '1' })).toThrow(/DEV_LOGIN/);
  });

  it('needs an https origin in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/PUBLIC_ORIGIN/);
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', PUBLIC_ORIGIN: 'http://ulgen.example' })).toThrow(/https/);
    expect(loadConfig({ ...base, NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://ulgen.example' }).NODE_ENV).toBe('production');
  });

  it('rejects a malformed token without echoing it', () => {
    let msg = '';
    try {
      loadConfig({ ...base, TELEGRAM_BOT_TOKEN: 'secret-but-wrong' });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toMatch(/TELEGRAM_BOT_TOKEN/);
    expect(msg).not.toContain('secret-but-wrong');
  });

  it('treats empty values as unset', () => {
    expect(loadConfig({ ...base, PUBLIC_ORIGIN: '', TELEGRAM_BOT_TOKEN: '', TELEGRAM_BOT_NAME: '' }).TELEGRAM_BOT_TOKEN).toBeUndefined();
  });

  it('needs a postgres URL', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
  });
});
