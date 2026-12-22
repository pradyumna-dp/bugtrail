import { describe, expect, it } from 'vitest';
import { compareVersions, type IssueState, isRegression } from '../src/status.js';

describe('compareVersions', () => {
  it.each([
    ['2.10.0', '2.9.9', 1],
    ['v1.2', '1.2.0', 0],
    ['1.2.3-beta', '1.2.4', -1],
    ['4f2a91bc', '1.0.0', null],
    ['12', '13', null],
  ])('%s and %s', (a, b, expected) => {
    const result = compareVersions(a, b);
    expect(result === null ? null : Math.sign(result)).toBe(expected);
  });
});

describe('isRegression', () => {
  const resolved: IssueState = {
    status: 'resolved',
    resolvedAt: 100,
    resolvedRelease: '2.0.0',
    releaseFirstSeen: 150,
  };
  const event = { occurredAt: 150, release: '2.1.0' };

  it.each<[string, Partial<IssueState>, Partial<typeof event> | { release: null }, boolean]>([
    ['a newer release', {}, {}, true],
    ['the release it was resolved in', { releaseFirstSeen: 50 }, { release: '2.0.0' }, false],
    ['an older release, seen for the first time', {}, { release: '1.9.0' }, false],
    [
      'an older commit that was known to have it',
      { releaseFirstSeen: 50 },
      { release: 'abc' },
      false,
    ],
    ['a new commit', {}, { release: 'def' }, true],
    ['no release names', { resolvedRelease: null }, { release: null }, true],
    ['an error from before the fix, sent late', {}, { occurredAt: 90 }, false],
    ['an issue that is not resolved', { status: 'ignored' }, {}, false],
  ])('%s', (_, issue, change, expected) => {
    expect(isRegression({ ...resolved, ...issue }, { ...event, ...change })).toBe(expected);
  });
});
