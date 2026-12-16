import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { probes, specs, trial } from './scripts/patches.mjs';

const originals = process.env.PIUP_ORIGINALS;
const file = 'todo-overlay.ts';

test('todo scroll-hide through the registered widget', {skip: !originals}, async t => {
  const original = readFileSync(join(originals, specs.todo.package, file), 'utf8');
  const applied = trial('todo', {[file]: original});
  assert.equal(applied.conflict, undefined);
  const patched = applied.files[file];

  function check(source, ok) {
    const label = ['scroll-hide'];
    assert.deepEqual(probes('todo', {[file]: source}), {
      ok, passed: ok ? label : [], failed: ok ? [] : label,
    });
  }
  await t.test('upstream original fails', () => check(original, false));
  await t.test('current patch passes', () => check(patched, true));
  await t.test('equivalent upstream implementation with renamed internals passes', () => {
    const renamed = patched.replaceAll('attachScrollObserver', 'watchViewport')
      .replaceAll('clearScrollObserver', 'stopWatching')
      .replaceAll('hiddenByScroll', 'offscreen');
    assert.notEqual(renamed, patched);
    check(renamed, true);
  });

  for (const [name, from, to] of [
    ['widget never registered', 'if (!this.widgetRegistered)', 'if (false)'],
    ['factory omits listener', 'this.attachScrollObserver(tui as unknown as ScrollAwareTui);', ''],
    ['scroll does not request a full render', 'scrollTui.requestRender();', ''],
    ['widget ignores hidden state', 'if (this.hiddenByScroll) return [];', ''],
    ['widget stays hidden at the bottom', 'if (scroll.isFollowing) {', 'if (scroll.isFollowing) { return false;'],
    ['dispose leaks listener', /dispose\(\): void \{\s*this\.clearScrollObserver\(\);/, 'dispose(): void {'],
    ['listener installed outside fullscreen', 'scrollTui.mode !== "fullscreen" || ', ''],
    ['render hides outside fullscreen', 'if (tui.mode !== "fullscreen") return undefined;', ''],
    ['zero line limit ignored', 'if (maxWidgetLines === 0)', 'if (false)'],
  ]) await t.test(name, () => {
    const broken = patched.replace(from, to);
    assert.notEqual(broken, patched, 'fixture mutation did not match');
    check(broken, false);
  });
});
