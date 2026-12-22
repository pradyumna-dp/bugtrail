import { createInterface } from 'node:readline/promises';

export interface Terminal {
  print(text: string): void;
  /** Null when nobody is there to answer, such as in a script. */
  confirm(question: string): Promise<boolean | null>;
}

export const terminal: Terminal = {
  print: (text) => console.log(text),
  async confirm(question) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return /^y(es)?$/i.test((await prompt.question(`${question} (y/N) `)).trim());
    } finally {
      prompt.close();
    }
  },
};

/**
 * Makes text from an event safe to print. Anyone can send events, and control characters could
 * rewrite what the terminal shows.
 */
export function printable(text: string, maxLength = 100): string {
  const clean = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return clean.length > maxLength ? `${clean.slice(0, maxLength - 1)}…` : clean;
}
