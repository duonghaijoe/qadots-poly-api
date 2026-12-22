// Products filter by availability with ?inStock=true (stock above 0) and ?inStock=false (stock 0).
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

// Seeded: 1 Coffee beans 12.5 x40 (sale), 2 Tea leaves 8 x25, 3 Mug 6.75 x3 (kitchen, sale).
// Added: 4 Kettle 30 x0, 5 Spoon 2 x9, 6 Bowl 8 x0, 7 Plate 7 x4, 8 Mug rack 9.5 x0, 9 Travel mug 15 x1.
// In stock: 1, 2, 3, 5, 7, 9. Sold out: 4, 6, 8.
async function catalog(s) {
  await add(s, { name: 'Kettle', price: 30, stock: 0, tags: ['kitchen', 'sale'], category: 'kitchen' });
  await add(s, { name: 'Spoon', price: 2, stock: 9, tags: ['kitchen'] });
  await add(s, { name: 'Bowl', price: 8, stock: 0, tags: ['sale'], category: 'kitchen' });
  await add(s, { name: 'Plate', price: 7, stock: 4, category: 'kitchen' });
  await add(s, { name: 'Mug rack', price: 9.5, stock: 0, tags: ['sale'] });
  await add(s, { name: 'Travel mug', price: 15, stock: 1 });
}

test('inStock=true lists only products whose stock is above 0', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const { status, body } = await get(s, '?inStock=true');
  assert.equal(status, 200);
  assert.deepEqual(ids(body.products), [1, 2, 3, 5, 7, 9], 'Travel mug with 1 left is in');
  for (const p of body.products) assert.ok(p.stock > 0, `${p.name} has stock ${p.stock}`);
  assert.equal(body.total, 6);
});

test('inStock=false lists only products whose stock is 0', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const { status, body } = await get(s, '?inStock=false');
  assert.equal(status, 200);
  assert.deepEqual(ids(body.products), [4, 6, 8]);
  for (const p of body.products) assert.equal(p.stock, 0, `${p.name} has stock ${p.stock}`);
  assert.equal(body.total, 3);
});

test('on the seeded catalog everything is in stock and nothing is sold out', async (t) => {
  const s = await serve(t);
  assert.deepEqual(ids((await get(s, '?inStock=true')).body.products), [1, 2, 3]);
  assert.deepEqual((await get(s, '?inStock=false')).body, { products: [], total: 0 });
});

test('the filter follows stock changes', async (t) => {
  const s = await serve(t);
  await catalog(s);
  await s.call('PATCH', '/api/products/4', { stock: 5 });
  await s.call('PATCH', '/api/products/3', { delta: -3 });
  assert.deepEqual(ids((await get(s, '?inStock=true')).body.products), [1, 2, 4, 5, 7, 9]);
  assert.deepEqual(ids((await get(s, '?inStock=false')).body.products), [3, 6, 8]);
  await s.call('DELETE', '/api/products/6');
  assert.equal((await get(s, '?inStock=false')).body.total, 2);
});

test('without inStock the list is unchanged', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const { status, body } = await get(s);
  assert.equal(status, 200);
  assert.deepEqual(ids(body.products), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(body.total, 9);
  assert.deepEqual(ids((await get(s, '?limit=3&offset=3')).body.products), [4, 5, 6]);
  assert.deepEqual(ids((await get(s, '?tag=sale')).body.products), [1, 3, 4, 6, 8]);
});

for (const q of [
  '?inStock=', '?inStock=TRUE', '?inStock=True', '?inStock=FALSE', '?inStock=1', '?inStock=0', '?inStock=yes', '?inStock=no',
  '?inStock=%20true', '?inStock=true%20', '?inStock=truex', '?inStock=t', '?inStock=null',
  '?inStock=maybe&tag=sale', '?limit=2&inStock=on', '?inStock=yes&minPrice=1&sort=price',
]) {
  test(`${q} answers 400 with a message naming inStock`, async (t) => {
    const s = await serve(t);
    await catalog(s);
    const { status, body } = await get(s, q);
    assert.equal(status, 400);
    assert.equal(typeof body.error, 'string');
    assert.match(body.error, /inStock/);
    assert.ok(!('products' in body), 'a refused request has no products');
  });
}

test('total counts the filtered products and paging applies after the filter', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const first = await get(s, '?inStock=true&limit=2');
  assert.deepEqual(ids(first.body.products), [1, 2]);
  assert.equal(first.body.total, 6);
  const second = await get(s, '?inStock=true&limit=2&offset=2');
  assert.deepEqual(ids(second.body.products), [3, 5], 'the second page skips in-stock products, not the first catalog ones');
  assert.equal(second.body.total, 6);
  assert.deepEqual(ids((await get(s, '?offset=4&inStock=true&limit=10')).body.products), [7, 9]);
  assert.deepEqual((await get(s, '?inStock=true&offset=6')).body, { products: [], total: 6 });
  const sold = await get(s, '?inStock=false&limit=1&offset=1');
  assert.deepEqual(ids(sold.body.products), [6]);
  assert.equal(sold.body.total, 3);
});

test('q, tag and category keep working together with inStock', async (t) => {
  const s = await serve(t);
  await catalog(s);
  assert.deepEqual(ids((await get(s, '?q=mug&inStock=true')).body.products), [3, 9]);
  assert.deepEqual(ids((await get(s, '?inStock=false&q=MUG')).body.products), [8]);
  const sale = await get(s, '?tag=sale&inStock=false');
  assert.deepEqual(ids(sale.body.products), [4, 6, 8]);
  assert.equal(sale.body.total, 3);
  assert.deepEqual(ids((await get(s, '?tag=sale&inStock=true')).body.products), [1, 3]);
  assert.deepEqual(ids((await get(s, '?category=kitchen&inStock=true')).body.products), [7]);
  assert.deepEqual(ids((await get(s, '?category=kitchen&inStock=false')).body.products), [4, 6]);
});

test('minPrice, maxPrice and maxStock keep working together with inStock', async (t) => {
  const s = await serve(t);
  await catalog(s);
  assert.deepEqual(ids((await get(s, '?minPrice=7&inStock=true')).body.products), [1, 2, 7, 9]);
  assert.deepEqual(ids((await get(s, '?maxPrice=8&inStock=false')).body.products), [6]);
  assert.deepEqual(ids((await get(s, '?minPrice=7&maxPrice=12.5&inStock=true')).body.products), [1, 2, 7]);
  assert.deepEqual(ids((await get(s, '?maxStock=3&inStock=true')).body.products), [3, 9]);
  assert.deepEqual(ids((await get(s, '?maxStock=3&inStock=false')).body.products), [4, 6, 8]);
  assert.deepEqual((await get(s, '?maxStock=0&inStock=true')).body, { products: [], total: 0 });
  const all = await get(s, '?q=mug&tag=sale&minPrice=5&maxPrice=10&maxStock=5&inStock=true');
  assert.deepEqual(ids(all.body.products), [3]);
  assert.equal(all.body.total, 1);
});

test('sort keeps working together with inStock', async (t) => {
  const s = await serve(t);
  await catalog(s);
  const up = await get(s, '?sort=price&inStock=true');
  assert.deepEqual(ids(up.body.products), [5, 3, 7, 2, 1, 9]);
  assert.equal(up.body.total, 6);
  assert.deepEqual(ids((await get(s, '?inStock=false&sort=-price')).body.products), [4, 8, 6]);
  assert.deepEqual(ids((await get(s, '?sort=-price&inStock=true&limit=2&offset=1')).body.products), [1, 2], 'paging applies to the sorted, filtered list');
});

test('the README lists the inStock parameter', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /`inStock`/, 'the README names inStock as a parameter');
  assert.match(readme, /inStock[^\n]*true/, 'the README says what inStock=true does');
  assert.match(readme, /inStock[^\n]*false/, 'the README says what inStock=false does');
});
