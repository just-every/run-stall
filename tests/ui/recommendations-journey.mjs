import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { deliverWebhook, publish, purchase } from '../api/network.mjs'
import { startJourney } from './journey-kit.mjs'

let journey, journeyError
try {
  journey = await startJourney({ name: 'recommendations', skus: ['MUG', 'LAST', 'COASTER', 'TOWEL', 'CARD', 'DRAFT'] })
  const { h, page, context, ready, stock, edge, secret, capture } = journey
  const shop = ready.url
  const mug = await publish(h, 'MUG', 'Studio mug', 2400)
  await publish(h, 'LAST', 'Clay spoon', 600)
  const coaster = await publish(h, 'COASTER', 'Cork coaster', 900)
  await publish(h, 'TOWEL', 'Linen towel', 1500)
  const card = await h.command('product.prepare', { sku: 'CARD', name: 'Gift card sleeve', description: '', unitCents: 400, active: true,
    details: { personalization: [{ key: 'note', label: 'Gift note', type: 'text', required: true, maxLength: 30 }] } })
  await h.command('product.approve', { sku: 'CARD', revision: card.revision })
  await h.command('product.prepare', { sku: 'DRAFT', name: 'Secret draft', description: '', unitCents: 700, active: true })
  await h.command('collection.save', { handle: 'tableware', title: 'Tableware', description: '', kind: 'manual', skus: ['MUG', 'TOWEL'] })
  await h.command('shipping.configure', { shippingCents: 500 })
  stock.setAvailable('LAST', '1')
  const relatedPath = '/api/stall/discover/related?handle=mug'
  const publicRelated = async () => (await h.api(relatedPath, undefined, { as: '' })).suggestions.map(item => item.sku)
  assert.deepEqual(await publicRelated(), ['TOWEL'])
  const edit = { sku: 'MUG', revision: mug.revision, name: 'Studio mug', description: mug.value.description, unitCents: 2400, active: true }
  for (const relatedSkus of [['MUG'], ['OTHER-SHOP'], ['LAST', 'LAST']]) {
    await h.command('product.prepare', { ...edit, details: { relatedSkus } }, { status: 400 })
  }
  await h.command('product.prepare', { ...edit, details: { relatedSkus: ['LAST'] } }, { as: '', status: 401 })
  await h.api('/api/stall/discover/cross-sells', { skus: ['MUG'] }, { as: '', status: 403, headers: { origin: 'https://another.example.test' } })
  assert.deepEqual((await h.api('/api/stall/discover/cross-sells', { skus: ['OTHER-SHOP'] }, { as: '' })).suggestions, [])

  await page.goto(shop + '/app#products/MUG')
  await page.getByRole('button', { name: 'Studio mug', exact: true }).click()
  await page.getByRole('button', { name: 'Edit product', exact: true }).click()
  const picker = page.getByLabel(/^Add a related product/)
  for (const sku of ['LAST', 'COASTER', 'CARD', 'DRAFT']) await picker.selectOption(sku)
  await capture('REVIEWS-001-product-editor', page.locator('#product-editor'))
  await page.getByRole('button', { name: 'Prepare revision', exact: true }).click()
  const approve = page.getByRole('button', { name: /^Approve & publish revision/ })
  await expect(approve).toBeVisible()
  assert.deepEqual(await publicRelated(), ['TOWEL'], 'a prepared revision does not change live recommendations')
  await approve.click()
  await expect(approve).toHaveCount(0)
  assert.deepEqual(await publicRelated(), ['LAST', 'COASTER', 'CARD'], 'only published manual picks appear, in selection order')

  const shopper = await context.newPage()
  shopper.on('pageerror', error => journey.errors.push(error.message))
  const related = shopper.getByRole('heading', { name: 'Related products', exact: true }).locator('..')
  await shopper.goto(shop + '/shop/mug')
  await expect(related.getByRole('link')).toHaveText(['Clay spoon', 'Cork coaster', 'Gift card sleeve'])
  await capture('REVIEWS-001-related-products', related, shopper)
  await shopper.getByRole('button', { name: /^Add to basket/ }).click()
  await shopper.getByRole('link', { name: 'Review your basket and check out' }).click()
  const crossSells = shopper.getByRole('region', { name: 'You might also like' })
  const order = shopper.getByRole('list', { name: 'Order items' })
  const spoon = crossSells.getByRole('button', { name: 'Add Clay spoon to basket' })
  const addCoaster = crossSells.getByRole('button', { name: 'Add Cork coaster to basket' })
  await expect(spoon).toBeVisible()
  await expect(crossSells.getByRole('link', { name: 'Gift card sleeve' })).toBeVisible()
  await expect(crossSells.getByRole('button', { name: /Gift card sleeve/ })).toHaveCount(0)

  const sale = await purchase(h, edge, { skus: ['LAST'], expectedTotalCents: 1100 })
  assert.equal((await deliverWebhook(h, secret, edge.pay(sale.session.id))).response.status, 200)
  assert.equal([...stock.orders.values()][0].lines[0].reserved, '1')
  stock.setAvailable('LAST', '0') // The stock network fixture now reports the single unit as reserved.
  await shopper.setViewportSize({ width: 390, height: 1000 })
  await spoon.click()
  await expect(shopper.getByRole('alert').filter({ hasText: 'There is not enough available stock' })).toBeVisible()
  await expect(crossSells.getByRole('link', { name: 'Clay spoon' })).toHaveCount(0)
  await expect(order.getByRole('listitem')).toHaveCount(1)
  assert.deepEqual(await publicRelated(), ['COASTER', 'CARD'])

  await shopper.goto(shop + '/shop?q=no-matching-products')
  await expect(shopper.getByRole('heading', { name: 'Nothing matches “no-matching-products”' })).toBeVisible()
  await expect(order.getByRole('listitem')).toHaveCount(1)
  await expect(spoon).toHaveCount(0)
  // Change the live price after the cart rendered its suggestion.
  await expect(crossSells.getByText('$9.00', { exact: true })).toBeVisible()
  const repriced = await h.command('product.prepare', { ...coaster.value, sku: coaster.id, revision: coaster.revision, unitCents: 1234 })
  await h.command('product.approve', { sku: coaster.id, revision: repriced.revision })
  await addCoaster.evaluate(button => { button.click(); button.click() })
  await expect(order.getByRole('listitem')).toHaveCount(2)
  const added = order.getByRole('listitem').filter({ hasText: 'Cork coaster × 1' })
  await expect(added).toHaveCount(1)
  await expect(added.getByText('$12.34', { exact: true })).toBeVisible()
  await expect(crossSells.getByRole('link', { name: 'Cork coaster' })).toHaveCount(0)
  await capture('REVIEWS-001-cart-cross-sells', order, shopper)
  await shopper.reload()
  await expect(added.getByText('$12.34', { exact: true })).toBeVisible()
  await expect(order.getByRole('listitem')).toHaveCount(2)
  await shopper.goto(shop + '/shop/mug')
  await expect(related.getByRole('link')).toHaveText(['Cork coaster', 'Gift card sleeve'])
  await shopper.goto(shop + '/shop/towel')
  await expect(related.getByRole('link')).toHaveText(['Studio mug'])
  assert.deepEqual(journey.errors, [])
  console.log('REVIEWS-001 passed: merchant publication, same-collection fallback, sold-out refusal, and one cart line at the current price')
} catch (error) { journeyError = error; throw error }
finally { await journey?.finish(journeyError) }
