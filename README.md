# qadots-poly-api

The catalog API of the qadots poly shop: products, stock and cart totals.

```sh
npm start   # http://127.0.0.1:4721 (PORT to change it)
npm test
```

## GET /api/products

Lists the catalog one page at a time, in id order (oldest first) unless `sort` says otherwise, so the same page returns the same products on repeated calls.

| Parameter | Meaning |
|-----------|---------|
| `limit`   | Page size, a whole number from 1 to the maximum. **Default page size: 20.** **Maximum page size: 100**; a larger limit is refused with 400. |
| `offset`  | How many products to skip, a whole number, 0 or more. Default 0. An offset past the end returns an empty list. |
| `ids`     | Only these products, e.g. `ids=1,3`: a comma-separated list of whole numbers above 0. Ids no product has are left out (still 200); the answer keeps id order. Empty or anything else answers 400. |
| `q`       | Only products whose name has this text in it, any case, as plain text (not a pattern); surrounding spaces ignored. Searches the name only, not tags or category. Empty means no filter; no match lists nothing (`total` 0). |
| `tag`     | Only products with this tag (whole tag, case-insensitive, surrounding spaces ignored). Empty means no filter. |
| `category` | Only products in this category (whole name, case-insensitive, surrounding spaces ignored). A category no product has lists nothing (`total` 0). A tag of the same name does not count. Empty means no filter. |
| `maxStock` | Only products with at most this many in stock, a whole number, 0 or more; `maxStock=0` lists the sold out products. Empty means no filter. |
| `inStock` | `inStock=true` lists only products with stock above 0, `inStock=false` only the sold out ones (stock 0). Any other value, empty included, answers 400. |
| `minPrice` / `maxPrice` | Only products whose price is at least `minPrice` / at most `maxPrice`, both ends included. A number 0 or more (decimals allowed, e.g. `6.75`). Empty means no bound. `minPrice` above `maxPrice` answers 400. |
| `sort`    | `price` lists the cheapest first, `-price` the most expensive first; equal prices keep id order. Without it, id order. Any other value answers 400 naming the allowed values. |

```json
{ "products": [{ "id": 1, "name": "Coffee beans", "price": 12.5, "stock": 40, "category": null, "tags": ["coffee", "organic", "sale"] }], "total": 3 }
```

`total` counts every product that matches (after the `ids`, `q`, `tag`, `category`, `maxStock`, `inStock` and price filters), not just this page, so the storefront can work out the number of pages.

An unknown `sort`, an empty or malformed `ids`, an `inStock` other than `true` or `false`, a `minPrice` or `maxPrice` that is not a number 0 or more (or a `minPrice` above `maxPrice`), a `maxStock` that is not a whole number 0 or more, or a `limit` or `offset` that is negative, zero (for limit), not a whole number, or a limit above 100 answers `400 {"error": "..."}` naming the parameter.

`POST /api/products` takes an optional `category` (a non-blank string, trimmed); products created without one, like the seeded ones, have `category: null`.

Calls with no parameters now get the first 20 products, not the whole catalog: page through with `offset` to get the rest.

## GET /api/products/summary

Sums up the catalog in one object, so the storefront can show it without loading every product:

```json
{ "count": 3, "inStock": 3, "outOfStock": 0, "minPrice": 6.75, "maxPrice": 12.5, "avgPrice": 9.08 }
```

- `count`: how many products match; `inStock` counts those with stock above 0 and `outOfStock` the rest, so the two add up to `count`.
- `minPrice`, `maxPrice`: the lowest and highest price; `avgPrice`: the average price rounded to 2 decimals. All three are `null` when `count` is 0.

It takes the same filters as the list (`ids`, `q`, `tag`, `category`, `minPrice`, `maxPrice`, `maxStock`, `inStock`) and sums up only the products that match; a bad filter value answers the same 400 as the list. `limit`, `offset` and `sort` do not apply.
