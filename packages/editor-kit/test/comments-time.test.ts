import assert from 'node:assert/strict';
import { it } from 'node:test';
import { commentAgo, commentTime } from '../src/collab/time.ts';

it('formats comment times by local calendar day and ages by elapsed time', () => {
  const clock = new Date(2026, 0, 1, 0, 15);
  const earlier = (minutes: number) => new Date(clock.valueOf() - minutes * 60000).toISOString();
  assert.equal(commentTime('invalid', clock), '');
  assert.equal(commentAgo(earlier(-1), clock), 'now');
  assert.equal(commentTime(earlier(0), clock), 'now');
  assert.doesNotMatch(commentTime(earlier(10), clock), /Yesterday/);
  assert.match(commentTime(earlier(20), clock), /^Yesterday, /);
  assert.equal(commentAgo(earlier(20), clock), '20m');
  assert.equal(commentAgo(earlier(60), clock), '1h');
  assert.equal(commentAgo(earlier(1440), clock), '1d');
  assert.match(commentAgo(earlier(1440 * 8), clock), /2025/);
  const fr = new Intl.RelativeTimeFormat('fr-FR', { style: 'short', numeric: 'auto' });
  assert.equal(commentAgo(earlier(20), clock, 'fr-FR'), fr.format(-20, 'minute'));
  assert.ok(commentTime(earlier(20), clock, 'fr-FR').startsWith(fr.format(-1, 'day')));
  assert.equal(clock.getDate(), 1);
});
