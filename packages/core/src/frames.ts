/** Code that comes with a platform or a dependency, going by its file or its Java package. */
const LIBRARY_FILE =
  /(?:^|\/)node_modules\/|^node:|^<anonymous>$|-extension:|(?:^|[/_.-])vendor[/_.-]|\/@(?:vite|react-refresh|id)\//;
const LIBRARY_FUNCTION =
  /^(?:android|androidx|java|javax|jdk|sun|kotlin|kotlinx|dalvik|org\.springframework|com\.android)\.|\$\$ExternalSynthetic|\$r8\$/;

export function isOwnFrame(frame: { file?: string; function?: string }): boolean {
  if (!frame.file && !frame.function) return false;
  const file = (frame.file ?? '').replaceAll('\\', '/');
  return !LIBRARY_FILE.test(file) && !LIBRARY_FUNCTION.test(frame.function ?? '');
}
