import { useEffect, useRef, useState } from 'react'
import { recordAnalytics } from './analytics-events'
import { errorMessage, request } from './api'
import type { Cart, CartLine, CartValue } from './customer-types'

const path = '/api/stall/cart'
const storefront = path + '?storefront=1'
type CartReference = Pick<Cart, 'id' | 'revision'>
type StorefrontCart = { cart: Cart | null; accountEmail?: string; guest: CartReference | null; resumeToken: string | null }

export function cartReference(cart: CartReference) {
  return { cartId: cart.id, revision: cart.revision }
}

export function useBasket(enabled = true) {
  const [state, setState] = useState<StorefrontCart>()
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)

  async function reload() {
    if (!enabled) return
    try {
      const current = await request<StorefrontCart>(storefront)
      if (!current.accountEmail && !current.cart) {
        const lines = legacyLines()
        if (lines.length) {
          current.cart = (await request<{ cart: Cart }>(storefront, { lines })).cart
          try { sessionStorage.removeItem('stall-basket') } catch { /* Storage may be disabled. */ }
        }
      }
      setProblem('')
      setState(current)
      return current
    } catch (error) {
      setProblem(errorMessage(error))
    }
  }
  useEffect(() => { void reload() }, [enabled])

  async function change(action: () => Promise<Cart>) {
    if (!enabled || pending.current || !state) return
    pending.current = true
    setBusy(true)
    setProblem('')
    try {
      const cart = await action()
      setState({ ...state, cart, resumeToken: null })
      return cart
    } catch (error) {
      await reload()
      setProblem(errorMessage(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function save(value: CartValue, cart = state?.cart, reminderPolicyVersion?: string) {
    const { reorder: _reorder, ...fields } = value
    return change(async () => (await request<{ cart: Cart }>(storefront, {
      ...(cart ? cartReference(cart) : {}),
      ...fields,
      ...(reminderPolicyVersion ? { reminderPolicyVersion } : {}),
      customerEmail: state?.accountEmail ?? fields.customerEmail,
    })).cart)
  }

  async function setLine(line: CartLine) {
    const value = state?.cart?.value ?? { lines: [], customerEmail: '' }
    const previous = value.lines.find(entry => entry.sku === line.sku)
    const lines = value.lines.filter(entry => entry.sku !== line.sku)
    if (line.quantity) lines.push(line)
    const cart = await save({ ...value, lines })
    if (cart && line.quantity > (previous?.quantity ?? 0)) void recordAnalytics('add_to_cart', line.sku)
    return cart
  }

  async function claim() {
    if (!state?.guest) return
    const guest = state.guest
    const cart = await change(async () => (await request<{ cart: Cart }>(path + '/claim?storefront=1', {
      ...cartReference(guest), confirm: true,
    })).cart)
    if (cart) setState({ ...state, cart, guest: null, resumeToken: null })
  }

  async function copy(cart: Cart) {
    await change(async () => (await request<{ cart: Cart }>(path + '/copy', cartReference(cart))).cart)
  }

  return { state, busy, problem, setProblem, reload, save, setLine, claim, copy, start: () => save({ lines: [], customerEmail: '' }, null) }
}

// Preserve baskets left open in a tab by the previous storefront.
function legacyLines(): CartLine[] {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem('stall-basket') ?? '[]')
    if (!Array.isArray(stored)) return []
    return stored.filter(line => typeof line?.sku === 'string' && Number.isSafeInteger(line.quantity) && line.quantity > 0)
      .map(({ sku, quantity, personalization }) => ({ sku, quantity, ...(personalization ? { personalization } : {}) }))
  } catch { return [] }
}
