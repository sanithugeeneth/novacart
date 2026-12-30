import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {sellerFixture} from './seller-fixture.js';

let f,admin;
const items=[{id:'platform-product',qty:1}];
const address={fullName:'Jane Client',line1:'Test Road',city:'Colombo',postalCode:'00100',country:'Sri Lanka'};
const body={items,paymentMethod:'cod',email:'guest@local.test',phone:'+94770000000',shippingAddress:address};
const quote=(cart=body,cookie)=>f.api('/api/checkout/quote',{method:'POST',body:cart,cookie});
const read=async id=>(await f.pool.query('select * from orders where id=$1',[id])).rows[0];
const expire=async id=>Object.assign(await f.stripe.checkout.sessions.retrieve(id),{status:'expired'});
const cancel=(id,asAdmin=false)=>f.api((asAdmin?'/api/admin':'/api')+'/orders/'+id+(asAdmin?'':'/cancel'),{
  method:asAdmin?'PATCH':'POST',account:asAdmin?admin:f.accounts.buyer,body:{status:'cancelled'}
});
before(async()=>{
  f=await sellerFixture({env:{SHIPPING_ZONES_JSON:'{"LK":{"standard":9,"express":12}}',TAX_RATES_JSON:'{"Sri Lanka":0.1}',
    ADMIN_EMAIL:'staff@local.test',BUSINESS_ADDRESS:'10 Store Road',SUPPORT_HOURS:'Weekdays',PRIVACY_EMAIL:'private@local.test'}});
  admin=f.accounts.beta;
  await f.pool.query('update users set is_admin=true where id=$1',[admin.id]);
  f.stripe.checkout.sessions.expire=expire;
});
after(async()=>f?.close());

test('contact details and country aliases are taken from configured rates; a changed quote requires consent',async()=>{
  const cfg=(await f.api('/api/store-config')).data;
  assert.equal(cfg.businessAddress,'10 Store Road');assert.equal(cfg.supportHours,'Weekdays');assert.equal(cfg.privacyEmail,'private@local.test');
  const q=await quote();
  assert.equal(q.status,200);assert.equal(q.data.total,25.5);assert.equal(q.data.tax,1.5);
  assert.equal((await quote({...body,shippingAddress:{country:'LK'}})).data.quoteId,q.data.quoteId);
  const headers={'idempotency-key':crypto.randomUUID()};
  const submit=()=>f.api('/api/checkout',{method:'POST',cookie:q.cookie,headers,body:{...body,quoteId:q.data.quoteId,delivery:'express'}});
  const result=await submit();
  assert.equal(result.status,409);assert.equal(result.data.code,'QUOTE_CHANGED');
  assert.equal((await f.pool.query('select count(*)::int n from orders')).rows[0].n,0);
});

test('guest retry creates only one order and only that browser can read invoices and tracking',async()=>{
  const q=await quote(), headers={'idempotency-key':crypto.randomUUID()};
  const submit=(cookie=q.cookie,cart=body)=>f.api('/api/checkout',{method:'POST',cookie,headers,body:{...cart,quoteId:q.data.quoteId}});
  const [a,b]=await Promise.all([submit(),submit()]);
  assert.equal(a.status,200,JSON.stringify(a.data));assert.equal(b.status,200);assert.equal(a.data.orderId,b.data.orderId);
  const id=a.data.orderId,order=await read(id);
  assert.equal(Number(order.total),25.5);assert.equal(order.shipping_address.country,'LK');
  assert.equal((await submit(q.cookie,{...body,phone:'+94770000001'})).status,409);
  const other=(await quote()).cookie;
  assert.equal((await submit(other)).status,409);
  const r=await f.api('/api/orders',{cookie:q.cookie});
  assert.equal(r.status,200);assert.equal(r.data.orders.length,1);assert.equal(r.data.orders[0].guest,true);
  assert.equal(r.data.orders[0].canCancel,false);assert.equal(r.data.orders[0].guest_token_hash,undefined);
  for(const route of ['invoice','shipment']){
    const path='/api/orders/'+id+'/'+route;
    assert.equal((await f.api(path,{cookie:q.cookie})).status,200);
    assert.equal((await f.api(path,{cookie:other})).status,404);
    assert.equal((await f.api(path,{account:f.accounts.buyer})).status,404);
  }
  await f.pool.query("update orders set guest_expires_at=now()-interval '1 hour' where id=$1",[id]);
  assert.equal((await f.api('/api/orders',{cookie:q.cookie})).status,401);
});

test('a card payment winning the expiry race is confirmed once, never released',async()=>{
  const key=crypto.randomUUID(),a=await f.checkout(items,'stripe',key);
  assert.equal(a.status,200);assert.equal((await f.checkout(items,'stripe',key)).data.url,a.data.url);
  const id=a.data.id;
  f.stripe.checkout.sessions.expire=async sid=>{
    Object.assign(await f.stripe.checkout.sessions.retrieve(sid),{payment_status:'paid',status:'complete'});
    throw new Error('Completed while expiring');
  };
  try{
    assert.equal((await cancel(id)).status,409);
    assert.equal((await read(id)).payment_status,'paid');assert.equal((await read(id)).inventory_released,false);
    assert.equal((await f.pay(id)).status,200);
    assert.equal((await f.pool.query("select count(*)::int n from loyalty_ledger where order_id=$1",[id])).rows[0].n,1);
    assert.equal((await cancel(id,true)).status,409);
  } finally {f.stripe.checkout.sessions.expire=expire;}
});

test('provider outage and payments in progress keep stock reserved, even for administrators',async()=>{
  await f.pool.query("insert into coupons(code,percent_off,max_uses) values('CARDONE',10,1)");
  const id=(await f.api('/api/checkout',{method:'POST',account:f.accounts.buyer,headers:{'idempotency-key':crypto.randomUUID()},
    body:{...body,paymentMethod:'stripe',coupon:'CARDONE'}})).data.id;
  const coupon=async()=>(await f.pool.query("select status from coupon_redemptions where order_id=$1",[id])).rows[0].status;
  assert.equal(await coupon(),'reserved');
  const held=await quote({...body,coupon:'CARDONE'});
  assert.equal(held.status,400);
  const sessions=f.stripe.checkout.sessions, retrieve=sessions.retrieve;
  const ps=await retrieve((await read(id)).payment_session_id);
  sessions.retrieve=async()=>{throw new Error('Offline');};
  try{assert.equal((await cancel(id,true)).status,503);}finally{sessions.retrieve=retrieve;}
  ps.status='complete';
  assert.equal((await cancel(id)).status,409);
  assert.equal((await read(id)).inventory_released,false);
  assert.equal(await coupon(),'reserved');
  ps.status='open';
  assert.equal((await cancel(id,true)).status,200);assert.equal(ps.status,'expired');assert.equal(await coupon(),'released');
  assert.equal((await quote({...body,coupon:'CARDONE'})).status,200);
  assert.equal((await read(id)).inventory_released,true);
});

test('last unit retries reuse the existing order; payments after closure never restart fulfilment',async()=>{
  await f.pool.query("update products set stock=1 where id='alpha-product'");
  const cart=[{id:'alpha-product',qty:1}],key=crypto.randomUUID();
  const first=await f.checkout(cart,'stripe',key),id=first.data.id;
  assert.ok(id);assert.equal((await f.checkout(cart,'stripe',key)).data.id,id);
  assert.equal((await cancel(id)).status,200);
  assert.equal((await f.checkout(cart,'stripe',key)).data.code,'CHECKOUT_CLOSED');
  assert.equal((await f.pay(id)).status,200);assert.equal((await f.pay(id)).status,200);
  const order=await read(id);
  assert.equal(order.payment_failure_code,'late_payment');assert.equal(order.status,'cancelled');
  assert.equal(order.payment_status,'paid');assert.equal(order.inventory_released,true);
  assert.equal((await f.pool.query("select stock from products where id='alpha-product'")).rows[0].stock,1);
  assert.equal((await f.pool.query("select status from seller_orders where order_id=$1",[id])).rows[0].status,'cancelled');
  assert.equal((await f.pool.query('select 1 from loyalty_ledger where order_id=$1',[id])).rowCount,0);
  assert.equal((await f.pool.query("select 1 from audit_logs where entity_id=$1 and action='late_payment'",[id])).rowCount,1);
  f.stripe.refunds.create=async p=>({...p,id:'re_late',status:'succeeded',currency:'usd'});
  const result=await f.api('/api/admin/orders/'+id+'/refund',{account:admin,method:'POST',body:{reason:'Late payment'},headers:{'idempotency-key':crypto.randomUUID()}});
  assert.equal(result.status,200,JSON.stringify(result.data));
  assert.equal((await read(id)).status,'refunded');
});
