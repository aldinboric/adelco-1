# "Save as Preview" is explicit on the server, not just in the UI

A **Product** with no **Material Types** is a **Preview**: saved, visibly incomplete, and excluded from the product picker in a **Customer Quote**. Previously only the editor's "Save as Preview" button made that choice explicit; `POST`/`PUT /api/products` silently accepted an empty `materials`, so any non-UI client could create — or demote a product to — a Preview without meaning to (issue #5 acceptance: "Saving a product with no material types requires the explicit Preview action").

## Decision

`POST`/`PUT /api/products` rejects an empty `materials` array with **400** unless the request carries **`saveAsPreview`**: `true` as a JSON boolean, or `'true'` as a multipart form field (the editor's form). The field name is the API contract; both transports are accepted because the app itself saves through a multipart form.

```ts
// request body (JSON)            // or multipart form field
{ name, materials: [], saveAsPreview: true }     form.append('saveAsPreview', 'true')
```

The error message names the remedy: `Add at least one material type, or confirm saving as a Preview (saveAsPreview: true).`

## Consequences

- The UI button and the server now agree: `willSaveAsPreview` appends the flag, and the guard makes the same save impossible through any other client.
- Removing the last **Material Type** from an existing product is the same guard on `PUT` — the demotion to Preview cannot happen silently either.
- No stored data changes; Preview remains derived ("has no Material Types"), never a stored flag.
