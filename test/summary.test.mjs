// Catalog summary: GET /api/products/summary sums up the catalog (or the products that match the list's filters).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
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

const summary = (s, query = '') => s.call('GET', `/api/products/summary${query}`);
const KEYS = ['count', 'inStock', 'outOfStock', 'minPrice', 'maxPrice', 'avgPrice'];
const pick = (body) => Object.fromEntries(KEYS.map((k) => [k, body[k]]));
const EMPTY = { count: 0, inStock: 0, outOfStock: 0, minPrice: null, maxPrice: null, avgPrice: null };
const add = async (s, product) => {
  const res = await s.call('POST', '/api/products', product);
  assert.equal(res.status, 201, `adding ${product.name}`);
  return res.body;
};

// Seeded: 1 Coffee beans 12.5 x40 (sale), 2 Tea leaves 8 x25, 3 Mug 6.75 x3 (kitchen, sale).
// Added: 4 Kettle 30 x0, 5 Spoon 2 x9, 6 Bowl 8 x0, 7 Plate 7 x4, 8 Mug rack 9.5 x0, 9 Travel mug 15 x1.
// 9 products, 6 in stock, 3 sold out, prices 2..30, sum 98.75, average 10.9722...
async function catalog(s) {
  await add(s, { name: 'Kettle', price: 30, stock: 0, tags: ['kitchen', 'sale'], category: 'kitchen' });
  await add(s, { name: 'Spoon', price: 2, stock: 9, tags: ['kitchen'] });
  await add(s, { name: 'Bowl', price: 8, stock: 0, tags: ['sale'], category: 'kitchen' });
  await add(s, { name: 'Plate', price: 7, stock: 4, category: 'kitchen' });
  await add(s, { name: 'Mug rack', price: 9.5, stock: 0, tags: ['sale'] });
  await add(s, { name: 'Travel mug', price: 15, stock: 1 });
}

test('the summary answers 200 with count, inStock, outOfStock, minPrice, maxPrice and avgPrice', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const { status, body } = await summary(s);
  assert.equal(status, 200);
  for (const k of KEYS) assert.ok(k in body, `the summary has ${k}`);
  assert.deepEqual(pick(body), { count: 9, inStock: 6, outOfStock: 3, minPrice: 2, maxPrice: 30, avgPrice: 10.97 });
  assert.ok(!('products' in body), 'the summary does not load the products');
});

test('the seeded catalog sums up too', async (t) => {
  const s = await serve(t);
  const { status, body } = await summary(s);
  assert.equal(status, 200);
  assert.deepEqual(pick(body), { count: 3, inStock: 3, outOfStock: 0, minPrice: 6.75, maxPrice: 12.5, avgPrice: 9.08 });
});

test('inStock counts stock above 0, outOfStock the rest, and they add up to count', async (t) => {
  const s = await serve(t);
  await catalog(s);
  await add(s, { name: 'Lamp', price: 20, stock: 1 });
  await add(s, { name: 'Rug', price: 50, stock: 0 });
  const { body } = await summary(s);
  assert.equal(body.count, 11);
  assert.equal(body.inStock, 7, 'a product with 1 left is in stock');
  assert.equal(body.outOfStock, 4);
  assert.equal(body.inStock + body.outOfStock, body.count);
  for (const k of ['count', 'inStock', 'outOfStock']) assert.ok(Number.isInteger(body[k]), `${k} is a whole number`);
});

test('avgPrice is a number rounded to 2 decimals', async (t) => {
  const s = await serve(t);
  // Three "Dot" products: 1 + 0.5 + 0.5 = 2, average 0.666... -> 0.67.
  await add(s, { name: 'Dot A', price: 1, stock: 1 });
  await add(s, { name: 'Dot B', price: 0.5, stock: 1 });
  await add(s, { name: 'Dot C', price: 0.5, stock: 0 });
  const dots = (await summary(s, '?q=dot')).body;
  assert.deepEqual(pick(dots), { count: 3, inStock: 2, outOfStock: 1, minPrice: 0.5, maxPrice: 1, avgPrice: 0.67 });
  assert.equal(typeof dots.avgPrice, 'number');

  // 10 + 10 + 10.01 = 30.01, average 10.00333... -> 10.
  await add(s, { name: 'Pad A', price: 10, stock: 1 });
  await add(s, { name: 'Pad B', price: 10, stock: 1 });
  await add(s, { name: 'Pad C', price: 10.01, stock: 1 });
  assert.equal((await summary(s, '?q=pad')).body.avgPrice, 10);

  // A single product averages to its own price.
  assert.equal((await summary(s, '?q=mug')).body.avgPrice, 6.75);
  for (const q of ['', '?q=dot', '?q=pad', '?tag=sale']) {
    const avg = (await summary(s, q)).body.avgPrice;
    assert.equal(Math.round(avg * 100) / 100, avg, `avgPrice ${avg} for ${q || 'no filter'} has at most 2 decimals`);
  }
});

test('with no products count is 0 and minPrice, maxPrice and avgPrice are null', async (t) => {
  const s = await serve(t);
  for (const id of [1, 2, 3]) assert.equal((await s.call('DELETE', `/api/products/${id}`)).status, 204);
  const { status, body } = await summary(s);
  assert.equal(status, 200);
  assert.deepEqual(pick(body), EMPTY);
});

test('a filter that matches nothing sums up to count 0 and null prices', async (t) => {
  const s = await serve(t);
  await catalog(s);
  for (const q of ['?q=zebra', '?tag=no-such-tag', '?category=toys', '?minPrice=100', '?maxPrice=1', '?inStock=false&q=coffee']) {
    const { status, body } = await summary(s, q);
    assert.equal(status, 200, q);
    assert.deepEqual(pick(body), EMPTY, q);
  }
});

test('it takes the same filters as the list and sums up only the products that match', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const cases = [
    ['?q=mug', { count: 3, inStock: 2, outOfStock: 1, minPrice: 6.75, maxPrice: 15, avgPrice: 10.42 }],
    ['?tag=sale', { count: 5, inStock: 2, outOfStock: 3, minPrice: 6.75, maxPrice: 30, avgPrice: 13.35 }],
    ['?tag=SALE', { count: 5, inStock: 2, outOfStock: 3, minPrice: 6.75, maxPrice: 30, avgPrice: 13.35 }],
    ['?category=kitchen', { count: 3, inStock: 1, outOfStock: 2, minPrice: 7, maxPrice: 30, avgPrice: 15 }],
    ['?minPrice=8', { count: 6, inStock: 3, outOfStock: 3, minPrice: 8, maxPrice: 30, avgPrice: 13.83 }],
    ['?maxPrice=8', { count: 5, inStock: 4, outOfStock: 1, minPrice: 2, maxPrice: 8, avgPrice: 6.35 }],
    ['?minPrice=7&maxPrice=9', { count: 3, inStock: 2, outOfStock: 1, minPrice: 7, maxPrice: 8, avgPrice: 7.67 }],
    ['?maxStock=3', { count: 5, inStock: 2, outOfStock: 3, minPrice: 6.75, maxPrice: 30, avgPrice: 13.85 }],
    ['?maxStock=0', { count: 3, inStock: 0, outOfStock: 3, minPrice: 8, maxPrice: 30, avgPrice: 15.83 }],
    ['?inStock=true', { count: 6, inStock: 6, outOfStock: 0, minPrice: 2, maxPrice: 15, avgPrice: 8.54 }],
    ['?inStock=false', { count: 3, inStock: 0, outOfStock: 3, minPrice: 8, maxPrice: 30, avgPrice: 15.83 }],
    ['?q=mug&tag=sale&inStock=true', { count: 1, inStock: 1, outOfStock: 0, minPrice: 6.75, maxPrice: 6.75, avgPrice: 6.75 }],
    ['?category=kitchen&maxPrice=8&maxStock=0', { count: 1, inStock: 0, outOfStock: 1, minPrice: 8, maxPrice: 8, avgPrice: 8 }],
  ];
  for (const [q, want] of cases) {
    const { status, body } = await summary(s, q);
    assert.equal(status, 200, q);
    assert.deepEqual(pick(body), want, q);
  }
});

test('the summary agrees with the list for the same filters', async (t) => {
  const s = await serve(t);
  await catalog(s);
  for (const q of ['', 'q=mug', 'tag=sale', 'category=kitchen', 'minPrice=7&maxPrice=15', 'maxStock=4', 'inStock=true', 'tag=kitchen&inStock=false']) {
    const list = (await s.call('GET', `/api/products?limit=100${q ? `&${q}` : ''}`)).body;
    const sum = (await summary(s, q ? `?${q}` : '')).body;
    const prices = list.products.map((p) => p.price);
    assert.equal(sum.count, list.total, `count for ${q || 'no filter'}`);
    assert.equal(sum.inStock, list.products.filter((p) => p.stock > 0).length, `inStock for ${q || 'no filter'}`);
    assert.equal(sum.minPrice, prices.length ? Math.min(...prices) : null, `minPrice for ${q || 'no filter'}`);
    assert.equal(sum.maxPrice, prices.length ? Math.max(...prices) : null, `maxPrice for ${q || 'no filter'}`);
  }
});

test('the summary follows new, changed and deleted products', async (t) => {
  const s = await serve(t);
  await catalog(s);
  await add(s, { name: 'Chair', price: 1, stock: 2 });
  await s.call('PATCH', '/api/products/4', { stock: 3 });
  await s.call('DELETE', '/api/products/9');
  assert.deepEqual(pick((await summary(s)).body), { count: 9, inStock: 7, outOfStock: 2, minPrice: 1, maxPrice: 30, avgPrice: 9.42 });
});

for (const q of ['?minPrice=abc', '?maxPrice=-1', '?minPrice=9&maxPrice=8', '?maxStock=-1', '?maxStock=1.5', '?inStock=yes', '?inStock=', '?q=mug&inStock=TRUE', '?tag=sale&minPrice=cheap']) {
  test(`a bad filter value answers 400 as the list does: ${q}`, async (t) => {
    const s = await serve(t);
    const list = await s.call('GET', `/api/products${q}`);
    assert.equal(list.status, 400, `the list refuses ${q}`);
    const { status, body } = await summary(s, q);
    assert.equal(status, 400);
    assert.equal(typeof body.error, 'string');
    assert.deepEqual(body, list.body, 'the same error as the list');
    for (const k of KEYS) assert.ok(!(k in body), `a refused summary has no ${k}`);
  });
}

test('GET /api/products/1 and the list keep working as before', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const one = await s.call('GET', '/api/products/1');
  assert.equal(one.status, 200);
  assert.equal(one.body.id, 1);
  assert.equal(one.body.name, 'Coffee beans');
  assert.equal(one.body.price, 12.5);
  assert.equal((await s.call('GET', '/api/products/9')).body.name, 'Travel mug');
  assert.equal((await s.call('GET', '/api/products/999')).status, 404);
  assert.equal((await s.call('GET', '/api/products/abc')).status, 404, 'a path that is not an id or summary is still not found');

  const list = await s.call('GET', '/api/products');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.products.map((p) => p.id), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(list.body.total, 9);
  assert.deepEqual(Object.keys(list.body).sort(), ['products', 'total']);
  assert.deepEqual((await s.call('GET', '/api/products?inStock=true&limit=2&offset=1')).body.products.map((p) => p.id), [2, 3]);
});

test('PATCH and DELETE on a product id still work next to the summary', async (t) => {
  const s = await serve(t);
  const patched = await s.call('PATCH', '/api/products/3', { stock: 7 });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.stock, 7);
  assert.equal((await s.call('DELETE', '/api/products/2')).status, 204);
  assert.equal((await s.call('GET', '/api/products/2')).status, 404);
  assert.equal((await summary(s)).body.count, 2);
});

test('the README lists the summary endpoint', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /\/api\/products\/summary/, 'the README names GET /api/products/summary');
  for (const k of KEYS) assert.match(readme, new RegExp(`\\b${k}\\b`), `the README mentions ${k}`);
});
