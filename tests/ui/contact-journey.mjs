import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { startJourney } from './journey-kit.mjs'

let journey, journeyError
try {
  journey = await startJourney({ name: 'contact', skus: [] })
  const { page, ready, h, capture } = journey
  const apiPath = '/api/stall/contact'
  let submission
  await page.route('**/api/stall/contact', async route => {
    submission = route.request().postDataJSON()
    const response = await h.request(apiPath, { method: 'POST', body: submission, as: '' })
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() })
  })

  await page.goto(ready.url + '/shop')
  const contactPage = page.waitForNavigation()
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Contact', exact: true }).click()
  assert.equal((await contactPage).status(), 200)
  assert.equal(new URL(page.url()).pathname, '/shop/contact')
  const form = page.getByRole('form', { name: 'Contact the shop' })
  await capture('STORE-003-contact-form', form)
  const email = form.getByLabel('Your email'), reference = form.getByLabel('Order reference (optional)'), message = form.getByLabel('Message')
  await page.setViewportSize({ width: 390, height: 1000 })
  await email.fill('shopper@example.test')
  await reference.fill('TEST-41')
  await message.fill('   ')
  await form.getByRole('button', { name: 'Send message' }).click()
  await expect(form.getByRole('alert')).toContainText('Message is required')
  await expect(reference).toHaveValue('TEST-41')
  await expect(email).toHaveValue('shopper@example.test')
  await message.fill('Can you help me find the tracking number?')
  await form.getByRole('button', { name: 'Send message' }).click()
  await expect(form.getByRole('status')).toHaveText('Your message was received.')
  await expect(message).toHaveValue('')
  const valid = submission
  assert.ok(valid.submissionId)
  const replay = await h.api(apiPath, valid, { as: '', status: 202 })
  assert.deepEqual(replay, { received: true })

  const spam = await page.evaluate(async path => {
    const send = async fields => {
      const id = crypto.randomUUID()
      const response = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionId: id, email: 'script@example.test', ...fields }),
      })
      return { id, status: response.status, body: await response.json() }
    }
    const trapped = []
    for (let i = 0; i < 3; i++) trapped.push(await send({ message: 'Script filled the hidden field', website: 'automated input' }))
    return [...trapped, await send({ message: '<img src=x onerror=alert(1)> Script exceeded the sender limit' })]
  }, apiPath)
  for (const item of spam) {
    assert.equal(item.status, 202)
    assert.deepEqual(item.body, { received: true })
  }
  assert.equal(h.messages.length, 1)
  const [mail] = h.messages
  assert.deepEqual(mail.to, ['owner@example.test'])
  assert.equal(mail.reply_to, 'shopper@example.test')
  assert.match(mail.text, /Order reference: TEST-41/)
  assert.match(mail.text, /Can you help me find the tracking number\?/)
  await h.api(apiPath + '/inbox', undefined, { as: '', status: 401 })

  await page.goto(ready.url + '/app#requests')
  const inbox = page.getByRole('region', { name: 'Storefront messages' })
  const article = id => inbox.getByRole('article', { name: `Message ${id}`, exact: true })
  const clean = article(valid.submissionId)
  await expect(clean).toContainText('Order reference: TEST-41')
  await expect(clean).toContainText('Can you help me find the tracking number?')
  await expect(clean).toContainText('Email accepted by the mail provider')
  for (const item of spam) await expect(article(item.id)).toContainText('Held for spam review')
  await expect(article(spam[0].id)).toContainText('Hidden field filled')
  const overLimit = article(spam.at(-1).id)
  await expect(overLimit).toContainText('Sender submission limit reached')
  await expect(overLimit).toContainText('<img src=x onerror=alert(1)>')
  await expect(overLimit.locator('img')).toHaveCount(0)
  await expect(inbox.getByRole('article')).toHaveCount(5)
  await capture('STORE-003-contact-desk', inbox)
  assert.deepEqual(journey.errors, [])
  console.log('PASS STORE-003 storefront contact, one simulated email with Reply-To, and scripted submissions held in Customer requests')
} catch (error) { journeyError = error; throw error }
finally { await journey?.finish(journeyError) }
