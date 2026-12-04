export default async function prepare({ request, origin, cookie }) {
 const response = await request(new URL('/api/stall/commands', origin).href, {
  method: 'POST',
  headers: { cookie, origin, 'content-type': 'application/json' },
  body: JSON.stringify({
   type: 'product.prepare',
   payload: { sku: 'DOOR-MUG', name: 'Stoneware mug', description: '', unitCents: 2400, active: true },
  }),
 })
 // Every conformance phase shares the installation. The first creates the
 // draft; the native revision check protects it in subsequent phases.
 if (response.status !== 200 && response.status !== 409) throw Error('Could not prepare the catalog fixture')
 return {}
}
