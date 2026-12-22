import { expect, it } from 'vitest';
import { derivePasswordProof } from '../src/index.js';

it('stretches a password with PBKDF2-SHA-256', async () => {
  // A published test vector: password "password", salt "salt".
  expect(await derivePasswordProof('password', 'salt', 2)).toBe(
    'ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43',
  );
  // The same letters typed on different keyboards give the same password.
  expect(await derivePasswordProof('caf\u00e9', 's', 1)).toBe(
    await derivePasswordProof('cafe\u0301', 's', 1),
  );
});
