export interface Frame {
  function?: string;
  file?: string;
  line?: number;
  column?: number;
}

const MAX_FRAMES = 50;
const MAX_LINE = 1000;

// Chrome, Edge: "    at applyCoupon (https://a.co/x.js:42:17)" or "    at https://a.co/x.js:42:17"
const chrome = /^\s*at (?:async )?(?:(.*?) \()?((?:[a-z][\w+.-]*:|\/|<).*?):(\d+):(\d+)\)?$/i;
// Cloudflare Workers: "    at applyCoupon (index.js:42:17)"
const bundled = /^\s*at (?:(.*?) \()?([\w./-]+\.[cm]?[jt]sx?):(\d+):(\d+)\)?$/;
// Firefox, Safari: "applyCoupon@https://a.co/x.js:42:17"
const gecko = /^([^@]*)@(.*?):(\d+):(\d+)$/;

/** Reads the frames of an Error's stack, with the frame that threw first. */
export function parseStack(stack: string | undefined): Frame[] {
  const frames: Frame[] = [];
  for (const line of (stack ?? '').split('\n')) {
    if (frames.length === MAX_FRAMES) break;
    if (line.length > MAX_LINE) continue;
    const match = chrome.exec(line) ?? bundled.exec(line) ?? gecko.exec(line);
    if (!match) continue;
    const name = match[1]?.replace(/^(?:async|new) /, '');
    frames.push({
      ...(name && name !== '<anonymous>' && { function: name }),
      file: match[2] as string,
      line: Number(match[3]),
      column: Number(match[4]),
    });
  }
  return frames;
}
