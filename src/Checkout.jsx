import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, Check, CheckCircle2, ChevronRight, CreditCard, LoaderCircle, LockKeyhole, MapPin, Package, ShieldCheck, ShoppingBag, TriangleAlert } from 'lucide-react';
import { money, safeImage } from './store';
import { createCheckoutIdempotencyKey } from './payment-utils.js';
import './checkout.css';

const pendingKey = orderId => `vd-market.cashfree.order.${orderId}`;
const steps = ['Address', 'Order summary', 'Payment'];
let cashfreeScript;

async function requestJson(url, options = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  const timeout = window.setTimeout(abort, 20000);
  try {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    });
    let body;
    try { body = await response.json(); } catch { throw new Error('The payment service is unavailable. Please try again.'); }
    if (!response.ok) throw new Error(body.error?.message || 'We could not complete this request. Please try again.');
    return body;
  } catch (problem) {
    if (controller.signal.aborted && !options.signal?.aborted) throw new Error('The payment service took too long to respond. Please try again.');
    throw problem;
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}

function loadCashfree(mode) {
  if (!['sandbox', 'production'].includes(mode)) return Promise.reject(new Error('Online payments are being configured. Please try again shortly.'));
  if (typeof window.Cashfree === 'function') return Promise.resolve(window.Cashfree({ mode }));
  if (!cashfreeScript) {
    cashfreeScript = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      let finished = false;
      const finish = error => {
        if (finished) return;
        finished = true;
        window.clearTimeout(timeout);
        script.onload = null;
        script.onerror = null;
        if (error) { script.remove(); reject(error); } else resolve();
      };
      const timeout = window.setTimeout(() => finish(new Error('The secure payment page took too long to load. Please try again.')), 20000);
      script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
      script.async = true;
      script.onload = () => finish(typeof window.Cashfree === 'function' ? null : new Error('The secure payment page could not be loaded. Please try again.'));
      script.onerror = () => finish(new Error('The secure payment page could not be loaded. Check your connection and try again.'));
      document.head.append(script);
    }).catch(error => { cashfreeScript = undefined; throw error; });
  }
  return cashfreeScript.then(() => window.Cashfree({ mode }));
}

function checkSessionStorage() {
  try {
    const key = 'vd-market.cashfree.storage-check';
    sessionStorage.setItem(key, '1');
    if (sessionStorage.getItem(key) !== '1') throw new Error();
    sessionStorage.removeItem(key);
  } catch { throw new Error('Enable browser storage to continue securely with payment, then try again.'); }
}

function savePending(order, items, clearCartOnSuccess) {
  const pending = { orderId: order.orderId, orderToken: order.orderToken, mode: order.mode, items, clearCartOnSuccess };
  try {
    sessionStorage.setItem(pendingKey(order.orderId), JSON.stringify(pending));
    if (JSON.parse(sessionStorage.getItem(pendingKey(order.orderId)) || 'null')?.orderToken !== order.orderToken) throw new Error();
  } catch { throw new Error('We could not save your payment reference in this browser. Enable browser storage and try again.'); }
}

function CheckoutHeader({ title = 'Checkout', backTo = '/cart' }) {
  return <header className="cf-checkout-header">
    <Link to={backTo} aria-label="Go back"><ArrowLeft size={22}/></Link>
    <h1>{title}</h1>
    <LockKeyhole size={18} aria-label="Secure checkout"/>
  </header>;
}

function ProductImage({ src, title }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return <div className="cf-item-image">{safeImage(src) && !failed ? <img src={src} alt={title} onError={() => setFailed(true)}/> : <Package size={30} aria-label="Product image unavailable"/>}</div>;
}

function PriceDetails({ quote }) {
  const original = quote.items.reduce((sum, item) => sum + Math.max(item.price, item.originalPrice || item.price) * item.quantity, 0);
  const savings = Math.max(0, original - quote.subtotal);
  const count = quote.items.reduce((sum, item) => sum + item.quantity, 0);
  return <section className="cf-price-details cf-checkout-card" aria-label="Price details">
    <h2>Price details</h2>
    <dl>
      <div><dt>Price ({count} {count === 1 ? 'item' : 'items'})</dt><dd>{money(original)}</dd></div>
      {savings > 0 && <div><dt>Discount</dt><dd className="cf-green">− {money(savings)}</dd></div>}
      <div><dt>Delivery charges</dt><dd className={quote.shipping === 0 ? 'cf-green' : ''}>{quote.shipping === 0 ? 'FREE' : money(quote.shipping)}</dd></div>
      <div className="cf-total"><dt>Total amount</dt><dd>{money(quote.total)}</dd></div>
    </dl>
    {savings > 0 && <p className="cf-saving">You will save {money(savings)} on this order</p>}
  </section>;
}

const emptyAddress = { name: '', phone: '', email: '', pincode: '', city: '', state: '', line1: '', line2: '' };

export default function CheckoutPage({ lines, clearCartOnSuccess = true }) {
  const location = useLocation();
  const productId = new URLSearchParams(location.search).get('product');
  const backTo = productId ? `/product-details/${encodeURIComponent(productId)}` : '/cart';
  const itemSignature = JSON.stringify(lines.map(({ product, qty }) => ({ id: product.id, quantity: qty })));
  const items = useMemo(() => JSON.parse(itemSignature), [itemSignature]);
  const [step, setStep] = useState(0);
  const [address, setAddress] = useState(emptyAddress);
  const [quote, setQuote] = useState(null);
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [createdOrder, setCreatedOrder] = useState(null);
  const [needsReview, setNeedsReview] = useState(false);
  const attempt = useRef(null);
  const submitting = useRef(false);
  const errorRef = useRef(null);
  const headingRef = useRef(null);
  const mounted = useRef(false);
  const paymentRequest = useRef(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; paymentRequest.current?.abort(); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setQuote(null);
    if (!items.length) { setLoading(false); return () => controller.abort(); }
    Promise.all([
      requestJson('/api/checkout/config', { signal: controller.signal }),
      requestJson('/api/checkout/quote', { method: 'POST', body: JSON.stringify({ items }), signal: controller.signal }),
    ]).then(([settings, nextQuote]) => {
      if (controller.signal.aborted) return;
      setConfig(settings);
      setQuote(nextQuote);
    }).catch(problem => { if (!controller.signal.aborted) setError(problem.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [items, refresh]);

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => {
    paymentRequest.current?.abort();
    submitting.current = false;
    setBusy(false);
    setStep(0);
    setCreatedOrder(null);
    setNeedsReview(false);
    attempt.current = null;
  }, [itemSignature]);
  useEffect(() => { headingRef.current?.focus(); window.scrollTo(0, 0); }, [step]);

  function updateAddress(event) {
    const { name, value } = event.target;
    setAddress(previous => ({ ...previous, [name]: ['phone', 'pincode'].includes(name) ? value.replace(/\D/g, '') : value }));
    setCreatedOrder(null);
    attempt.current = null;
  }

  function continueFromAddress(event) {
    event.preventDefault();
    const normalized = Object.fromEntries(Object.entries(address).map(([key, value]) => [key, value.trim()]));
    const invalid = [
      ['name', 3, 'Enter your full name using at least 3 characters.'],
      ['city', 2, 'Enter a valid city.'],
      ['state', 2, 'Enter a valid state.'],
      ['line1', 5, 'Enter your house number and street using at least 5 characters.'],
    ].find(([key, minimum]) => normalized[key].length < minimum);
    if (invalid) { setError(invalid[2]); return; }
    setError('');
    setAddress(normalized);
    setStep(1);
  }

  function refreshCheckout() {
    setCreatedOrder(null);
    setNeedsReview(false);
    attempt.current = null;
    setStep(1);
    setRefresh(value => value + 1);
  }

  async function pay() {
    if (submitting.current || !quote || !config?.enabled || needsReview) return;
    submitting.current = true;
    const controller = new AbortController();
    paymentRequest.current = controller;
    setBusy(true);
    setError('');
    try {
      checkSessionStorage();
      const cashfree = await loadCashfree(config.mode);
      if (!mounted.current || controller.signal.aborted) return;
      const payload = {
        items,
        customer: { name: address.name.trim(), phone: address.phone, email: address.email.trim() },
        address: { line1: address.line1.trim(), line2: address.line2.trim(), city: address.city.trim(), state: address.state.trim(), pincode: address.pincode },
      };
      const fingerprint = JSON.stringify(payload);
      if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, idempotencyKey: createCheckoutIdempotencyKey() };
      const order = createdOrder || await requestJson('/api/checkout/orders', {
        method: 'POST',
        body: JSON.stringify({ ...payload, idempotencyKey: attempt.current.idempotencyKey }),
        signal: controller.signal,
      });
      if (!mounted.current || controller.signal.aborted) return;
      if (!order.orderId || !order.orderToken || !order.paymentSessionId || !['sandbox', 'production'].includes(order.mode)) throw new Error('We could not start this payment. Please try again.');
      setCreatedOrder(order);
      savePending(order, items, clearCartOnSuccess);
      const orderPaise = Math.round(Number(order.total) * 100);
      const quotePaise = Math.round(Number(quote.total) * 100);
      if (order.mode !== config.mode || order.currency !== quote.currency || !Number.isFinite(orderPaise) || !Number.isFinite(quotePaise) || orderPaise !== quotePaise) {
        setNeedsReview(true);
        throw new Error('Order details changed. Refresh checkout to review the updated total/payment mode.');
      }
      const result = await cashfree.checkout({ paymentSessionId: order.paymentSessionId, redirectTarget: '_self' });
      if (result?.error) throw new Error('Payment was not completed. You can try again with the same order.');
      // A checkout callback is not proof of payment. Always verify on the server.
      if (result?.paymentDetails) window.location.assign(`/payment-status?order_id=${encodeURIComponent(order.orderId)}`);
    } catch (problem) {
      if (mounted.current && !controller.signal.aborted) setError(problem.message || 'Payment could not be started. Please try again.');
    } finally {
      if (paymentRequest.current === controller) {
        submitting.current = false;
        if (mounted.current) setBusy(false);
      }
    }
  }

  if (!items.length) return <main className="cf-checkout">
    <CheckoutHeader backTo="/"/>
    <div className="cf-state-card"><ShoppingBag size={48}/><h2>Your bag is empty</h2><p>Add a product to continue to checkout.</p><Link className="cf-primary" to="/">Continue shopping</Link></div>
  </main>;

  return <main className="cf-checkout">
    <CheckoutHeader title={['Delivery address', 'Order summary', 'Payments'][step]} backTo={backTo}/>
    <ol className="cf-checkout-steps" aria-label="Checkout progress">
      {steps.map((label, index) => <li key={label} className={index <= step ? 'cf-step-active' : ''} aria-current={step === index ? 'step' : undefined}>
        <button type="button" disabled={index > step || busy} onClick={() => { setStep(index); setError(''); }}><span>{index < step ? <Check size={13}/> : index + 1}</span>{label}</button>
      </li>)}
    </ol>
    <div className="cf-checkout-body">
      {(error || needsReview) && <div className="cf-checkout-error" role="alert" tabIndex={-1} ref={errorRef}><TriangleAlert size={19}/><div><p>{error || 'Order details changed. Refresh checkout to review the updated total/payment mode.'}</p>{needsReview ? <button type="button" onClick={refreshCheckout}>Refresh checkout</button> : !quote && <button type="button" onClick={() => setRefresh(value => value + 1)}>Try again</button>}</div></div>}
      {loading ? <div className="cf-loading" role="status"><LoaderCircle className="cf-spin" size={25}/><p>Getting your order ready…</p></div> : quote && <>
        {step === 0 && <section className="cf-checkout-card cf-address-card">
          <h2 tabIndex={-1} ref={headingRef}>Add delivery address</h2>
          <p className="cf-section-note">Where should we deliver your order?</p>
          <form id="cf-address-form" onSubmit={continueFromAddress} className="cf-address-form">
            <label className="cf-field-wide" htmlFor="cf-name">Full name<input id="cf-name" name="name" autoComplete="shipping name" value={address.name} onChange={updateAddress} minLength={3} maxLength={100} required placeholder="Name of recipient"/></label>
            <label htmlFor="cf-phone">Mobile number<input id="cf-phone" name="phone" type="tel" inputMode="tel" autoComplete="shipping tel-national" value={address.phone} onChange={updateAddress} pattern="[6-9][0-9]{9}" maxLength={10} required title="Enter a valid 10-digit Indian mobile number" placeholder="10-digit number"/></label>
            <label htmlFor="cf-pincode">Pincode<input id="cf-pincode" name="pincode" inputMode="numeric" autoComplete="shipping postal-code" value={address.pincode} onChange={updateAddress} pattern="[1-9][0-9]{5}" maxLength={6} required title="Enter a valid 6-digit Indian pincode" placeholder="6-digit pincode"/></label>
            <label htmlFor="cf-city">City<input id="cf-city" name="city" autoComplete="shipping address-level2" value={address.city} onChange={updateAddress} minLength={2} maxLength={80} required placeholder="City / district"/></label>
            <label htmlFor="cf-state">State<input id="cf-state" name="state" autoComplete="shipping address-level1" value={address.state} onChange={updateAddress} minLength={2} maxLength={80} required placeholder="State"/></label>
            <label className="cf-field-wide" htmlFor="cf-line1">House number, building and street<input id="cf-line1" name="line1" autoComplete="shipping address-line1" value={address.line1} onChange={updateAddress} minLength={5} maxLength={200} required placeholder="House / flat no., building, street"/></label>
            <label className="cf-field-wide" htmlFor="cf-line2">Area / landmark <span>(optional)</span><input id="cf-line2" name="line2" autoComplete="shipping address-line2" value={address.line2} onChange={updateAddress} maxLength={200} placeholder="Area or nearby landmark"/></label>
            <label className="cf-field-wide" htmlFor="cf-email">Email <span>(optional)</span><input id="cf-email" name="email" type="email" autoComplete="email" value={address.email} onChange={updateAddress} maxLength={100} placeholder="For payment updates"/></label>
          </form>
        </section>}

        {step > 0 && <section className="cf-checkout-card cf-delivery-card">
          <div className="cf-card-heading"><h2><MapPin size={17}/> Deliver to</h2><button type="button" disabled={busy} onClick={() => setStep(0)}>Change</button></div>
          <strong>{address.name}</strong>
          <p>{address.line1}{address.line2 && `, ${address.line2}`}, {address.city}, {address.state} — <b>{address.pincode}</b></p>
          <p className="cf-delivery-phone">{address.phone}</p>
        </section>}

        {step === 1 && <section className="cf-checkout-card cf-order-items">
          <h2 tabIndex={-1} ref={headingRef}>Order summary</h2>
          {quote.items.map(item => <article className="cf-order-item" key={item.id}>
            <ProductImage src={item.image} title={item.title}/>
            <div><h3>{item.title}</h3><p className="cf-item-quantity">Quantity: {item.quantity}</p><div className="cf-item-price"><strong>{money(item.price)}</strong>{item.originalPrice > item.price && <del>{money(item.originalPrice)}</del>}</div><span className="cf-green">{quote.shipping === 0 ? 'Free delivery' : 'Delivery charges included below'}</span></div>
          </article>)}
        </section>}

        {step === 2 && <section className="cf-checkout-card cf-payment-card">
          <h2 tabIndex={-1} ref={headingRef}>Choose payment</h2>
          <div className="cf-payment-choice"><span className="cf-radio-dot"/><CreditCard size={24}/><div><strong>Pay online</strong><p>UPI, debit / credit cards, net banking &amp; wallets</p></div><span className="cf-payment-check"><Check size={15}/></span></div>
          <div className="cf-cashfree-note"><ShieldCheck size={22}/><p>Continue to Cashfree to choose your payment method and complete your payment securely.</p></div>
          {config?.mode === 'sandbox' && <p className="cf-test-mode">Test payment · No live payment will be collected.</p>}
          {!config?.enabled && <p className="cf-payment-unavailable" role="status">Online payments are being configured. Please try again shortly.</p>}
        </section>}

        {step > 0 && <PriceDetails quote={quote}/>}
        <p className="cf-checkout-trust"><ShieldCheck size={20}/><span>Secure payments with Cashfree.<br/>Your payment details stay with the payment provider.</span></p>
      </>}
    </div>
    {quote && !loading && <footer className="cf-checkout-footer">
      <div><strong>{money(quote.total)}</strong><span>Total payable</span></div>
      {step === 0 ? <button className="cf-primary" type="submit" form="cf-address-form">Deliver here <ChevronRight size={17}/></button> : step === 1 ? <button className="cf-primary" type="button" onClick={() => { setError(''); setStep(2); }}>Continue <ChevronRight size={17}/></button> : <button className="cf-primary" type="button" disabled={busy || !config?.enabled || needsReview} onClick={pay}>{busy ? <><LoaderCircle className="cf-spin" size={17}/> Please wait…</> : <><LockKeyhole size={16}/> Pay {money(quote.total)}</>}</button>}
    </footer>}
  </main>;
}

export function PaymentStatusPage({ onPaid }) {
  const location = useLocation();
  const orderId = new URLSearchParams(location.search).get('order_id') || '';
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const callback = useRef(onPaid);
  const handled = useRef(false);
  useEffect(() => { callback.current = onPaid; }, [onPaid]);
  useEffect(() => { handled.current = false; }, [orderId]);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    let attempts = 0;
    let pending;
    setChecking(true);
    setError('');
    setResult(null);
    try {
      if (!/^[a-zA-Z0-9_-]{3,100}$/.test(orderId)) throw new Error('A valid payment reference was not found. Return to checkout to continue.');
      pending = JSON.parse(sessionStorage.getItem(pendingKey(orderId)) || 'null');
      if (pending?.orderId !== orderId || !pending.orderToken) throw new Error('Open this payment reference in the same browser tab used for checkout. Your cart has been kept.');
    } catch (problem) {
      setError(problem.message || 'Your payment reference could not be read in this browser.');
      setChecking(false);
      return () => controller.abort();
    }

    async function check() {
      attempts += 1;
      try {
        const next = await requestJson('/api/checkout/status', { method: 'POST', body: JSON.stringify({ orderId, orderToken: pending.orderToken }), signal: controller.signal });
        if (controller.signal.aborted) return;
        if (next.orderId !== orderId) throw new Error('The payment reference could not be verified. Please check again.');
        setResult(next);
        if (next.status === 'PAID') {
          setChecking(false);
          if (!handled.current && !pending.paidHandled) {
            // Persist this marker before changing the cart, including across page refreshes.
            sessionStorage.setItem(pendingKey(orderId), JSON.stringify({ ...pending, paidHandled: true }));
            handled.current = true;
            if (pending.clearCartOnSuccess !== false) callback.current?.(next.items);
          }
        } else if (['ACTIVE', 'PENDING'].includes(next.status) && attempts < 10) {
          timer = window.setTimeout(check, 3000);
        } else setChecking(false);
      } catch (problem) {
        if (controller.signal.aborted) return;
        setError(problem.message || 'We could not verify your payment. Please check again.');
        setChecking(false);
      }
    }
    check();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [orderId, refresh]);

  const paid = result?.status === 'PAID';
  const waiting = result && ['ACTIVE', 'PENDING'].includes(result.status);
  return <main className="cf-checkout cf-payment-status">
    <CheckoutHeader title="Payment status"/>
    <section className={`cf-state-card ${paid ? 'cf-state-paid' : ''}`} aria-live="polite">
      {paid ? <CheckCircle2 size={58}/> : checking ? <LoaderCircle className="cf-spin" size={48}/> : <TriangleAlert size={48}/>}
      <h2>{paid ? 'Payment successful' : checking ? 'Checking your payment' : waiting ? 'Payment awaiting confirmation' : error ? 'Unable to verify payment' : 'Payment not completed'}</h2>
      {paid ? <p>Your payment of <strong>{money(result.amount)}</strong> has been confirmed.</p> : checking ? <p>Please wait while we confirm the payment with Cashfree. Keep this page open.</p> : <p>{waiting ? 'Your payment has not been confirmed yet. If money was debited, check the status again before making another payment.' : 'Your order is not marked as paid. Your cart is still available.'}</p>}
      {orderId && <div className="cf-order-reference"><span>Order reference</span><strong>{orderId}</strong></div>}
      {error && <p className="cf-status-error" role="alert">{error}</p>}
      {!paid && !checking && <button className="cf-primary" type="button" onClick={() => setRefresh(value => value + 1)}>Check payment status</button>}
      {paid ? <Link className="cf-primary" to="/">Continue shopping</Link> : <Link className="cf-status-back" to="/checkout">Back to checkout</Link>}
      <small><ShieldCheck size={15}/>{result ? 'Payment status verified by the server' : 'Secure payments with Cashfree'}</small>
    </section>
  </main>;
}
