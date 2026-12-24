import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const SRC = path.join(__dirname, '..', '..', 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith('.ts')) out.push(full);
  }
  return out;
}

const FORBIDDEN: Array<{ pattern: RegExp; why: string }> = [
  { pattern: /from\s+['"]electron['"]/, why: "import from 'electron'" },
  { pattern: /require\(\s*['"]electron['"]\s*\)/, why: "require('electron')" },
  { pattern: /\bBrowserWindow\b/, why: 'BrowserWindow usage' },
  { pattern: /\bcontextBridge\b/, why: 'contextBridge usage' },
  { pattern: /\bipcRenderer\b/, why: 'ipcRenderer usage' },
  { pattern: /\belectronAPI\b/, why: 'electronAPI usage' },
  { pattern: /\bprocess\.versions\.chrome\b/, why: 'Chromium version read from Electron' },
];

test('core sources contain no Electron/Chromium engine coupling', () => {
  const files = walk(SRC);
  assert.ok(files.length >= 8, `expected the core sources to exist, found ${files.length}`);
  const violations: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const rule of FORBIDDEN) {
      if (rule.pattern.test(text)) {
        violations.push(`${path.relative(SRC, file)}: ${rule.why}`);
      }
    }
  }
  assert.deepEqual(violations, [], `engine coupling found:\n${violations.join('\n')}`);
});
