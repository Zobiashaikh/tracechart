import assert from 'node:assert/strict';
import { test } from 'node:test';
import { palette } from '../core/render/palette';

test('palettes: dark keeps the pink-violet accent; light has a blue accent and no purple', () => {
  assert.equal(palette('dark').accent, '#d7a6e8');
  const light = palette('light');
  assert.equal(light.accent, '#2563eb');
  assert.deepEqual([light.up, light.down, light.bright], ['#0f9d7a', '#d6403c', '#1b2230']);
  assert.ok(!JSON.stringify(light).match(/215, 166, 232|d7a6e8|b78bd0|28, 20, 32/), 'no purple in light');
  assert.equal(palette('nonsense' as never), palette('dark'), 'unknown names fall back to dark');
});
