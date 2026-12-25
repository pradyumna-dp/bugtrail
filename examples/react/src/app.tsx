import { ErrorBoundary, useBugtrail } from 'bugtrail-sdk-react';
import { useState } from 'react';

export function App() {
  return (
    <main>
      <h1>Example shop</h1>
      <ErrorBoundary
        fallback={({ reset }) => (
          <p>
            The cart could not be shown.{' '}
            <button type="button" onClick={reset}>
              Try again
            </button>
          </p>
        )}
      >
        <Cart />
      </ErrorBoundary>
      <Payment />
    </main>
  );
}

function Cart() {
  const [items, setItems] = useState<{ name: string }[] | undefined>([{ name: 'Tea' }]);
  return (
    <section>
      <ItemList items={items as { name: string }[]} />
      <button type="button" onClick={() => setItems(undefined)}>
        Break the cart
      </button>
    </section>
  );
}

function ItemList({ items }: { items: { name: string }[] }) {
  return <p>{items.map((item) => item.name).join(', ')}</p>;
}

function Payment() {
  const bugtrail = useBugtrail();
  const [message, setMessage] = useState('');
  function pay() {
    try {
      throw new Error('The card was declined');
    } catch (error) {
      bugtrail.captureException(error, { tags: { feature: 'payment' } });
      setMessage('Please try another card.');
    }
  }
  return (
    <section>
      <button type="button" onClick={pay}>
        Pay
      </button>
      <p>{message}</p>
    </section>
  );
}
