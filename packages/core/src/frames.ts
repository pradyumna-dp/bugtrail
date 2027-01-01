/** Code that comes with a platform or a dependency, going by its file or its Java package. */
const LIBRARY_FILE =
  /(?:^|\/)node_modules\/|^node:|^<anonymous>$|-extension:|(?:^|[/_.-])vendor[/_.-]|\/@(?:vite|react-refresh|id)\/|\/(?:go|golang)(?:[\d.]+(?:\.[\w-]+)?)?\/src\/(?!github\.com\/)|\/pkg\/mod\/|\/(?:site|dist)-packages\/|\/lib\/python\d|^<frozen |\/rustc\/|\/\.cargo\/registry\/|\/gems\/|\/lib\/ruby\/|^<internal:/;
const LIBRARY_FUNCTION =
  /^(?:android|androidx|java|javax|jdk|sun|kotlin|kotlinx|dalvik|org\.springframework|com\.android)\.|\$\$ExternalSynthetic|\$r8\$|^(?:System|Microsoft)\.|^(?:std|core|alloc)::/;

export function isOwnFrame(frame: { file?: string; function?: string }): boolean {
  if (!frame.file && !frame.function) return false;
  const file = (frame.file ?? '').replaceAll('\\', '/');
  return !LIBRARY_FILE.test(file) && !LIBRARY_FUNCTION.test(frame.function ?? '');
}
