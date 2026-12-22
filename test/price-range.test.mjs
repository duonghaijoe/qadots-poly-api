// Products filter by price range with ?minPrice= and ?maxPrice= (ends included).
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

const get = (s, query = '') => s.call('GET', `/api/products${query}`);
const ids = (products) => products.map((p) => p.id);
const add = async (s, product) => {
  const res = await s.call('POST', '/api/products', product);
  assert.equal(res.status, 201, `adding ${product.name}`);
  return res.body;
};

// Seeded: 1 Coffee beans 12.5 x40 (sale), 2 Tea leaves 8 x25, 3 Mug 6.75 x3 (kitchen, sale).
// Added: 4 Kettle 30 x2, 5 Spoon 2 x9, 6 Bowl 8 x0, 7 Plate 7 x4, 8 Mug rack 9.5 x1.
async function catalog(s) {
  await add(s, { name: 'Kettle', price: 30, stock: 2, tags: ['kitchen', 'sale'], category: 'kitchen' });
  await add(s, { name: 'Spoon', price: 2, stock: 9, tags: ['kitchen'] });
  await add(s, { name: 'Bowl', price: 8, stock: 0, tags: ['sale'], category: 'kitchen' });
  await add(s, { name: 'Plate', price: 7, stock: 4, category: 'kitchen' });
  await add(s, { name: 'Mug rack', price: 9.5, stock: 1, tags: ['sale'] });
}

test('minPrice=7 lists only products whose price is 7 or more', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const { status, body } = await get(s, '?minPrice=7');
  assert.equal(status, 200);
  assert.deepEqual(ids(body.products), [1, 2, 4, 6, 7, 8], 'Plate at 7 is in, Mug at 6.75 is out');
  for (const p of body.products) assert.ok(p.price >= 7, `${p.name} costs ${p.price}`);
  assert.equal(body.total, 6);
});

test('maxPrice=8 lists only products whose price is 8 or less', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const { status, body } = await get(s, '?maxPrice=8');
  assert.equal(status, 200);
  assert.deepEqual(ids(body.products), [2, 3, 5, 6, 7], 'Tea and Bowl at 8 are in, Mug rack at 9.5 is out');
  for (const p of body.products) assert.ok(p.price <= 8, `${p.name} costs ${p.price}`);
  assert.equal(body.total, 5);
});

test('decimal bounds work and both ends are included', async (t) => {
  const s = await serve(t);
  await catalog(s);
  assert.deepEqual(ids((await get(s, '?minPrice=6.75')).body.products), [1, 2, 3, 4, 6, 7, 8]);
  assert.deepEqual(ids((await get(s, '?minPrice=6.76')).body.products), [1, 2, 4, 6, 7, 8]);
  assert.deepEqual(ids((await get(s, '?maxPrice=9.5')).body.products), [2, 3, 5, 6, 7, 8]);
  assert.deepEqual(ids((await get(s, '?maxPrice=9.49')).body.products), [2, 3, 5, 6, 7]);
  assert.deepEqual(ids((await get(s, '?minPrice=12.50')).body.products), [1, 4]);
});

test('both together list the products in the range, ends included, and total counts them', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const range = await get(s, '?minPrice=7&maxPrice=8');
  assert.equal(range.status, 200);
  assert.deepEqual(ids(range.body.products), [2, 6, 7]);
  assert.equal(range.body.total, 3);
  assert.deepEqual(ids((await get(s, '?maxPrice=12.5&minPrice=6.75')).body.products), [1, 2, 3, 6, 7, 8]);
  assert.deepEqual((await get(s, '?minPrice=6.75&maxPrice=6.75')).body, { products: [(await s.call('GET', '/api/products/3')).body], total: 1 }, 'minPrice equal to maxPrice is a valid range');
  assert.deepEqual(ids((await get(s, '?minPrice=8&maxPrice=8')).body.products), [2, 6]);
});

test('ranges that hold nothing list nothing with total 0, and 0 is a valid bound', async (t) => {
  const s = await serve(t);
  await catalog(s);
  assert.deepEqual((await get(s, '?minPrice=100')).body, { products: [], total: 0 });
  assert.deepEqual((await get(s, '?maxPrice=1')).body, { products: [], total: 0 });
  assert.deepEqual((await get(s, '?maxPrice=0')).body, { products: [], total: 0 });
  assert.deepEqual((await get(s, '?minPrice=10&maxPrice=12')).body, { products: [], total: 0 });
  const zero = await get(s, '?minPrice=0');
  assert.equal(zero.status, 200);
  assert.equal(zero.body.total, 8, 'minPrice=0 keeps every product');
});

test('paging applies after the filter: total counts the filtered products, not the page or the catalog', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const first = await get(s, '?minPrice=7&limit=2');
  assert.deepEqual(ids(first.body.products), [1, 2]);
  assert.equal(first.body.total, 6);
  const second = await get(s, '?minPrice=7&limit=2&offset=2');
  assert.deepEqual(ids(second.body.products), [4, 6], 'the second page skips the filtered products, not the first catalog ones');
  assert.equal(second.body.total, 6);
  assert.deepEqual(ids((await get(s, '?minPrice=7&maxPrice=30&limit=4&offset=4')).body.products), [7, 8]);
  assert.deepEqual((await get(s, '?minPrice=7&offset=6')).body, { products: [], total: 6 });
  assert.deepEqual(ids((await get(s, '?maxPrice=8&offset=3')).body.products), [6, 7]);
});

test('the range follows new and deleted products', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const cup = await add(s, { name: 'Cup', price: 7.5, stock: 3 });
  assert.deepEqual(ids((await get(s, '?minPrice=7&maxPrice=8')).body.products), [2, 6, 7, cup.id]);
  await s.call('DELETE', '/api/products/6');
  assert.equal((await get(s, '?minPrice=7&maxPrice=8')).body.total, 3);
});

for (const [q, name] of [
  ['?minPrice=-1', 'minPrice'], ['?minPrice=-0.01', 'minPrice'], ['?minPrice=abc', 'minPrice'], ['?minPrice=5abc', 'minPrice'], ['?minPrice=7..5', 'minPrice'], ['?minPrice=1,5', 'minPrice'],
  ['?maxPrice=-1', 'maxPrice'], ['?maxPrice=-0.5', 'maxPrice'], ['?maxPrice=cheap', 'maxPrice'], ['?maxPrice=8eur', 'maxPrice'], ['?maxPrice=%248', 'maxPrice'],
  ['?minPrice=2&maxPrice=-3', 'maxPrice'], ['?minPrice=x&maxPrice=8', 'minPrice'], ['?tag=sale&minPrice=low&limit=2', 'minPrice'], ['?q=mug&maxPrice=high', 'maxPrice'],
]) {
  test(`${q} answers 400 with a message naming ${name}`, async (t) => {
    const s = await serve(t);
    const { status, body } = await get(s, q);
    assert.equal(status, 400);
    assert.equal(typeof body.error, 'string');
    assert.match(body.error, new RegExp(name));
    assert.ok(!('products' in body), 'a refused request has no products');
  });
}

for (const q of ['?minPrice=9&maxPrice=8', '?minPrice=8.01&maxPrice=8', '?maxPrice=0&minPrice=0.5', '?minPrice=100&maxPrice=1&tag=sale']) {
  test(`minPrice above maxPrice answers 400: ${q}`, async (t) => {
    const s = await serve(t);
    const { status, body } = await get(s, q);
    assert.equal(status, 400);
    assert.equal(typeof body.error, 'string');
    assert.match(body.error, /minPrice|maxPrice/, 'the message names the range');
    assert.ok(!('products' in body), 'a refused request has no products');
  });
}

test('q, tag, category and maxStock keep working together with the range', async (t) => {
  const s = await serve(t);
  await catalog(s);
  assert.deepEqual(ids((await get(s, '?q=mug&maxPrice=8')).body.products), [3], 'Mug, not Mug rack at 9.5');
  assert.deepEqual(ids((await get(s, '?q=MUG&minPrice=7')).body.products), [8]);
  const sale = await get(s, '?tag=sale&minPrice=8');
  assert.deepEqual(ids(sale.body.products), [1, 4, 6, 8]);
  assert.equal(sale.body.total, 4);
  const kitchen = await get(s, '?category=kitchen&maxPrice=8');
  assert.deepEqual(ids(kitchen.body.products), [6, 7]);
  assert.equal(kitchen.body.total, 2);
  assert.deepEqual(ids((await get(s, '?maxStock=2&minPrice=7')).body.products), [4, 6, 8]);
  const all = await get(s, '?tag=sale&category=kitchen&maxStock=2&minPrice=8&maxPrice=30');
  assert.deepEqual(ids(all.body.products), [4, 6]);
  assert.equal(all.body.total, 2);
});

test('sort keeps working together with the range', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const up = await get(s, '?sort=price&minPrice=7&maxPrice=12.5');
  assert.deepEqual(up.body.products.map((p) => p.price), [7, 8, 8, 9.5, 12.5]);
  assert.deepEqual(ids(up.body.products), [7, 2, 6, 8, 1]);
  assert.equal(up.body.total, 5);
  const down = await get(s, '?minPrice=7&sort=-price');
  assert.deepEqual(down.body.products.map((p) => p.price), [30, 12.5, 9.5, 8, 8, 7]);
  assert.deepEqual(ids((await get(s, '?sort=-price&minPrice=7&limit=2&offset=1')).body.products), [1, 8], 'paging applies to the sorted, filtered list');
});

test('without minPrice and maxPrice the list is unchanged', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const { status, body } = await get(s);
  assert.equal(status, 200);
  assert.deepEqual(ids(body.products), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(body.total, 8);
  assert.deepEqual(ids((await get(s, '?limit=3&offset=2')).body.products), [3, 4, 5]);
});
