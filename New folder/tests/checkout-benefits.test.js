import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import Stripe from 'stripe';
import {configureAdmin} from '../services/admin-credentials.js';
import {sellerFixture} from './seller-fixture.js';

let f,buyer,admin;
before(async()=>{
  f=await sellerFixture({env:{FREE_SHIPPING_THRESHOLD:'0',LOYALTY_POINTS_PER_CURRENCY:'2'}});
  buyer=f.accounts.buyer;admin=f.accounts.orphan;
  await f.pool.query('update users set is_admin=true where id=$1',[admin.id]);
});
after(async()=>f?.close());
const one=async(sql,args)=>(await f.pool.query(sql,args)).rows[0];
const points=async()=>Number((await one('select loyalty_points from users where id=$1',[buyer.id])).loyalty_points);
const ledger=async id=>(await f.pool.query('select points from loyalty_ledger where order_id=$1 order by id',[id])).rows.map(r=>r.points);
const cart=[{id:'platform-product',qty:1}]; // 15.00 with free shipping; 30 points when paid.
async function checkout(method='cod',coupon=''){
  const result=await f.api('/api/checkout',{method:'POST',account:buyer,headers:{'idempotency-key':crypto.randomUUID()},
    body:{items:cart,paymentMethod:method,coupon,email:buyer.email,phone:'+94770000000',
      shippingAddress:{fullName:'Test Buyer',line1:'10 Test Road',city:'Colombo',postalCode:'00100',country:'LK'}}});
  assert.equal(result.status,200,JSON.stringify(result.data));
  return result.data.orderId||result.data.id;
}
const cancel=id=>f.api('/api/orders/'+id+'/cancel',{account:buyer,method:'POST',body:{}});
const change=(id,status)=>f.api('/api/admin/orders/'+id,{account:admin,method:'PATCH',body:{status}});
const collect=id=>f.api('/api/admin/orders/'+id+'/confirm-cod',{account:admin,method:'POST',body:{receiptReference:'TEST-COLLECTION'}});
async function oldAward(id){
  // Prior releases awarded points when a COD order was placed.
  await f.pool.query("insert into loyalty_ledger(user_id,points,reason,order_id) values($1,15,'Purchase',$2)",[buyer.id,id]);
  await f.pool.query('update users set loyalty_points=loyalty_points+15 where id=$1',[buyer.id]);
}

test('explicit rotation revokes old sessions, resets and email challenges once, preserving a subsequent login',async()=>{
  const env={ADMIN_EMAIL:'rotation@local.test',ADMIN_PASSWORD:crypto.randomUUID()+'Aa9!'};
  const next={...env,ADMIN_PASSWORD:crypto.randomUUID()+'Bb8!'};
  assert.equal(await configureAdmin(f.pool,env),'created');
  const user=await one('select id,is_admin from users where email=$1',[env.ADMIN_EMAIL]);
  assert.equal(user.is_admin,true);
  const issueSession=()=>f.pool.query("insert into sessions(id,user_id,token_hash,csrf_token,expires_at) values($1,$2,$3,$4,now()+interval '1 hour')",[crypto.randomUUID(),user.id,crypto.randomUUID(),crypto.randomUUID()]);
  const active=async()=>Number((await one('select count(*) n from sessions where user_id=$1 and revoked_at is null',[user.id])).n);
  await issueSession();
  await f.pool.query("insert into password_resets(id,user_id,token_hash,expires_at) values($1,$2,$3,now()+interval '1 hour')",[crypto.randomUUID(),user.id,crypto.randomUUID()]);
  await f.pool.query("insert into admin_email_challenges(user_id,token_hash,code_hash,expires_at) values($1,$2,$3,now()+interval '5 minutes')",[user.id,crypto.randomUUID(),crypto.randomUUID()]);
  assert.equal(await configureAdmin(f.pool,next),'unchanged');
  assert.equal(await active(),1);
  assert.equal(await configureAdmin(f.pool,next,true),'rotated');
  const {password_hash}=await one('select password_hash from users where id=$1',[user.id]);
  assert.ok(await bcrypt.compare(next.ADMIN_PASSWORD,password_hash));
  assert.equal(await active(),0);
  assert.ok((await one('select used_at from password_resets where user_id=$1',[user.id])).used_at);
  assert.equal(await one('select user_id from admin_email_challenges where user_id=$1',[user.id]),undefined);
  await issueSession();
  assert.equal(await configureAdmin(f.pool,next,true),'unchanged');
  assert.equal(await active(),1);
  assert.equal((await f.pool.query("select id from audit_logs where entity_id=$1 and action='admin_password_rotated'",[user.id])).rowCount,1);
});

test('bootstrap and rotation cannot promote a shopper or change their password',async()=>{
  const user=()=>one('select is_admin,password_hash from users where id=$1',[buyer.id]);
  const before=await user();
  const env={ADMIN_EMAIL:' '+buyer.email.toUpperCase()+' ',ADMIN_PASSWORD:crypto.randomUUID()+'Aa1!'};
  for(const rotate of [false,true])await assert.rejects(configureAdmin(f.pool,env,rotate),/non-admin/);
  assert.deepEqual(await user(),before);
  assert.equal((await f.api('/api/loyalty',{account:buyer})).status,200);
});

test('COD collection awards points only once, preserving an earlier release’s existing award',async()=>{
  for(const legacy of [false,true]){
    const baseline=await points(),id=await checkout();
    assert.equal((await collect(id)).status,409);
    assert.equal(await points(),baseline);
    if(legacy)await oldAward(id);
    for(const status of ['shipped','delivered'])assert.equal((await change(id,status)).status,200);
    assert.deepEqual(await ledger(id),legacy?[15]:[]);
    assert.equal((await collect(id)).status,200);
    assert.equal((await collect(id)).data.duplicate,true);
    assert.deepEqual(await ledger(id),legacy?[15]:[30]);
    assert.equal(await points(),baseline+(legacy?15:30));
  }
});

test('customer and admin COD cancellation each restore a single-use coupon and reverse legacy points once',async()=>{
  await f.pool.query("insert into coupons(code,fixed_off,max_uses) values('ONCE',1,1)");
  const baseline=await points();
  for(const action of [cancel,id=>change(id,'cancelled')]){
    const id=await checkout('cod','ONCE');
    const coupon=()=>one('select uses_count,status from coupons c join coupon_redemptions r on c.code=r.coupon_code where r.order_id=$1',[id]);
    assert.deepEqual(await coupon(),{uses_count:1,status:'applied'});
    await oldAward(id);
    assert.equal((await action(id)).status,200);
    await action(id);
    assert.deepEqual(await coupon(),{uses_count:0,status:'released'});
    assert.deepEqual(await ledger(id),[15,-15]);
    assert.equal(await points(),baseline);
  }
});

async function webhook(type,object,id='evt_'+crypto.randomUUID()){
  const payload=JSON.stringify({id,type,data:{object}});
  const response=await fetch(f.base+'/api/stripe/webhook',{method:'POST',body:payload,
    headers:{'content-type':'application/json','stripe-signature':Stripe.webhooks.generateTestHeaderString({payload,secret:f.secret})}});
  assert.equal(response.status,200,await response.text());
}

test('Stripe confirmations and cumulative partial/full refunds adjust loyalty once across API and duplicate webhooks',async()=>{
  const baseline=await points(),id=await checkout('stripe');
  assert.equal(await points(),baseline);
  assert.equal((await f.pay(id)).status,200);assert.equal((await f.pay(id)).status,200);
  assert.equal(await points(),baseline+30);
  const refunds=[];
  f.stripe.refunds.create=async body=>{
    const rf={...body,id:'re_'+crypto.randomUUID(),currency:'usd',status:'succeeded'};
    refunds.push(rf);return rf;
  };
  f.stripe.refunds.retrieve=async rid=>refunds.find(r=>r.id===rid);
  f.stripe.refunds.list=async()=>({data:refunds,has_more:false});
  const key=crypto.randomUUID();
  const request=()=>f.api('/api/admin/orders/'+id+'/refund',{account:admin,method:'POST',headers:{'idempotency-key':key},body:{amount:3.25}});
  assert.equal((await request()).status,200);
  assert.equal((await request()).data.duplicate,true);
  assert.equal(refunds.length,1);
  assert.equal(await points(),baseline+23);
  const first=refunds[0];
  await webhook('refund.updated',first);
  assert.deepEqual(await ledger(id),[30,-7]);
  const remaining={id:'re_'+crypto.randomUUID(),payment_intent:first.payment_intent,amount:1175,currency:'usd',status:'pending'};
  refunds.push(remaining);
  await webhook('refund.created',remaining);
  assert.equal(await points(),baseline+23);
  remaining.status='succeeded';
  const event='evt_'+crypto.randomUUID();
  await webhook('refund.updated',remaining,event);
  await webhook('refund.updated',remaining,event);
  await webhook('charge.refunded',{payment_intent:first.payment_intent});
  assert.equal(await points(),baseline);
  assert.deepEqual(await ledger(id),[30,-7,-23]);
  assert.equal((await one('select payment_status from orders where id=$1',[id])).payment_status,'refunded');
});
