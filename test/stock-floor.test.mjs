// A stock change cannot make the stock negative: PATCH /api/products/:id refuses a stock below 0,
// and a delta that would bring the stock below 0, with a 400 naming stock; the product keeps its stock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { appFor } from '../src/app.mjs';

async function serve(t) {
  const server = createServer(appFor({ sha: 'abc', env: 'test' }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { call };
}

// Seeded: 1 Coffee beans x40, 2 Tea leaves x25, 3 Mug x3.
const patch = (s, id, body) => s.call('PATCH', `/api/products/${id}`, body);
const one = async (s, id) => {
  const res = await s.call('GET', `/api/products/${id}`);
  assert.equal(res.status, 200);
  return res.body;
};

// A refused change answers 400 naming stock, and leaves the product exactly as it was.
async function refused(s, id, body) {
  const before = await one(s, id);
  const res = await patch(s, id, body);
  assert.equal(res.status, 400, `PATCH ${id} ${JSON.stringify(body)} answers 400`);
  assert.equal(typeof res.body.error, 'string');
  assert.match(res.body.error, /stock/i, 'the message names stock');
  assert.deepEqual(await one(s, id), before, 'the product keeps its stock');
  return res;
}

// --- a stock below 0 ---

for (const stock of [-1, -2, -40, -1000]) {
  test(`PATCH { stock: ${stock} } answers 400 naming stock and keeps the stock`, async (t) => {
    const s = await serve(t);
    await refused(s, 1, { stock });
    assert.equal((await one(s, 1)).stock, 40);
  });
}

test('PATCH { stock: -1 } on a sold out product answers 400 and it stays at 0', async (t) => {
  const s = await serve(t);
  assert.equal((await patch(s, 3, { stock: 0 })).status, 200);
  await refused(s, 3, { stock: -1 });
  assert.equal((await one(s, 3)).stock, 0);
});

test('a refused negative stock does not show up in the list or the summary', async (t) => {
  const s = await serve(t);
  await refused(s, 2, { stock: -1 });
  const list = await s.call('GET', '/api/products');
  assert.equal(list.body.products.find((p) => p.id === 2).stock, 25);
  assert.ok(list.body.products.every((p) => p.stock >= 0));
  const sold = await s.call('GET', '/api/products?maxStock=0');
  assert.equal(sold.body.total, 0);
});

// --- a delta that would go below 0 ---

for (const [id, stock, delta] of [[1, 40, -41], [1, 40, -100], [2, 25, -26], [3, 3, -4], [3, 3, -1000]]) {
  test(`PATCH { delta: ${delta} } on a stock of ${stock} answers 400 naming stock and keeps ${stock}`, async (t) => {
    const s = await serve(t);
    await refused(s, id, { delta });
    assert.equal((await one(s, id)).stock, stock);
  });
}

test('PATCH { delta: -1 } on a sold out product answers 400 and it stays at 0', async (t) => {
  const s = await serve(t);
  assert.equal((await patch(s, 3, { delta: -3 })).status, 200);
  await refused(s, 3, { delta: -1 });
  assert.equal((await one(s, 3)).stock, 0);
});

test('going out in steps stops at 0: the step that would cross it is refused', async (t) => {
  const s = await serve(t);
  assert.equal((await patch(s, 3, { delta: -2 })).body.stock, 1);
  await refused(s, 3, { delta: -2 });
  assert.equal((await one(s, 3)).stock, 1);
  assert.equal((await patch(s, 3, { delta: -1 })).body.stock, 0);
  await refused(s, 3, { delta: -1 });
  assert.equal((await one(s, 3)).stock, 0);
});

test('a refused delta does not touch the other products', async (t) => {
  const s = await serve(t);
  await refused(s, 1, { delta: -41 });
  assert.equal((await one(s, 2)).stock, 25);
  assert.equal((await one(s, 3)).stock, 3);
});

// --- exactly 0 is allowed ---

test('PATCH { stock: 0 } answers 200 and stores 0', async (t) => {
  const s = await serve(t);
  const res = await patch(s, 1, { stock: 0 });
  assert.equal(res.status, 200);
  assert.equal(res.body.stock, 0);
  assert.equal(res.body.id, 1);
  assert.equal((await one(s, 1)).stock, 0);
});

for (const [id, stock] of [[1, 40], [2, 25], [3, 3]]) {
  test(`PATCH { delta: -${stock} } on a stock of ${stock} answers 200 and brings it to exactly 0`, async (t) => {
    const s = await serve(t);
    const res = await patch(s, id, { delta: -stock });
    assert.equal(res.status, 200);
    assert.equal(res.body.stock, 0);
    assert.equal((await one(s, id)).stock, 0);
  });
}

test('PATCH { stock: 0 } on a product already at 0 answers 200', async (t) => {
  const s = await serve(t);
  assert.equal((await patch(s, 3, { stock: 0 })).status, 200);
  const res = await patch(s, 3, { stock: 0 });
  assert.equal(res.status, 200);
  assert.equal(res.body.stock, 0);
});

test('PATCH { delta: 0 } on a product at 0 answers 200 and keeps 0', async (t) => {
  const s = await serve(t);
  assert.equal((await patch(s, 3, { stock: 0 })).status, 200);
  const res = await patch(s, 3, { delta: 0 });
  assert.equal(res.status, 200);
  assert.equal(res.body.stock, 0);
});

// --- restocks and a stock of 0 or more keep working ---

test('a restock (positive delta) adds to the stock', async (t) => {
  const s = await serve(t);
  const res = await patch(s, 1, { delta: 5 });
  assert.equal(res.status, 200);
  assert.equal(res.body.stock, 45);
  assert.equal((await one(s, 1)).stock, 45);
});

test('a restock brings a sold out product back', async (t) => {
  const s = await serve(t);
  assert.equal((await patch(s, 3, { stock: 0 })).status, 200);
  const res = await patch(s, 3, { delta: 12 });
  assert.equal(res.status, 200);
  assert.equal(res.body.stock, 12);
  const list = await s.call('GET', '/api/products?inStock=true');
  assert.ok(list.body.products.some((p) => p.id === 3));
});

test('a negative delta that stays at or above 0 still takes stock out', async (t) => {
  const s = await serve(t);
  const res = await patch(s, 1, { delta: -10 });
  assert.equal(res.status, 200);
  assert.equal(res.body.stock, 30);
  assert.equal((await patch(s, 1, { delta: -29 })).body.stock, 1);
});

for (const stock of [1, 7, 25, 1000]) {
  test(`PATCH { stock: ${stock} } answers 200 and stores ${stock}`, async (t) => {
    const s = await serve(t);
    const res = await patch(s, 2, { stock });
    assert.equal(res.status, 200);
    assert.equal(res.body.stock, stock);
    assert.equal((await one(s, 2)).stock, stock);
  });
}

test('a successful stock change keeps the other fields of the product', async (t) => {
  const s = await serve(t);
  const before = await one(s, 1);
  const res = await patch(s, 1, { delta: -40 });
  assert.deepEqual(res.body, { ...before, stock: 0 });
  assert.deepEqual(await one(s, 1), { ...before, stock: 0 });
});

test('a stock or delta that is not a whole number is still refused', async (t) => {
  const s = await serve(t);
  for (const body of [{ stock: 1.5 }, { stock: '3' }, { delta: 0.5 }, { delta: 'x' }]) {
    const res = await patch(s, 1, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match(res.body.error, /stock/i);
  }
  assert.equal((await one(s, 1)).stock, 40);
});

test('PATCH an unknown product still answers 404', async (t) => {
  const s = await serve(t);
  assert.equal((await patch(s, 999, { stock: -1 })).status, 404);
  assert.equal((await patch(s, 999, { stock: 1 })).status, 404);
});

test('a cart can buy the last one after a delta brings the stock down, and not one more', async (t) => {
  const s = await serve(t);
  assert.equal((await patch(s, 2, { delta: -24 })).body.stock, 1);
  assert.equal((await s.call('POST', '/api/cart/total', { items: [{ id: 2, qty: 1 }] })).status, 200);
  assert.equal((await s.call('POST', '/api/cart/total', { items: [{ id: 2, qty: 2 }] })).status, 409);
});

// --- POST keeps refusing a stock below 0 ---

for (const stock of [-1, -50]) {
  test(`POST /api/products with stock ${stock} answers 400 naming stock and adds nothing`, async (t) => {
    const s = await serve(t);
    const res = await s.call('POST', '/api/products', { name: 'Kettle', price: 30, stock });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /stock/i);
    assert.equal((await s.call('GET', '/api/products')).body.total, 3);
  });
}

test('POST /api/products with stock 0 still answers 201', async (t) => {
  const s = await serve(t);
  const res = await s.call('POST', '/api/products', { name: 'Kettle', price: 30, stock: 0 });
  assert.equal(res.status, 201);
  assert.equal(res.body.stock, 0);
  const patched = await patch(s, res.body.id, { delta: -1 });
  assert.equal(patched.status, 400);
  assert.equal((await one(s, res.body.id)).stock, 0);
});
