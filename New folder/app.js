const $=s=>document.querySelector(s);const $$=s=>[...document.querySelectorAll(s)];
const state={products:[],filtered:[],details:{},cart:JSON.parse(localStorage.getItem('nc_cart')||'[]'),wishlist:JSON.parse(localStorage.getItem('nc_wishlist')||'[]'),category:'all',sort:'featured',query:'',page:0,total:0,pageSize:12,categories:[],loading:false,error:'',requestId:0,grid:true,coupon:null,customer:null,csrf:'',currency:'USD',storeConfig:{shipping:{standard:5.99,freeThreshold:75,express:12.99},taxRate:0}};
const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:state.currency}).format(Number(n||0));
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cartLineProduct=(i)=>{const d=state.details[i.id];const v=i.variantId&&d?.variants?.find(x=>x.id===i.variantId);return {p:d||state.products.find(x=>x.id===i.id),v};};
const linePrice=i=>{const {p,v}=cartLineProduct(i);return Number(v?.price??p?.price??0)};
async function getCsrf(){if(state.csrf)return state.csrf;try{const r=await fetch('/api/auth/csrf');const j=await r.json();if(r.ok){state.csrf=j.csrfToken;return state.csrf}}catch{}return ''}
const save=()=>{localStorage.setItem('nc_cart',JSON.stringify(state.cart));localStorage.setItem('nc_wishlist',JSON.stringify(state.wishlist));};
function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.add('show');clearTimeout(window.__toast);window.__toast=setTimeout(()=>t.classList.remove('show'),2400)}
async function load(){try{
 const [cfg,categories]=await Promise.all([fetch('/api/store-config'),fetch('/api/categories')]);
 if(!cfg.ok||!categories.ok)throw new Error('Store configuration is unavailable.');
 const c=await cfg.json();state.categories=(await categories.json()).categories||[];
 state.storeConfig={...state.storeConfig,...c,shipping:{...state.storeConfig.shipping,...(c.shipping||{})}};state.currency=c.currency||'USD';
 if(c.cardPayments===false){
   const card=$('input[name="payment"][value="stripe"]');
   card.disabled=true;
   card.closest('label').style.display='none';
   $('input[name="payment"][value="cod"]').click();
   $('#paymentNote').textContent='Pay the courier when you receive your package.';
 }
 await reconcileCart();
 await Promise.all([...new Set([...state.cart.map(x=>x.id),...state.wishlist])].map(loadDetail));
 const initialParams=new URLSearchParams(location.search);if(initialParams.get('sort')==='new'){state.sort='new';$('#sortFilter').value='new';}if(initialParams.get('q')){state.query=initialParams.get('q');$('#searchInput').value=state.query;}if(initialParams.get('cat'))state.category=initialParams.get('cat').toLowerCase();buildCategories();await apply();renderDeals();renderCart();renderWishlist();updateCounts();
 const params=new URLSearchParams(location.search);if(params.get('checkout')==='1')setTimeout(openCheckout,250);else if(params.get('drawer')==='cart')openDrawer();else if(params.get('drawer')==='wishlist')openWishlist();
 }catch(e){toast(e.message||'Could not load the store.');}}
function cacheProducts(products){const cached=new Map(state.products.map(p=>[p.id,p]));products.forEach(p=>cached.set(p.id,p));state.products=[...cached.values()];}
async function loadDetail(id){const r=await fetch('/api/products/'+encodeURIComponent(id));if(r.ok){const p=(await r.json()).product;state.details[p.id]=p;cacheProducts([p]);}}

function buildCategories(){const cats=['All',...state.categories];$('#categoryPills').innerHTML=cats.map(c=>`<button class="cat-pill ${c.toLowerCase()===state.category?'active':''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');$$('.cat-pill').forEach(b=>b.onclick=()=>{state.category=b.dataset.cat.toLowerCase();apply()});}
async function apply(append=false){
 clearTimeout(state.searchTimer);
 if(append&&(state.loading||state.filtered.length>=state.total))return;
 state.controller?.abort();const controller=state.controller=new AbortController();
 const requestId=++state.requestId,page=append?state.page+1:1;
 if(!append){state.page=0;state.filtered=[];state.total=0;}
 state.loading=true;state.error='';renderProducts();
 const params=new URLSearchParams({q:state.query.trim(),cat:state.category,sort:state.sort,page:String(page),limit:String(state.pageSize)});
 try{
  const r=await fetch('/api/products?'+params,{signal:controller.signal}),j=await r.json();
  if(!r.ok)throw new Error(j.error||'Products could not be loaded.');
  if(requestId!==state.requestId)return;
  const products=j.products||[];cacheProducts(products);
  state.filtered=append?[...new Map([...state.filtered,...products].map(p=>[p.id,p])).values()]:products;
  state.page=j.pagination.page;state.total=j.pagination.total;
 }catch(e){if(requestId===state.requestId&&e.name!=='AbortError'){state.error=e.message||'Products could not be loaded.';toast(state.error);}}
 finally{if(requestId===state.requestId){state.loading=false;renderProducts();$$('.cat-pill').forEach(b=>b.classList.toggle('active',b.dataset.cat.toLowerCase()===state.category));}}
}
function queueSearch(){
 state.query=$('#searchInput').value;clearTimeout(state.searchTimer);state.controller?.abort();state.requestId++;
 state.page=0;state.filtered=[];state.total=0;state.loading=true;state.error='';renderProducts();
 state.searchTimer=setTimeout(()=>apply(),250);
}
function stars(r){return `<span class="stars" aria-hidden="true">★</span> <span class="rating-num">${Number(r||0).toFixed(1)}</span>`}
const heartIcon='<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/></svg>';
function productCard(p){
 const fav=state.wishlist.includes(p.id),pct=Number(p.oldPrice)>Number(p.price)?Math.round((1-p.price/p.oldPrice)*100):0,url='/product.html?id='+encodeURIComponent(p.id);
 return `<article class="product-card" data-id="${esc(p.id)}"><button class="fav ${fav?'active':''}" data-fav="${esc(p.id)}" aria-label="${fav?'Remove from':'Save to'} favourites: ${esc(p.title)}" aria-pressed="${fav}">${heartIcon}</button><a class="product-media" href="${url}" aria-label="View ${esc(p.title)}"><img src="${esc(p.image)}" alt="${esc(p.title)}" loading="lazy" width="400" height="400">${p.badge||pct?`<span class="badge">${esc(p.badge||`${pct}% OFF`)}</span>`:''}${Number(p.stock)===0?'<span class="stock-badge">Out of stock</span>':''}<span class="quick-view">Discover this find ↗</span></a><div class="product-info"><span class="product-cat">${esc(p.cat)}</span><h3><a href="${url}">${esc(p.title)}</a></h3>${Number(p.reviews)>0?`<div class="rating" aria-label="Rated ${Number(p.rating||0).toFixed(1)} out of 5, ${Number(p.reviews||0)} reviews">${stars(p.rating)} <span>(${Number(p.reviews||0).toLocaleString()})</span></div>`:`<div class="rating no-reviews">No reviews yet</div>`}<div class="price-row"><strong>${money(p.price)}</strong>${pct?`<del>${money(p.oldPrice)}</del>`:''}<button class="add-btn" data-add="${esc(p.id)}" aria-label="Add ${esc(p.title)} to bag" ${Number(p.stock)===0?'disabled':''}>+</button></div></div></article>`;
}
function renderProducts(){
 const grid=$('#products');grid.classList.toggle('list-view',!state.grid);
 grid.innerHTML=state.filtered.map(productCard).join('')||(state.loading?Array.from({length:4},()=>'<div class="skeleton" aria-hidden="true"></div>').join(''):`<div class="empty-state"><h3>${state.error?'A little pause in browsing.':'Nothing here just yet.'}</h3><p>${state.error?'Please try again to load your finds.':'Try another search or explore a different category.'}</p></div>`);
 const more=$('#loadMore');more.style.display=state.loading||state.error||state.filtered.length<state.total?'block':'none';more.disabled=state.loading;more.textContent=state.loading?'Finding more…':state.error?'Try again':'Discover more ↓';
 grid.setAttribute('aria-busy',String(state.loading));
 const count=$('#catalogCount');if(count)count.textContent=state.loading?'Finding your favourites…':`${state.filtered.length} of ${state.total} finds`;
 $('#viewGrid').setAttribute('aria-pressed',String(state.grid));$('#viewList').setAttribute('aria-pressed',String(!state.grid));
 $$('#products [data-add]').forEach(b=>b.onclick=e=>{e.stopPropagation();addCart(b.dataset.add,1,null,b)});
 $$('#products [data-fav]').forEach(b=>b.onclick=e=>{e.stopPropagation();toggleFav(b.dataset.fav)});
 $$('.category-nav [data-cat]').forEach(a=>a.classList.toggle('active',a.dataset.cat.toLowerCase()===state.category));
}
function renderDeals(){
 const ds=[...state.products].filter(p=>Number(p.oldPrice)>Number(p.price)).sort((a,b)=>(b.oldPrice-b.price)-(a.oldPrice-a.price)).slice(0,4);
 $('#deals').hidden=!ds.length;
 $('#dealGrid').innerHTML=ds.map(p=>`<article class="deal-card"><div><span class="kicker">${Math.round((1-p.price/p.oldPrice)*100)}% LESS, MORE TO LOVE</span><h3><a href="/product.html?id=${encodeURIComponent(p.id)}">${esc(p.title)}</a></h3><div class="deal-price"><strong>${money(p.price)}</strong><del>${money(p.oldPrice)}</del></div><button class="add-btn large" data-add="${esc(p.id)}" aria-label="Add ${esc(p.title)} to bag">Add to bag +</button></div><img src="${esc(p.image)}" alt="${esc(p.title)}" loading="lazy"></article>`).join('');
 $$('#dealGrid [data-add]').forEach(b=>b.onclick=()=>addCart(b.dataset.add,1,null,b));
}
function renderAll(){apply();renderDeals();renderCart();renderWishlist()}
function addCart(id,qty=1,variantId=null,source=null){const previous=state.cart.reduce((s,i)=>s+i.qty,0);const key=variantId||id;const item=state.cart.find(x=>(x.variantId||x.id)===key);if(item)item.qty=Math.min(20,item.qty+qty);else state.cart.push({id,variantId,qty:Math.min(20,qty)});save();updateCounts();renderCart();toast('A good find. Added to your bag.');if(state.cart.reduce((s,i)=>s+i.qty,0)>previous)document.dispatchEvent(new CustomEvent('novacart:cart-added',{detail:{source}}))}
function removeCart(key){state.cart=state.cart.filter(x=>(x.variantId||x.id)!==key);save();updateCounts();renderCart()}
function changeQty(key,d){const x=state.cart.find(i=>(i.variantId||i.id)===key);if(!x)return;x.qty+=d;if(x.qty<1)removeCart(key);else{x.qty=Math.min(20,x.qty);save();renderCart();updateCounts()}}
function cartTotal(){return state.cart.reduce((s,i)=>s+linePrice(i)*i.qty,0)}
function renderCart(){const box=$('#cartItems');if(!state.cart.length){box.innerHTML=`<div class="empty-cart"><div aria-hidden="true">✳</div><h3>Your bag is waiting</h3><p>Discover something you’ll love.</p><a href="#shop" class="primary-btn" onclick="closeDrawer()">Start shopping →</a></div>`}else box.innerHTML=state.cart.map(i=>{const {p,v}=cartLineProduct(i);if(!p)return '';const price=linePrice(i);const label=v?.title?`${p.title} · ${v.title}`:p.title;const key=v?.id||p.id;return `<div class="cart-line"><img src="${esc(v?.image||p.image)}" alt="${esc(label)}" loading="lazy"><div><span>${esc(p.cat)}</span><h4>${esc(label)}</h4><strong>${money(price)}</strong><div class="qty"><button data-q="${esc(key)}" data-d="-1" aria-label="Decrease quantity">−</button><b>${i.qty}</b><button data-q="${esc(key)}" data-d="1" aria-label="Increase quantity">+</button><button class="remove" data-r="${esc(key)}">Remove</button></div></div></div>`}).join('');$('#subtotal').textContent=money(cartTotal());$$('#cartItems [data-q]').forEach(b=>b.onclick=()=>changeQty(b.dataset.q,Number(b.dataset.d)));$$('#cartItems [data-r]').forEach(b=>b.onclick=()=>removeCart(b.dataset.r))}
function updateCounts(){$('#cartCount').textContent=state.cart.reduce((s,i)=>s+i.qty,0);$('#wishlistCount').textContent=state.wishlist.length}
async function toggleFav(id){const i=state.wishlist.indexOf(id);const adding=i===-1;if(adding)state.wishlist.push(id);else state.wishlist.splice(i,1);save();updateCounts();renderProducts();renderWishlist();document.dispatchEvent(new CustomEvent('novacart:wishlist-changed',{detail:{added:adding,source:[...document.querySelectorAll('[data-fav]')].find(b=>b.dataset.fav===id)}}));try{const me=await fetch('/api/auth/me');if(me.ok){const csrf=await getCsrf();await fetch(`/api/wishlist/${encodeURIComponent(id)}`,{method:adding?'PUT':'DELETE',headers:{'x-csrf-token':csrf}})}}catch{}}
function renderWishlist(){const box=$('#wishlistItems');if(!state.wishlist.length){box.innerHTML='<div class="empty-cart"><div>♡</div><h3>Nothing saved yet</h3><p>Tap the heart on anything you like.</p></div>';return}box.innerHTML=state.wishlist.map(id=>{const p=state.details[id]||state.products.find(x=>x.id===id);return p?`<div class="cart-line"><img src="${esc(p.image)}" alt="${esc(p.title)}"><div><span>${esc(p.cat)}</span><h4>${esc(p.title)}</h4><strong>${money(p.price)}</strong><button class="mini-action" data-add="${esc(p.id)}">Add to cart</button></div></div>`:''}).join('');$$('#wishlistItems [data-add]').forEach(b=>b.onclick=()=>addCart(b.dataset.add,1,null,b))}
function openDrawer(){hideAllOverlays();$('#cartDrawer').classList.add('open');$('#backdrop').classList.add('show')};function openWishlist(){hideAllOverlays();$('#wishlistDrawer').classList.add('open');$('#backdrop').classList.add('show')};function closeDrawer(){hideAllOverlays()};function hideAllOverlays(){$$('.drawer').forEach(x=>x.classList.remove('open'));$('#backdrop').classList.remove('show');$$('.modal').forEach(x=>x.classList.remove('show'))}window.closeDrawer=closeDrawer;
function openProduct(id){if(!id)return;location.href='/product.html?id='+encodeURIComponent(id)}
async function loadCustomer(){
  const me=await fetch('/api/auth/me',{cache:'no-store'});
  if(me.status===401)return;
  if(!me.ok)throw new Error('Could not check your session. Try again.');
  const {user}=await me.json();
  const [profile,csrf]=await Promise.all([fetch('/api/customer'),fetch('/api/auth/csrf')]);
  if(!profile.ok||!csrf.ok)throw new Error('Could not load your account. Sign in again to continue.');
  state.customer={...user,...(await profile.json()).customer};
  state.csrf=(await csrf.json()).csrfToken;
}
function fillAddress(a){
  $('#addressName').value=a?.fullName||state.customer?.name||'';
  $('#addressLine1').value=a?.line1||'';
  $('#addressLine2').value=a?.line2||'';
  $('#addressCity').value=a?.city||'';
  $('#addressPostal').value=a?.postalCode||'';
  const code=(a?.country||'Sri Lanka').toUpperCase();
  const country=({LK:'SRI LANKA',US:'UNITED STATES',GB:'UNITED KINGDOM',AU:'AUSTRALIA',CA:'CANADA'})[code]||code;
  $('#addressCountry').value=$$('#addressCountry option').find(o=>o.value.toUpperCase()===country)?.value||'';
}
function renderSavedAddresses(){const box=$('#savedAddresses');const list=state.customer?.addresses||[];box.innerHTML=list.length?list.map((a,i)=>`<button type="button" class="saved-address ${i===0?'selected':''}" data-addr="${i}"><b>${esc(a.label||'Address '+(i+1))}</b><span>${esc(a.fullName)} · ${esc(a.line1)}, ${esc(a.city)} ${esc(a.postalCode)}</span></button>`).join(''):'<div class="no-saved-address">No saved addresses yet. Add one below and save it for next time.</div>';$$('.saved-address').forEach(b=>b.onclick=()=>{$$('.saved-address').forEach(x=>x.classList.remove('selected'));b.classList.add('selected');fillAddress(list[Number(b.dataset.addr)]);refreshQuote()})}
function quoteInput(){
  return {
    items:state.cart,
    delivery:$('input[name="delivery"]:checked')?.value||'standard',
    shippingAddress:{country:$('#addressCountry').value},
    coupon:state.coupon
  };
}
const checkoutMessage=message=>{$('#checkoutStatus').textContent=message;};
const quoteMatches=()=>state.quote&&state.quotedInput===JSON.stringify(quoteInput());
const reviewFields={subtotal:'#reviewSubtotal',discount:'#reviewDiscount',shipping:'#reviewShipping',tax:'#reviewTax',total:'#reviewTotal'};
function reviewQuote(quote){
  for(const [field,selector] of Object.entries(reviewFields)){
    $(selector).textContent=!quote?'—':field==='shipping'&&Number(quote.shipping)===0?'FREE':(field==='discount'?'−':'')+money(quote[field]);
  }
  const qty=state.cart.reduce((s,i)=>s+i.qty,0);
  $('#reviewItemCount').textContent=qty+' item'+(qty===1?'':'s');
  for(const method of ['standard','express']){
    $('#'+method+'ShippingLabel').textContent=quoteInput().delivery===method?$('#reviewShipping').textContent:'Select for price';
  }
  const lines=quote?.items||state.cart;
  $('#checkoutSummary').innerHTML=lines.map(i=>{
    const {p,v}=cartLineProduct({...i,id:i.productId||i.id});
    const title=i.title||(v?.title?p?.title+' · '+v.title:p?.title)||'Unavailable item';
    const price=i.unitPrice!=null?money(Number(i.unitPrice)*i.qty):'';
    return '<div class="checkout-row"><span><b>'+Number(i.qty)+'×</b> '+esc(title)+'</span><strong>'+esc(price)+'</strong></div>';
  }).join('');
}
async function refreshQuote(notice=''){
  const input=JSON.stringify(quoteInput());
  const seq=state.quoteSeq=(state.quoteSeq||0)+1;
  state.quote=null;
  $('#payBtn').disabled=true;
  $('#retryQuote').hidden=true;
  $('#resumeCheckout').hidden=true;
  $('#couponNote').textContent=state.coupon?'Checking discount…':'Enter an active store coupon for an eligible discount.';
  reviewQuote(null);
  checkoutMessage('Checking delivery and tax…');
  try {
    const r=await fetch('/api/checkout/quote',{method:'POST',headers:{'content-type':'application/json'},body:input});
    const quote=await r.json();
    if(seq!==state.quoteSeq)return;
    if(!r.ok)throw new Error(quote.error||'Could not calculate your total.');
    if(!quote.quoteId||!quote.currency||Object.keys(reviewFields).some(k=>quote[k]==null||!Number.isFinite(Number(quote[k])))){
      throw new Error('Could not confirm the latest price.');
    }
    state.currency=quote.currency.toUpperCase();
    reviewQuote(quote);
    state.quote=quote;
    state.quotedInput=input;
    if(state.coupon)$('#couponNote').textContent=state.coupon+' applied. You saved '+money(quote.discount)+'.';
    checkoutMessage(notice);
    $('#payBtn').disabled=!!state.submitting;
  }catch(error){
    if(seq!==state.quoteSeq)return;
    if(state.coupon)$('#couponNote').textContent='Check the code or clear it and tap Apply.';
    checkoutMessage(error.message||'Could not calculate your total. Please retry.');
    $('#retryQuote').hidden=false;
    $('#resumeCheckout').hidden=!window.checkoutState?.pending();
  }
}
async function openCheckout(){
  if(state.submitting)return;
  if(!state.cart.length){toast('Your bag is waiting');return;}
  hideAllOverlays();
  state.customer=null;
  state.csrf='';
  try{await loadCustomer();}catch(error){toast(error.message);return;}
  $('#emailInput').value=state.customer?.email||'';
  $('#phoneInput').value=state.customer?.phone||'';
  fillAddress(state.customer?.addresses?.[0]);
  renderSavedAddresses();
  $('#saveAddressBtn').hidden=!state.customer;
  $('#checkoutIntro').textContent=state.customer?'Your delivery, your payment, all in one place.':'Guest checkout. Use this browser to track your order and view the invoice.';
  state.coupon=null;
  $('#couponInput').value='';
  $('#checkoutModal').classList.add('show');
  await refreshQuote();
}
async function saveCurrentAddress(){const a={id:'a-'+Date.now(),label:'Home',fullName:$('#addressName').value.trim(),line1:$('#addressLine1').value.trim(),line2:$('#addressLine2').value.trim(),city:$('#addressCity').value.trim(),postalCode:$('#addressPostal').value.trim(),country:$('#addressCountry').value};if(!a.fullName||!a.line1||!a.city||!a.postalCode){toast('Complete the address before saving');return}if(!state.customer){toast('Sign in first to save an address');return}const existing=(state.customer?.addresses||[]).filter(x=>!(x.line1===a.line1&&x.postalCode===a.postalCode));existing.unshift(a);if(!state.csrf){const cr=await fetch('/api/auth/csrf');if(cr.ok){state.csrf=(await cr.json()).csrfToken}}const r=await fetch('/api/customer',{method:'POST',headers:{'content-type':'application/json','x-csrf-token':state.csrf},body:JSON.stringify({name:a.fullName,phone:$('#phoneInput').value.trim(),addresses:existing})});const j=await r.json();if(r.ok){const fresh=await fetch('/api/customer');state.customer=(await fresh.json()).customer;renderSavedAddresses();toast('Address saved securely')}else toast(j.error||'Could not save address')}
function setSubmitting(busy){
  state.submitting=busy;
  $('#payBtn').disabled=busy||!quoteMatches();
  $('#payBtn').textContent=busy?'Checking your order…':'Place order securely →';
  $$('#checkoutModal input,#checkoutModal select,#checkoutModal button:not(#payBtn)').forEach(el=>el.disabled=busy||
    (el.name==='payment'&&el.value==='stripe'&&state.storeConfig.cardPayments===false));
}
async function checkout(resumeOnly=false){
  if(state.submitting)return;
  if(!resumeOnly&&!quoteMatches())return refreshQuote('Please review your updated total.');
  const email=$('#emailInput').value.trim();
  if(!email||!$('#emailInput').checkValidity())return checkoutMessage('Enter a valid email.');
  const address={fullName:$('#addressName').value.trim(),line1:$('#addressLine1').value.trim(),
    line2:$('#addressLine2').value.trim(),city:$('#addressCity').value.trim(),
    postalCode:$('#addressPostal').value.trim(),country:$('#addressCountry').value};
  if(!address.fullName||!address.line1||!address.city||!address.postalCode||!address.country){
    return checkoutMessage('Complete your shipping address.');
  }
  const paymentMethod=$('input[name="payment"]:checked')?.value||'stripe';
  const body={...quoteInput(),email,phone:$('#phoneInput').value.trim(),customerName:address.fullName,
    shippingAddress:address,paymentMethod};
  const attempts=window.checkoutState;
  setSubmitting(true);
  let submitted=false,navigating=false;
  try{
    const key=await attempts.fingerprint(state.customer?.id||'guest',body);
    const previous=attempts.read(key);
    if(resumeOnly&&!previous){
      return checkoutMessage('No matching checkout. Use the same contact details, delivery, payment method and coupon.');
    }
    const attempt=previous||attempts.begin(key,body,state.quote);
    submitted=true;
    const response=await fetch('/api/checkout',{
      method:'POST',
      headers:{'content-type':'application/json','Idempotency-Key':attempt.id,...(state.csrf?{'x-csrf-token':state.csrf}:{})},
      body:JSON.stringify({...body,quoteId:attempt.quoteId})
    });
    const result=await response.json();
    if(response.status===409){
      if(result.code==='PAYMENT_CHECK'){
        return checkoutMessage('Payment is still being checked. Check Orders or retry without changing your details.');
      }
      attempts.forget(key,attempt);
      const note=result.code==='CHECKOUT_CLOSED'?'Previous checkout closed. Review the total before starting a new order.':
        result.code==='INTENT_CONFLICT'?'This checkout has changed. Check Orders before placing a new order.':
          'Prices or availability changed. Review the new total before placing the order.';
      await refreshQuote(note);
      return;
    }
    if(response.status===401||response.status===403){
      return checkoutMessage('Your session changed. Sign in again or reopen checkout to continue.');
    }
    if(!response.ok){
      if(response.status===400||response.status===422)attempts.forget(key,attempt);
      return checkoutMessage(result.error||'Could not confirm your order. Check Orders or retry with the same details.');
    }
    const orderId=result.orderId||result.id;
    if(!orderId)throw new Error('Missing order confirmation');
    if(result.mode==='stripe'){
      attempts.associate(key,attempt,orderId);
      navigating=true;
      location.href=result.url||'/orders.html?success=1&order='+encodeURIComponent(orderId);
      return;
    }
    if(paymentMethod!=='cod'||!result.orderId)throw new Error('Unknown order status');
    attempts.consume(key,attempt);
    state.cart=attempts.cart();
    updateCounts();
    renderCart();
    hideAllOverlays();
    toast('Order '+orderId+' created');
    navigating=true;
    location.href='/orders.html?order='+encodeURIComponent(orderId);
  }catch{
    checkoutMessage(submitted?'Could not confirm your order. Check Orders or retry with the same details.':
      'Checkout needs secure browser storage. Please allow site data and reload the page.');
  }finally{
    if(!navigating)setSubmitting(false);
  }
}
function applyCoupon(){
  state.coupon=$('#couponInput').value.trim().toUpperCase()||null;
  return refreshQuote();
}
$('#addressCountry').onchange=()=>refreshQuote();
$('#resumeCheckout').onclick=()=>checkout(true);
$('#retryQuote').onclick=()=>refreshQuote();
$('#couponInput').oninput=()=>{
  if(state.coupon&&$('#couponInput').value.trim().toUpperCase()!==state.coupon){
    state.coupon=null;
    refreshQuote();
  }
};
async function reconcileCart(){
  const attempts=window.checkoutState;
  if(!attempts?.pending())return;
  try{
    const res=await fetch('/api/orders',{cache:'no-store'});
    if(res.ok){
      attempts.reconcile((await res.json()).orders);
      state.cart=attempts.cart();
    }
  }catch{ /* Keep the attempt so a later retry can still find the order. */ }
}
window.addEventListener('pageshow',async event=>{
  if(!event.persisted)return;
  hideAllOverlays();
  setSubmitting(false);
  await reconcileCart();
  state.cart=window.checkoutState.cart();
  renderCart();
  updateCounts();
});
function search(){state.query=$('#searchInput').value;apply();document.querySelector('#shop').scrollIntoView({behavior:document.documentElement.classList.contains('nc-motion-off')?'instant':'smooth'});}
$('#searchInput').addEventListener('input',queueSearch);$('#searchInput').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();search();}});$('#searchButton').onclick=search;$('#sortFilter').onchange=e=>{state.sort=e.target.value;apply()};$('#loadMore').onclick=()=>apply(state.page>0);$('#viewGrid').onclick=()=>{state.grid=true;$('#viewGrid').classList.add('active');$('#viewList').classList.remove('active');renderProducts()};$('#viewList').onclick=()=>{state.grid=false;$('#viewList').classList.add('active');$('#viewGrid').classList.remove('active');renderProducts()};$('#cartOpen').onclick=openDrawer;$('#wishlistOpen').onclick=openWishlist;$('#closeCart').onclick=closeDrawer;$('#closeWishlist').onclick=closeDrawer;$('#backdrop').onclick=closeDrawer;$('#productClose').onclick=closeDrawer;$('#checkoutClose').onclick=closeDrawer;$('#checkoutBtn').onclick=openCheckout;$('#payBtn').onclick=()=>checkout();$('#saveAddressBtn').onclick=saveCurrentAddress;$('#couponBtn').onclick=applyCoupon;$$('input[name="delivery"]').forEach(x=>x.onchange=()=>refreshQuote());$$('input[name="payment"]').forEach(x=>x.onchange=()=>$$('.payment-card').forEach(c=>c.classList.toggle('active',c.querySelector('input').checked)));$('#newsletterForm').onsubmit=async e=>{e.preventDefault();const email=$('#newsletterEmail').value.trim();try{const r=await fetch('/api/newsletter',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Could not subscribe.');toast('Welcome to NovaCart ✦');e.target.reset()}catch(err){toast(err.message)}};$('#mobileMenuBtn').onclick=()=>{const open=$('#mobileNav').classList.toggle('open');$('#mobileMenuBtn').setAttribute('aria-expanded',String(open));};$('#searchCategory').onclick=()=>{state.category='all';apply();$('#shop').scrollIntoView({behavior:document.documentElement.classList.contains('nc-motion-off')?'instant':'smooth'});};$$('a[data-cat]').forEach(a=>a.onclick=e=>{if(a.dataset.cat==='new'){state.sort='new';state.query='';state.category='all';$('#searchInput').value='';$('#sortFilter').value='new'}else state.category=a.dataset.cat.toLowerCase();$('#mobileNav').classList.remove('open');$('#mobileMenuBtn').setAttribute('aria-expanded','false');document.querySelector('#shop').scrollIntoView({behavior:document.documentElement.classList.contains('nc-motion-off')?'instant':'smooth'});apply()});load();

// V9 customer greeting: surface the signed-in customer without changing checkout behavior.
(async()=>{try{const r=await fetch('/api/auth/me');if(!r.ok)return;const j=await r.json();const name=j.user?.name?.split(' ')[0];if(!name)return;const nav=document.querySelector('.header-actions');if(nav&&!document.querySelector('.customer-greeting')){const g=document.createElement('div');g.className='customer-greeting';const dot=document.createElement('span');dot.className='dot';const text=document.createElement('span');text.textContent='Hi, '+name;g.append(dot,text);nav.prepend(g)}}catch{}})();
