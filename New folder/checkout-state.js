// Pending checkouts survive a reload, without storing the contact or delivery address.
window.checkoutState = (() => {
  const prefix = 'nc_attempt:';
  const cart = () => JSON.parse(localStorage.getItem('nc_cart') || '[]');
  const storageKeys = () => Object.keys(localStorage).filter(k => k.startsWith(prefix));
  const read = key => {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  };
  const lineKey = item => JSON.stringify([item.id, item.variantId || null]);
  async function fingerprint(owner, input) {
    const items = input.items.map(i => [lineKey(i), i.qty]);
    const intent = JSON.stringify([owner, {...input, email:input.email.toLowerCase(), items}]);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(intent));
    return prefix + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  }
  function begin(key, input, quote) {
    const existing = read(key);
    if (existing) return existing;
    const attempt = {
      id: crypto.randomUUID(), method: input.paymentMethod, quoteId:quote.quoteId,
      items: input.items.map(({id,variantId,qty}) => ({id,variantId,qty}))
    };
    localStorage.setItem(key, JSON.stringify(attempt));
    return attempt;
  }
  function forget(key, attempt) {
    if (read(key)?.id === attempt.id) localStorage.removeItem(key);
  }
  function associate(key, attempt, orderId) {
    if (read(key)?.id === attempt.id) {
      localStorage.setItem(key, JSON.stringify({...attempt, orderId}));
    }
  }
  // Subtract only this purchase, once, against the current cart (another tab may
  // have added quantities, variants or unrelated products while Stripe was open).
  function consume(key, attempt) {
    if (read(key)?.id !== attempt.id) return;
    const remaining = cart();
    for (const item of attempt.items) {
      const line = remaining.find(i => lineKey(i) === lineKey(item));
      if (line) line.qty -= item.qty;
    }
    localStorage.setItem('nc_cart', JSON.stringify(remaining.filter(i => i.qty > 0)));
    forget(key, attempt);
  }
  // Call only with records from the customer's orders or tracking API.
  function reconcile(orders) {
    for (const key of storageKeys()) {
      const attempt = read(key);
      if (!attempt) continue;
      const order = orders.find(o => attempt.orderId ? o.id === attempt.orderId
        : o.idempotency_key === attempt.id);
      if (!order || attempt.method !== order.payment_method) continue;
      if (['cancelled','payment_failed','payment_expired','refunded'].includes(order.status)) {
        forget(key, attempt);
      } else if (attempt.method === 'cod' || order.payment_status === 'paid') {
        consume(key, attempt);
      } else if (!attempt.orderId) {
        associate(key, attempt, order.id);
      }
    }
  }
  return {cart, pending: () => storageKeys().length > 0, fingerprint, read,
    begin, forget, associate, consume, reconcile};
})();
