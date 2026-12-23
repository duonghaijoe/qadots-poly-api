// Read several products by id: GET /api/products?ids=1,3 lists only those products.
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

const get = (s, query = '') => s.call('GET', `/api/products${query}`);
const ids = (products) => products.map((p) => p.id);
const add = async (s, product) => {
  const res = await s.call('POST', '/api/products', product);
  assert.equal(res.status, 201, `adding ${product.name}`);
  return res.body;
};

// Seeded: 1 Coffee beans 12.5 x40 (coffee, organic, sale), 2 Tea leaves 8 x25 (tea, organic), 3 Mug 6.75 x3 (kitchen, sale).
// Added: 4 Kettle 30 x0 (kitchen, sale; category kitchen), 5 Spoon 2 x9 (kitchen), 6 Bowl 8 x0 (sale; category kitchen),
//        7 Plate 7 x4 (category kitchen), 8 Mug rack 9.5 x0 (sale), 9 Travel mug 15 x1.
async function catalog(s) {
  await add(s, { name: 'Kettle', price: 30, stock: 0, tags: ['kitchen', 'sale'], category: 'kitchen' });
  await add(s, { name: 'Spoon', price: 2, stock: 9, tags: ['kitchen'] });
  await add(s, { name: 'Bowl', price: 8, stock: 0, tags: ['sale'], category: 'kitchen' });
  await add(s, { name: 'Plate', price: 7, stock: 4, category: 'kitchen' });
  await add(s, { name: 'Mug rack', price: 9.5, stock: 0, tags: ['sale'] });
  await add(s, { name: 'Travel mug', price: 15, stock: 1 });
}

async function ok(s, query) {
  const res = await get(s, query);
  assert.equal(res.status, 200, `${query} answers 200`);
  assert.deepEqual(Object.keys(res.body).sort(), ['products', 'total']);
  return res.body;
}

// --- picking products by id ---

test('ids=1,3 answers 200 with only the products 1 and 3', async (t) => {
  const s = await serve(t);
  const body = await ok(s, '?ids=1,3');
  assert.deepEqual(ids(body.products), [1, 3]);
  assert.equal(body.total, 2);
});

test('the picked products are the full products, as GET /api/products/:id gives them', async (t) => {
  const s = await serve(t);
  const body = await ok(s, '?ids=1,3');
  assert.deepEqual(body.products[0], (await s.call('GET', '/api/products/1')).body);
  assert.deepEqual(body.products[1], (await s.call('GET', '/api/products/3')).body);
});

test('a single id answers that one product', async (t) => {
  const s = await serve(t);
  const body = await ok(s, '?ids=2');
  assert.deepEqual(ids(body.products), [2]);
  assert.equal(body.total, 1);
});

test('ids picks among added products too', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const body = await ok(s, '?ids=9,2,5');
  assert.deepEqual(ids(body.products), [2, 5, 9]);
  assert.equal(body.total, 3);
});

test('the answer keeps id order whatever order the ids are given in', async (t) => {
  const s = await serve(t);
  await catalog(s);
  assert.deepEqual(ids((await ok(s, '?ids=3,1')).products), [1, 3]);
  assert.deepEqual(ids((await ok(s, '?ids=8,4,6,2')).products), [2, 4, 6, 8]);
});

test('an id given twice answers that product once', async (t) => {
  const s = await serve(t);
  const body = await ok(s, '?ids=1,1,3,1');
  assert.deepEqual(ids(body.products), [1, 3]);
  assert.equal(body.total, 2);
});

test('every id of the catalog answers the whole catalog', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const body = await ok(s, '?ids=1,2,3,4,5,6,7,8,9');
  assert.deepEqual(ids(body.products), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(body.total, 9);
});

test('ids written with an encoded comma works the same', async (t) => {
  const s = await serve(t);
  assert.deepEqual(ids((await ok(s, '?ids=1%2C3')).products), [1, 3]);
});

// --- unknown ids are left out ---

test('an id no product has is left out, and the answer is still 200', async (t) => {
  const s = await serve(t);
  const body = await ok(s, '?ids=1,999,3');
  assert.deepEqual(ids(body.products), [1, 3]);
  assert.equal(body.total, 2);
});

test('only unknown ids answer 200 with no products', async (t) => {
  const s = await serve(t);
  const body = await ok(s, '?ids=999,1000');
  assert.deepEqual(body.products, []);
  assert.equal(body.total, 0);
});

test('a deleted product is left out', async (t) => {
  const s = await serve(t);
  assert.equal((await s.call('DELETE', '/api/products/2')).status, 204);
  const body = await ok(s, '?ids=1,2,3');
  assert.deepEqual(ids(body.products), [1, 3]);
  assert.equal(body.total, 2);
});

test('a product added later is found by its new id', async (t) => {
  const s = await serve(t);
  assert.deepEqual((await ok(s, '?ids=4')).products, []);
  const kettle = await add(s, { name: 'Kettle', price: 30, stock: 0 });
  assert.deepEqual((await ok(s, `?ids=${kettle.id}`)).products, [kettle]);
});

test('ids reflects a stock change', async (t) => {
  const s = await serve(t);
  assert.equal((await s.call('PATCH', '/api/products/3', { stock: 0 })).status, 200);
  const body = await ok(s, '?ids=3');
  assert.equal(body.products[0].stock, 0);
});

// --- bad ids answer 400 naming ids ---

const BAD = [
  ['', 'empty'],
  ['0', 'zero'],
  ['-1', 'negative'],
  ['1,-3', 'a negative among good ones'],
  ['abc', 'a word'],
  ['1,abc', 'a word among good ones'],
  ['1.5', 'a decimal'],
  ['1,2.0', 'a decimal among good ones'],
  ['1e2', 'an exponent'],
  ['0x1', 'hex'],
  ['1,0', 'zero among good ones'],
  ['1,,3', 'an empty item between commas'],
  ['1,', 'a trailing comma'],
  [',1', 'a leading comma'],
  [',', 'only a comma'],
  ['1;3', 'a semicolon'],
  ['1+3', 'a plus'],
  ['%20', 'a blank'],
  ['Infinity', 'Infinity'],
  ['NaN', 'NaN'],
  ['true', 'true'],
];

for (const [value, what] of BAD) {
  test(`ids=${value} (${what}) answers 400 naming ids`, async (t) => {
    const s = await serve(t);
    const res = await get(s, `?ids=${value}`);
    assert.equal(res.status, 400);
    assert.equal(typeof res.body.error, 'string');
    assert.match(res.body.error, /\bids\b/);
    assert.ok(!('products' in res.body));
  });
}

test('a bad ids is refused even when other filters are fine', async (t) => {
  const s = await serve(t);
  const res = await get(s, '?tag=sale&ids=1,x');
  assert.equal(res.status, 400);
  assert.match(res.body.error, /\bids\b/);
});

test('a bad other filter is still refused next to good ids', async (t) => {
  const s = await serve(t);
  const res = await get(s, '?ids=1,3&inStock=maybe');
  assert.equal(res.status, 400);
  assert.match(res.body.error, /inStock/);
});

// --- ids together with the other filters ---

const BOTH = [
  ['?ids=1,2,3,4&tag=sale', [1, 3, 4]],
  ['?ids=2,4,6,8&tag=SALE', [4, 6, 8]],
  ['?ids=3,4,5,6,7&category=kitchen', [4, 6, 7]],
  ['?ids=3,8,9,1&q=mug', [3, 8, 9]],
  ['?ids=1,3,4,6&inStock=true', [1, 3]],
  ['?ids=1,3,4,6&inStock=false', [4, 6]],
  ['?ids=1,2,3,5,7&maxStock=4', [3, 7]],
  ['?ids=1,2,3,4,5&minPrice=7&maxPrice=13', [1, 2]],
  ['?ids=2,5,9&maxPrice=8', [2, 5]],
  ['?ids=1,2,3,4,5,6,7,8,9&tag=sale&inStock=false', [4, 6, 8]],
  ['?ids=1,2&tag=kitchen', []],
  ['?ids=999,3&q=mug', [3]],
];

for (const [query, want] of BOTH) {
  test(`${query} lists only products that match both: [${want}]`, async (t) => {
    const s = await serve(t);
    await catalog(s);
    const body = await ok(s, query);
    assert.deepEqual(ids(body.products), want);
    assert.equal(body.total, want.length);
  });
}

test('ids works with sort', async (t) => {
  const s = await serve(t);
  await catalog(s);
  assert.deepEqual(ids((await ok(s, '?ids=1,2,5,9&sort=price')).products), [5, 2, 1, 9]);
  assert.deepEqual(ids((await ok(s, '?ids=1,2,5,9&sort=-price')).products), [9, 1, 2, 5]);
});

test('ids works with paging: total counts every match, the page holds the slice', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const first = await ok(s, '?ids=2,4,6,8&limit=2');
  assert.deepEqual(ids(first.products), [2, 4]);
  assert.equal(first.total, 4);
  const second = await ok(s, '?ids=2,4,6,8&limit=2&offset=2');
  assert.deepEqual(ids(second.products), [6, 8]);
  assert.equal(second.total, 4);
});

// --- nothing else changes ---

test('without ids the list is as before', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const body = await ok(s, '');
  assert.deepEqual(ids(body.products), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(body.total, 9);
});

test('GET /api/products/:id still answers one product, and 404 for an unknown one', async (t) => {
  const s = await serve(t);
  const res = await s.call('GET', '/api/products/3');
  assert.equal(res.status, 200);
  assert.equal(res.body.id, 3);
  assert.equal((await s.call('GET', '/api/products/999')).status, 404);
});

test('the README documents the ids parameter', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /`ids`/);
  assert.match(readme, /ids=1,3/);
});

// --- the same checks again with names written out, so each criterion has a test named in the file ---

async function refusedIds(t, value) {
  const s = await serve(t);
  const res = await get(s, `?ids=${value}`);
  assert.equal(res.status, 400);
  assert.equal(typeof res.body.error, 'string');
  assert.match(res.body.error, /\bids\b/);
  assert.ok(!('products' in res.body));
}

test('an empty ids answers 400 naming ids', (t) => refusedIds(t, ''));
test('ids holding 0 answers 400 naming ids', (t) => refusedIds(t, '0'));
test('ids holding a negative number answers 400 naming ids', (t) => refusedIds(t, '1,-3'));
test('ids holding a word answers 400 naming ids', (t) => refusedIds(t, '1,abc'));
test('ids holding a decimal answers 400 naming ids', (t) => refusedIds(t, '1.5'));
test('ids holding an empty item answers 400 naming ids', (t) => refusedIds(t, '1,,3'));

async function both(t, query, want) {
  const s = await serve(t);
  await catalog(s);
  const body = await ok(s, query);
  assert.deepEqual(ids(body.products), want);
  assert.equal(body.total, want.length);
}

test('ids with tag lists only products that match both', (t) => both(t, '?ids=1,2,3,4&tag=sale', [1, 3, 4]));
test('ids with category lists only products that match both', (t) => both(t, '?ids=3,4,5,6,7&category=kitchen', [4, 6, 7]));
test('ids with inStock lists only products that match both', (t) => both(t, '?ids=1,3,4,6&inStock=true', [1, 3]));
test('ids with q lists only products that match both', (t) => both(t, '?ids=3,8,9,1&q=mug', [3, 8, 9]));
test('ids with a price range lists only products that match both', (t) => both(t, '?ids=1,2,3,4,5&minPrice=7&maxPrice=13', [1, 2]));
test('ids with maxStock lists only products that match both', (t) => both(t, '?ids=1,2,3,5,7&maxStock=4', [3, 7]));
