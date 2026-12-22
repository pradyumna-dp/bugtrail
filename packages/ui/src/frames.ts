import type { Frame } from './api';

/** Code that comes with a platform or a dependency, going by its file or its Java package. */
const LIBRARY_FILE =
  /(?:^|\/)node_modules\/|^node:|^<anonymous>$|-extension:|(?:^|[/_.-])vendor[/_.-]|\/@(?:vite|react-refresh|id)\//;
const LIBRARY_FUNCTION =
  /^(?:android|androidx|java|javax|jdk|sun|kotlin|kotlinx|dalvik|org\.springframework|com\.android)\.|\$\$ExternalSynthetic|\$r8\$/;

export function isOwnFrame(frame: Frame): boolean {
  if (!frame.file && !frame.function) return false;
  return !LIBRARY_FILE.test(frame.file ?? '') && !LIBRARY_FUNCTION.test(frame.function ?? '');
}

/** Leaves out the host and query, which are the same for every frame. */
export const shortFile = (file: string) =>
  file.replace(/^[a-z][\w+.-]*:\/\/[^/]*\//i, '').replace(/[?#].*$/, '');

export const frameName = (frame: Frame) => frame.function ?? '(anonymous)';
