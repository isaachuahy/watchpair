import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = file => readFileSync(new URL('../extension/' + file, import.meta.url), 'utf8');
const context = vm.createContext({ URL });
for (const file of ['invite.js', 'links.js', 'names.js']) {
  vm.runInContext(read(file), context, { filename: file });
}

test('invite fragments stay separate from playable links', () => {
  const code = 'ABCD'.repeat(5);
  const link = context.inviteLink(code, 1900000000000);
  assert.equal(context.parseInvite(link).code, code);
  assert.equal(context.titleLink(link), '');
  assert.equal(new URL(link).search, '');
  for (const invalid of [link + 'x', link.replace('#', '?'), link.replace('.invalid', '.invalid.test')]) {
    assert.equal(context.parseInvite(invalid), null);
  }
});

test('following tracks the approved series on one origin', () => {
  const first = 'https://video.test/course/lesson-1';
  const next = 'https://video.test/course/lesson-2';
  const route = context.episodeRoute(first);
  assert.ok(context.canFollow(first, next, route));
  assert.ok(!context.canFollow(first, next));
  assert.ok(!context.canFollow(first, next.replace('course', 'other'), route));
  assert.ok(!context.canFollow(first, next.replace('video.test', 'other.test'), route));
});

test('private link components and local addresses are excluded', () => {
  const page = 'https://video.test/episode-1';
  assert.equal(context.titleLink(page + '?q=example#fragment'), page);
  for (const invalid of ['http://video.test/', 'https://localhost/', 'https://127.0.0.1/',
    'https://video.test:8080/', 'https://user@video.test/', 'https://video.test/%2F']) {
    assert.equal(context.titleLink(invalid), '');
  }
});

test('role labels stay distinct and duplicate display names include roles', () => {
  assert.equal(context.cleanName(' Guest 1 '), '');
  assert.equal(context.cleanName('Host'), '');
  const viewers = [{ id: 'a', name: 'Sky', label: 'Host' }, { id: 'b', name: 'sky', label: 'Guest 1' }];
  assert.equal(context.memberName(viewers[1], viewers), 'sky (Guest 1)');
});

test('only the invite origin has required host access', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.deepEqual(manifest.host_permissions, ['https://watchpair.invalid/*']);
  assert.deepEqual(manifest.permissions.sort(), ['activeTab', 'offscreen', 'scripting']);
});
