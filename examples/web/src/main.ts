import { init } from 'bugtrail-sdk-web';

const { VITE_BUGTRAIL_URL: url, VITE_BUGTRAIL_KEY: key } = import.meta.env;
if (!url || !key) throw new Error('Run "pnpm seed" in examples/workers first');

const bugtrail = init({ url, key, release: '1.0.0', environment: 'development' });

let order = 1000;

function applyCoupon(): never {
  order += 1;
  throw new TypeError(`Order ${order} has no coupon`);
}

async function loadCart(): Promise<never> {
  throw new RangeError('Cart is full');
}

function saveAddress() {
  try {
    JSON.parse('{ not json');
  } catch (error) {
    bugtrail.captureException(error, { tags: { feature: 'address' } });
  }
}

const onClick = (id: string, action: () => unknown) =>
  document.getElementById(id)?.addEventListener('click', () => void action());

onClick('throw', applyCoupon);
onClick('reject', loadCart);
onClick('capture', saveAddress);
