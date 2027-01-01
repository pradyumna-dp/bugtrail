import { describe, expect, it } from 'vitest';
import type { BugtrailEvent, StorageAdapter } from '../src/index.js';
import { encodeR8Mapping, translateEvent } from '../src/source-maps.js';

// Lines as R8 8.13 wrote them for examples/android, and a renamed exception.
const MAPPING = `# compiler: R8
com.example.shop.Cart -> R8$$REMOVED$$CLASS$$0:
# {"id":"sourceFile","fileName":"MainActivity.kt"}
com.example.shop.MainActivity -> com.example.shop.MainActivity:
# {"id":"sourceFile","fileName":"MainActivity.kt"}
com.example.shop.CartException -> a.c:
# {"id":"sourceFile","fileName":"MainActivity.kt"}
com.example.shop.MainActivity$$ExternalSyntheticLambda2 -> a.b:
# {"id":"sourceFile","fileName":"R8$$SyntheticClass"}
# {"id":"com.android.tools.r8.synthesized"}
    1:6:void a.MainActivity$$ExternalSyntheticLambda2.<init>(int):0:0 -> <init>
      # {"id":"com.android.tools.r8.synthesized"}
    12:19:void com.example.shop.Cart.pay():38:38 -> onClick
    12:19:kotlin.Unit com.example.shop.MainActivity.onCreate$lambda$2():23 -> onClick
    12:19:void com.example.shop.MainActivity.button$lambda$0$0(kotlin.jvm.functions.Function0,android.view.View):29 -> onClick
    40:44:void com.example.shop.Screen.open():10:14 -> b
    int total -> a
    void com.example.shop.Screen.close() -> c
    void com.example.shop.Screen.hide() -> d
    void com.example.shop.Screen.show() -> d
`;

async function translate(
  error: BugtrailEvent['error'],
  {
    platform = 'android',
    release = '1.0.0',
    maxStackFrames = undefined as number | undefined,
  } = {},
) {
  const parts = await encodeR8Mapping(MAPPING);
  const storage = {
    findSourceMapParts: async ({ positions }: { positions: { files: string[]; line: number }[] }) =>
      positions.map(({ files, line }) => {
        expect(files).toEqual(['mapping.txt']);
        return parts.filter((part) => part.line <= line).at(-1)?.data ?? null;
      }),
  } as unknown as StorageAdapter;
  const event = { platform, release, error } as BugtrailEvent;
  return (await translateEvent(event, 'p', storage, maxStackFrames)).error;
}

const frame = (fn: string, line?: number) => ({
  function: fn,
  file: 'r8-map-id-1b4f',
  ...(line !== undefined && { line }),
});

describe('R8 mappings', () => {
  it('unfolds inlined methods into their own classes, files and lines', async () => {
    const error = await translate({
      type: 'a.c',
      message: 'The cart is empty',
      frames: [frame('a.b.onClick', 16), frame('android.view.View.performClick', 7659)],
    });
    expect(error.type).toBe('com.example.shop.CartException');
    expect(error.frames).toEqual([
      { function: 'com.example.shop.Cart.pay', file: 'MainActivity.kt', line: 38 },
      {
        function: 'com.example.shop.MainActivity.onCreate$lambda$2',
        file: 'MainActivity.kt',
        line: 23,
      },
      {
        function: 'com.example.shop.MainActivity.button$lambda$0$0',
        file: 'MainActivity.kt',
        line: 29,
      },
      frame('android.view.View.performClick', 7659),
    ]);
  });

  it('moves along a range of lines', async () => {
    const { frames } = await translate({ type: 'E', message: '', frames: [frame('a.b.b', 42)] });
    expect(frames).toEqual([
      { function: 'com.example.shop.Screen.open', file: 'Screen.java', line: 12 },
    ]);
  });

  it('names a method without a line only when there is one candidate', async () => {
    const { frames } = await translate({
      type: 'E',
      message: '',
      frames: [frame('a.b.c'), frame('a.b.d')],
    });
    expect(frames?.map((f) => f.function)).toEqual([
      'com.example.shop.Screen.close',
      'com.example.shop.MainActivity$$ExternalSyntheticLambda2.d',
    ]);
  });

  it('keeps the frames after those it translates, up to the limit', async () => {
    const frames = [
      frame('a.b.onClick', 16),
      ...Array.from({ length: 79 }, (_, i) => frame(`x.y.z${i}`)),
    ];
    const error = { type: 'E', message: '', frames };
    const all = (await translate(error, { maxStackFrames: 100 })).frames;
    // The first one stands for three.
    expect(all).toHaveLength(82);
    expect(all?.at(-1)).toEqual(frames.at(-1));
    expect((await translate(error, { maxStackFrames: 81 })).frames).toHaveLength(81);
  });

  it('leaves what it does not know', async () => {
    const error = { type: 'a.zz', message: '', frames: [frame('x.y.z', 3)] };
    expect(await translate(error)).toEqual(error);
    expect(await translate(error, { platform: 'web' })).toEqual(error);
    expect(await translate({ ...error, type: 'a.c' }, { release: '' })).toMatchObject({
      type: 'a.c',
    });
  });

  it('splits a large mapping into small parts that each hold whole classes', async () => {
    const classes = Array.from(
      { length: 500 },
      (_, i) => `com.example.Class${i} -> a.c${i}:\n    1:2:void run():8:9 -> a\n`,
    );
    const parts = await encodeR8Mapping(classes.join(''));
    expect(parts.length).toBeGreaterThan(3);
    // Sorted by hash, which is how storage finds the part of a class.
    const lines = parts.map((part) => part.line);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
    const storage = {
      findSourceMapParts: async ({ positions }: { positions: { line: number }[] }) =>
        positions.map(({ line }) => parts.filter((part) => part.line <= line).at(-1)?.data ?? null),
    } as unknown as StorageAdapter;
    const error = {
      type: 'E',
      message: '',
      frames: Array.from({ length: 50 }, (_, i) => frame(`a.c${i * 9}.a`, 2)),
    };
    const event = { platform: 'android', release: '1', error } as BugtrailEvent;
    for (let time = 0; time < 2; time++) {
      const translated = await translateEvent(event, 'p', storage);
      expect(translated.error.frames?.map((f) => f.function)).toEqual(
        Array.from({ length: 50 }, (_, i) => `com.example.Class${i * 9}.run`),
      );
    }
  });

  it('refuses a file that is no mapping', async () => {
    await expect(encodeR8Mapping('hello')).rejects.toThrow('not an R8 mapping');
  });
});
