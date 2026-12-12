import assert from 'node:assert/strict'

// Prepare on the same desk where the last parcel was shipped. The form
// mounted before there were any refundable physical lines.
export async function itemRefund({ page, orderPanel, h, edge, capture }) {
 const order = async () => (await h.api('/api/stall/state')).orders[0]
 const form = orderPanel.locator('form').filter({ has: page.getByLabel('Refund type') })
 const line = panel => panel.getByRole('combobox', { name: 'Order line' })
 const prepare = panel => panel.getByRole('button', { name: 'Prepare refund', exact: true })
 const quantity = form.getByLabel('Refund quantity', { exact: true })
 const mugApproval = orderPanel.getByRole('button', { name: /^Approve \$24\.50 refund · revision / })
 await form.getByLabel('Reason', { exact: true }).fill('One mug returned damaged; no restock')
 assert.equal(await prepare(form).isEnabled(), true)
 assert.equal(await line(form).inputValue(), 'MUG-BLUE')
 await form.getByText('Refund · $24.50', { exact: true }).waitFor()
 await capture('ORDER-003-item-form', form)

 const shipped = await order()
 await quantity.fill('1.5')
 assert.equal(await prepare(form).isEnabled(), false)
 await capture('ORDER-003-item-limit', form)
 await h.command('refund.prepare', {
  orderId: shipped.id, revision: shipped.revision, reason: 'Fractional quantity',
  lines: [{ sku: 'MUG-BLUE', quantity: 1.5 }],
 }, { status: 400 })
 const unchanged = await order()
 assert.equal(unchanged.revision, shipped.revision)
 assert.deepEqual(unchanged.refunds, [])
 await quantity.fill('1')

 async function draft(sku, amountCents) {
  const current = await order()
  assert.equal(current.refunds.length, 1)
  const [refund] = current.refunds
  assert.equal(refund.status, 'draft')
  assert.equal(refund.amountCents, amountCents)
  assert.deepEqual(refund.lines, [{ sku, quantity: 1 }])
  assert.equal(edge.refunds.size, 0)
  return current
 }
 await prepare(form).click()
 await mugApproval.waitFor()
 await draft('MUG-BLUE', 2450)

 const edit = orderPanel.locator('.st-panel-edit')
 const editRefund = orderPanel.getByRole('button', { name: 'Edit refund', exact: true })
 await editRefund.click()
 await line(edit).selectOption('TOWEL-NAT')
 await edit.getByText('Refund · $18.00', { exact: true }).waitFor()
 assert.equal(await line(edit).inputValue(), 'TOWEL-NAT')
 await edit.getByLabel('Reason', { exact: true }).fill('Review returned towel')
 await capture('ORDER-003-selected-line', edit)
 await prepare(edit).click()
 await orderPanel.getByRole('button', { name: /^Approve \$18\.00 refund · revision / }).waitFor()
 await draft('TOWEL-NAT', 1800)

 await editRefund.click()
 assert.equal(await line(edit).inputValue(), 'TOWEL-NAT')
 await line(edit).selectOption('MUG-BLUE')
 await edit.getByLabel('Reason', { exact: true }).fill('One mug returned damaged; no restock')
 await prepare(edit).click()
 await mugApproval.waitFor()
 const approved = await draft('MUG-BLUE', 2450)
 await capture('refund-approval', mugApproval)
 edge.loseNextRefundResponse()
 await mugApproval.click()
 await orderPanel.getByRole('button', { name: 'Reconcile', exact: true }).waitFor()
 const [pending] = (await order()).refunds
 assert.equal(pending.status, 'pending')
 assert.equal(pending.approval.revision, approved.revision)
 assert.equal(edge.refunds.size, 1)
 const [effect] = edge.refunds.values()
 assert.equal(effect.amount, 2450)
 assert.equal(effect.metadata.stall_refund_id, pending.id)
 return effect.id
}
