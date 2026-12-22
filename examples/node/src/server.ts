import { createServer } from 'node:http';
import { init } from 'bugtrail-sdk-node';

const { BUGTRAIL_URL: url, BUGTRAIL_KEY: key, PORT = '3000' } = process.env;
if (!url || !key) throw new Error('Run "pnpm seed" in examples/workers first');

const bugtrail = init({ url, key, release: '1.0.0', environment: 'development' });

function findOrder(id: string): never {
  throw new RangeError(`Order ${id} does not exist`);
}

const server = createServer((request, response) => {
  try {
    const [, page, id = ''] = (request.url ?? '').split(/[/?]/);
    if (page === 'orders') findOrder(id);
    if (page === 'crash') {
      // Nothing catches this one, so it is reported and then ends the process.
      setTimeout(() => {
        throw new Error('The queue lost its connection');
      });
    }
    response.end('Open /orders/7 for a caught error, or /crash for one that ends the server.\n');
  } catch (error) {
    bugtrail.captureException(error, { request });
    response.writeHead(500).end('Something went wrong\n');
  }
});
server.listen(Number(PORT), () => console.log(`http://localhost:${PORT}`));
