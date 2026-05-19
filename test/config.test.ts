import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, test } from 'vitest';

import { loadTallyhoConfig } from '../src/config';

describe('tallyho config loading', () => {
  test('uses default port when no server.port is configured', () => {
    usingFixture(root => {
      const config = loadTallyhoConfig(root);
      expect(config.server.port).toBe(3478);
    });
  });

  test('uses explicit server.port from config', () => {
    usingFixture(root => {
      writeFileSync(join(root, 'tallyho.json'), JSON.stringify({
        server: { port: 3490 },
      }));
      const config = loadTallyhoConfig(root);
      expect(config.server.port).toBe(3490);
    });
  });

  test('falls back to default when server.port is out of range', () => {
    usingFixture(root => {
      writeFileSync(join(root, 'tallyho.json'), JSON.stringify({
        server: { port: -1 },
      }));
      const config = loadTallyhoConfig(root);
      expect(config.server.port).toBe(3478);
    });
  });
});

function usingFixture(callback: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), 'tallyho-config-test-'));
  try {
    callback(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
