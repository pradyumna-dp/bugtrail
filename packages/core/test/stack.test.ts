import { expect, it } from 'vitest';
import { isOwnFrame } from '../src/frames.js';
import { parseStack } from '../src/stack.js';

const own = (text: string, language?: string) =>
  parseStack(text, language)
    .frames.filter(isOwnFrame)
    .map(({ function: name, file, line }) => `${name} ${file}:${line}`);

const GO = `goroutine 1 [running]:
runtime/debug.Stack()
	/usr/local/go/src/runtime/debug/stack.go:26 +0x5e
go.opentelemetry.io/otel/sdk/trace.recordStackTrace()
	/go/pkg/mod/go.opentelemetry.io/otel/sdk@v1.38.0/trace/span.go:553 +0x1f
go.opentelemetry.io/otel/sdk/trace.(*recordingSpan).RecordError(0xc000146000, {0x8a1c40, 0xc000012345})
	/go/pkg/mod/go.opentelemetry.io/otel/sdk@v1.38.0/trace/span.go:516 +0x2b0
main.(*Shop).Checkout(0xc00001c0a8, {0x7f, 0x3})
	/app/shop/checkout.go:42 +0x1d5
net/http.HandlerFunc.ServeHTTP(0x0?, {0x9b5f20?, 0xc0001})
	/usr/local/go/src/net/http/server.go:2294 +0x29
created by main.main in goroutine 1
	/app/main.go:12 +0x85
`;
const GO_PANIC = `goroutine 7 [running]:
runtime/debug.Stack()
	/usr/local/go/src/runtime/debug/stack.go:26 +0x5e
go.opentelemetry.io/otel/sdk/trace.(*recordingSpan).End.func1()
	/go/pkg/mod/go.opentelemetry.io/otel/sdk@v1.38.0/trace/span.go:467 +0x25
panic({0x8a1c40?, 0xb07c10?})
	/usr/local/go/src/runtime/panic.go:792 +0x132
main.load(...)
	C:/work/shop/load.go:9
main.main()
	C:/work/shop/main.go:20 +0x1b
`;
const JAVA = `java.lang.IllegalStateException: Request failed
	at com.shop.web.Handler.handle(Handler.java:20)
	at org.springframework.web.Servlet.service(Servlet.java:897)
Caused by: com.shop.OutOfStock: nothing left of 7
	at com.shop.Stock.take(Stock.java:33)
	at com.shop.Cart$Companion.access$add(Cart.kt)
	at java.base/java.lang.reflect.Method.invoke(Method.java:580)
	at java.base/jdk.internal.Native.call(Native Method)
	... 12 more
`;
const PYTHON = `Traceback (most recent call last):
  File "/app/first.py", line 1, in first
    raise ValueError("x")
ValueError: x

During handling of the above exception, another exception occurred:

Traceback (most recent call last):
  File "/app/shop/main.py", line 10, in <module>
    run()
  File "/usr/lib/python3.13/asyncio/base.py", line 200, in run
  File "/app/.venv/lib/python3.13/site-packages/flask/app.py", line 880, in dispatch
  File "/app/shop/cart.py", line 7, in add
    return items[3]
IndexError: list index out of range
`;
const NODE = `TypeError: Cannot read properties of undefined
    at async Cart.add (/app/src/cart.js:10:15)
    at /app/src/index.js:3:1
    at new Shop (file:///app/src/shop.mjs:5:9)
    at node:internal/process/task_queues:95:5
    at C:\\work\\a.js:1:2`;
const DOTNET = `System.InvalidOperationException: Nothing left
   at Shop.Stock.Take(Int32 id) in /src/Shop/Stock.cs:line 33
   at Shop.Web.<>c__DisplayClass0_0.<<Main>b__0>d.MoveNext() in /src/Shop/Program.cs:line 12
--- End of stack trace from previous location ---
   at Microsoft.AspNetCore.Http.RequestDelegate.Invoke(HttpContext context)`;
const RUBY = `/app/cart.rb:12:in 'Cart#add': nothing left (RuntimeError)
	from /usr/lib/ruby/gems/3.4.0/gems/rack-3.1/lib/rack.rb:5:in 'call'
	from /app/main.rb:3:in \`<main>'`;
const PHP = `Exception: Nothing left in /app/cart.php:3
Stack trace:
#0 /app/shop.php(12): Cart->add(7, 'x')
#1 /app/vendor/laravel/framework/src/Route.php(260): Illuminate\\Routing\\Route->run()
#2 {main}`;
const RUST = `   0: std::backtrace::Backtrace::create
             at /rustc/abc/library/std/src/backtrace.rs:331:13
   1: shop::cart::add::h0123456789abcdef
             at ./src/cart.rs:42:9
   2: tokio::runtime::park
             at /home/me/.cargo/registry/src/index.crates.io-6f17d22/tokio-1.40.0/src/park.rs:281:5
   3: shop::main
             at ./src/main.rs:7:5`;

it.each([
  ['go', GO, ['main.(*Shop).Checkout /app/shop/checkout.go:42', 'main.main /app/main.go:12']],
  ['go', GO_PANIC, ['main.load C:/work/shop/load.go:9', 'main.main C:/work/shop/main.go:20']],
  [
    'java',
    JAVA,
    ['com.shop.Stock.take Stock.java:33', 'com.shop.Cart$Companion.access$add Cart.kt:undefined'],
  ],
  ['python', PYTHON, ['add /app/shop/cart.py:7', '<module> /app/shop/main.py:10']],
  [
    'nodejs',
    NODE,
    [
      'Cart.add /app/src/cart.js:10',
      'undefined /app/src/index.js:3',
      'new Shop file:///app/src/shop.mjs:5',
      'undefined C:\\work\\a.js:1',
    ],
  ],
  [
    'dotnet',
    DOTNET,
    [
      'Shop.Stock.Take /src/Shop/Stock.cs:33',
      'Shop.Web.<>c__DisplayClass0_0.<<Main>b__0>d.MoveNext /src/Shop/Program.cs:12',
    ],
  ],
  ['ruby', RUBY, ['Cart#add /app/cart.rb:12', '<main> /app/main.rb:3']],
  ['php', PHP, ['Cart->add /app/shop.php:12']],
  ['rust', RUST, ['shop::cart::add ./src/cart.rs:42', 'shop::main ./src/main.rs:7']],
])('reads a stack of %s, also without knowing the language', (language, text, expected) => {
  expect(own(text, language)).toEqual(expected);
  expect(own(text)).toEqual(expected);
  expect(own(text.replaceAll('\n', '\r\n'))).toEqual(expected);
});

it('takes the first cause in Java', () => {
  expect(parseStack(JAVA, 'java')).toMatchObject({
    type: 'com.shop.OutOfStock',
    message: 'nothing left of 7',
  });
});

it('gives up quickly on text that was made to take long', () => {
  const started = performance.now();
  for (const part of [
    ' (',
    '(1): ',
    'a:1:',
    '@',
    '\tat ',
    ':in `',
    '/',
    'File "',
    ' in ',
    ' 1: ',
  ]) {
    parseStack(`${part.repeat(3000)}\n`.repeat(300));
    parseStack(`at ${part.repeat(3000)}x\n`.repeat(300));
  }
  expect(performance.now() - started).toBeLessThan(5000);
  expect(parseStack('').frames).toEqual([]);
});
