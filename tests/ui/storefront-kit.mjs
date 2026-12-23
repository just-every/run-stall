// Keep real browser cookie behavior when bridging the storefront to the test Worker.
export function routeStorefront(target, h, headers) {
  return target.route(/\/api\/stall\/(?:cart(?:\/[^?]+)?|checkout\/confirm|shipping\/quote|promotions\/quote|tax\/(?:mode|quote))(?:\?|$)/, async route => {
    const request = route.request(), url = new URL(request.url())
    const response = await h.request(url.pathname + url.search, {
      method: request.method(),
      ...(headers ? { headers: headers(url) } : {}),
      as: await request.headerValue('cookie') ?? '',
      ...(request.postData() ? { body: request.postDataJSON() } : {}),
    })
    await route.fulfill({ status: response.status, headers: { ...Object.fromEntries(response.headers), 'set-cookie': response.headers.getSetCookie().join('\n') }, body: Buffer.from(await response.arrayBuffer()) })
  })
}

export async function addShopItem(page, name, quantity = 1) {
  await page.getByLabel('Quantity for ' + name, { exact: true }).fill(String(quantity))
  await page.getByRole('button', { name: 'Add to basket: ' + name, exact: true }).click()
  await page.getByText(name + ' added to your basket.', { exact: false }).waitFor()
}

export async function updateShopQuantity(page, name, quantity) {
  await page.getByLabel('Quantity in basket for ' + name, { exact: true }).fill(String(quantity))
  await page.getByRole('button', { name: 'Update ' + name + ' quantity', exact: true }).click()
  await page.locator('#basket').getByText(name + ' × ' + quantity, { exact: true }).first().waitFor()
}

export async function fillShopAddress(page, { name = 'Test Customer', line1 = '1 Main St', city = 'Austin', state = 'TX', postalCode = '78702' } = {}) {
  const address = page.getByRole('group', { name: 'Delivery address', exact: true })
  for (const [label, value] of [['Recipient', name], ['Address line 1', line1], ['City', city], ['State or province', state], ['Postal code', postalCode]]) {
    await address.getByLabel(label, { exact: true }).fill(value)
  }
}
