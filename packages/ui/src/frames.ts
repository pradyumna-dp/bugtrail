import type { Frame } from './api';

export { isOwnFrame } from 'bugtrail-core/frames';

/** Leaves out the host and query, which are the same for every frame. */
export const shortFile = (file: string) =>
  file.replace(/^[a-z][\w+.-]*:\/\/[^/]*\//i, '').replace(/[?#].*$/, '');

export const frameName = (frame: Frame) => frame.function ?? '(anonymous)';
