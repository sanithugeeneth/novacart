import {test, before, after} from 'node:test';
import {strict as assert} from 'node:assert';
import {webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {JSDOM, VirtualConsole, CookieJar} from 'jsdom';
import {sellerFixture} from './seller-fixture.js';

let f;
const files={};
const initialCart=[{id:'alpha-product',variantId:'alpha-variant',qty:2}];
before(async()=>{
  f=await sellerFixture({env:{TAX_RATES_JSON:'{"LK":0.10,"CA":0.20}', SHIPPING_ZONES_JSON:'{"LK":{"standard":3},"CA":{"standard":10,"express":19}}'}});
  for(const file of ['index.html','orders.html','app.js','orders.js','checkout-state.js']){
    files[file]=await readFile(new URL('../'+file,import.meta.url),'utf8');
  }
});
after(async()=>f?.close());

async function until(check){
  for(let n=0;n<600;n++){if(check())return;await delay(10);}
  throw new Error('Timed out waiting for checkout UI.');
}
function browser(t){
  const jar=new CookieJar();
  let storage={nc_cart:JSON.stringify(initialCart)};
  const errors=[];
  t.after(()=>assert.deepEqual(errors,[]));
  return async function page(path='/',intercept){
    const orders=path.startsWith('/orders.html');
    const log=new VirtualConsole();
    log.on('jsdomError',e=>{if(!e.message.includes('Not implemented: navigation'))errors.push(e.message);});
    const dom=new JSDOM(files[orders?'orders.html':'index.html'],{url:f.base+path,cookieJar:jar,runScripts:'outside-only',virtualConsole:log});
    const w=dom.window,$=selector=>w.document.querySelector(selector);
    t.after(()=>w.close());
    Object.defineProperty(w,'crypto',{value:webcrypto});
    w.TextEncoder=TextEncoder;
    w.AbortController=AbortController;
    Object.assign(w.localStorage,storage);
    w.fetch=async(url,options={})=>{
      const run=async()=>{
        const response=await fetch(f.base+url,{...options,headers:{...options.headers,cookie:jar.getCookieStringSync(f.base)}});
        for(const cookie of response.headers.getSetCookie())jar.setCookieSync(cookie,f.base);
        return response;
      };
      return intercept?intercept(url,options,run):run();
    };
    w.eval(files['checkout-state.js']);
    if(orders)w.eval(files['orders.js']);
    else{
      w.eval(files['app.js'].replace(';load();',';window.storeReady=load();'));
      await w.storeReady;
      assert.ok($('.product-card'),$('#toast').textContent||$('#products').textContent);
    }
    return {w,$,save(){storage={...w.localStorage};},async fill(method='stripe'){
      await $('#checkoutBtn').onclick();
      $('#emailInput').value='guest@local.test';
      $('#addressName').value='Guest Buyer';
      $('#phoneInput').value='+94770000000';
      $('#addressLine1').value='50 Sample Lane';
      $('#addressCity').value='Colombo';
      $('#addressPostal').value='00100';
      $('input[name=payment][value='+method+']').click();
    }};
  };
}

test('country and delivery controls use the latest authoritative quote; a stale price requires a new review',async t=>{
  const page=browser(t);
  let sent=0,hold;
  const {$,fill}=await page('/',async(url,opts,run)=>{
    if(url==='/api/checkout')sent++;
    if(url==='/api/checkout/quote'&&JSON.parse(opts.body).shippingAddress.country==='Canada'&&JSON.parse(opts.body).delivery==='standard'){
      await new Promise(resolve=>hold=resolve);
    }
    return run();
  });
  await fill('cod');
  assert.match($('#checkoutSummary').textContent,/Blue/);
  assert.equal($('#reviewTotal').textContent,'$69.00');
  $('#addressCountry').value='Canada';
  const older=$('#addressCountry').onchange();
  assert.equal($('#payBtn').disabled,true);
  $('input[name=delivery][value=express]').click();
  await until(()=>!$('#payBtn').disabled);
  hold();
  await older;
  assert.equal($('#reviewTotal').textContent,'$91.00');
  assert.equal($('#expressShippingLabel').textContent,'$19.00');
  $('#addressCountry').value='Sri Lanka';
  $('input[name=delivery][value=standard]').click();
  await until(()=>!$('#payBtn').disabled);
  await f.pool.query("update product_variants set price=32 where id='alpha-variant'");
  await $('#payBtn').onclick();
  assert.equal(sent,1);
  assert.match($('#checkoutStatus').textContent,/Review the new total/);
  assert.equal($('#reviewTotal').textContent,'$73.40');
  assert.equal($('#payBtn').disabled,false);
  await f.pool.query("update product_variants set price=30 where id='alpha-variant'");
});

test('lost COD response replays the same key after reload, then allows another intentional purchase',async t=>{
  const page=browser(t);
  const keys=[];
  let lost=true;
  const intercept=async(url,opts,run)=>{
    if(url==='/api/orders')return new Response('{}',{status:503});
    if(url==='/api/checkout'){
      keys.push(opts.headers['Idempotency-Key']);
      const r=await run();
      if(lost){lost=false;await r.text();throw new Error('Lost after commit');}
      return r;
    }
    return run();
  };
  let p=await page('/',intercept);
  await p.fill('cod');
  await p.$('#payBtn').onclick();
  assert.match(p.$('#checkoutStatus').textContent,/retry/);
  assert.doesNotMatch(JSON.stringify({...p.w.localStorage}),/Sample Lane|guest@local/);
  p.save();
  p=await page('/',intercept);
  await p.fill('cod');
  await p.$('#payBtn').onclick();
  assert.equal(keys.length,2);
  assert.equal(keys[0],keys[1]);
  assert.equal(JSON.parse(p.w.localStorage.nc_cart).length,0);
  p.w.localStorage.nc_cart=JSON.stringify(initialCart);
  p.save();
  p=await page('/',intercept);
  await p.fill('cod');
  await p.$('#payBtn').onclick();
  assert.notEqual(keys[2],keys[0]);
  assert.equal((await f.pool.query("select id from orders where payment_method='cod'")).rows.length,2);
});

test('guest order is visible after a delayed Stripe webhook and only purchased quantities are removed once',async t=>{
  const page=browser(t);
  let id;
  const shop=await page('/',async(url,opts,run)=>{
    const r=await run();
    if(url==='/api/checkout')id=(await r.clone().json()).id;
    return r;
  });
  await shop.fill();
  await shop.$('#payBtn').onclick();
  assert.ok(id);
  const extras=[{id:'alpha-product',variantId:'alpha-variant',qty:1},{id:'alpha-product',qty:2}];
  const duringPayment=[{...extras[0],qty:3},extras[1]];
  shop.w.localStorage.nc_cart=JSON.stringify(duringPayment);
  shop.save();
  const path='/orders.html?success=1&order='+id;
  const p=await page(path);
  await until(()=>p.$('[data-track]')?.textContent==='Refresh tracking');
  assert.equal(p.$('#hello').textContent,'Guest orders');
  assert.equal(p.$('[data-cancel],[data-return]'),null);
  assert.match(p.$('.order-actions a').href,/invoice$/);
  assert.deepEqual(JSON.parse(p.w.localStorage.nc_cart),duringPayment);
  assert.equal((await f.pay(id)).status,200);
  await until(()=>p.$('[data-payment-status]').textContent==='Paid');
  assert.deepEqual(JSON.parse(p.w.localStorage.nc_cart),extras);
  p.save();
  const again=await page(path);
  await until(()=>again.$('[data-track]')?.textContent==='Refresh tracking');
  assert.deepEqual(JSON.parse(again.w.localStorage.nc_cart),extras);
});

test('a missing guest session shows helpful instructions instead of order information',async t=>{
  const p=await browser(t)('/orders.html?order=invalid');
  await until(()=>p.$('#orders a[href="/login.html"]'));
  assert.match(p.$('#orders').textContent,/browser you used/);
  assert.equal(p.$('[data-order]'),null);
});
