import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {exactAliReferences,supplierAdapters} from '../services/supplier-adapters.js';

test('payment references cannot be rounded or duplicated; old addresses retain supplier destination',()=>{
  assert.equal(exactAliReferences([Number('9007199254740994')]),false);
  assert.equal(exactAliReferences(['9007199254740994']),true);
  assert.equal(exactAliReferences(['12345',12345]),false);
  assert.equal(exactAliReferences(['12345','abc']),false);
  const order={shipping_address:{country:'Sri Lanka',fullName:'Test',city:'Kandy',postalCode:'20000',line1:'Example'},phone:'12345'};
  const items=[{qty:1,supplier_snapshot:{country:'LK',externalId:'12345',externalSku:'SKU',logisticsService:'EMS'}}];
  assert.equal(supplierAdapters({}).payload('aliexpress',order,items,'NC').logistics_address.country,'LK');
});

test('supplier workspace blocks stale payment instructions and clears cancellation evidence when switching shipments',async t=>{
 const read=name=>readFile(new URL('../'+name,import.meta.url),'utf8');
 const dom=new JSDOM(await read('integrations.html'),{runScripts:'outside-only',url:'https://store.test/integrations.html'});
 const w=dom.window;t.after(()=>w.close());
 const $=selector=>w.document.querySelector(selector);
 w.HTMLElement.prototype.scrollIntoView=()=>{};
 const orders=['a','b'].map(id=>({id,orderId:'test-'+id,provider:'aliexpress',status:'submitted',cancelStatus:id==='a'?'none':'manual_required',externalIds:[id],fulfillmentStatus:'pending'}));
 let resolvePayment;
 w.fetch=async (url,opt)=>{
   const reply=body=>({ok:true,json:async()=>body});
   if(url==='/api/admin/metrics')return reply({});
   if(url==='/api/auth/csrf')return reply({csrfToken:'csrf'});
   if(url==='/api/admin/suppliers')return reply({orders,products:[],providers:{}});
   assert.equal(opt.headers['x-csrf-token'],'csrf');
   if(url.endsWith('/a/payment-review'))return new Promise(resolve=>resolvePayment=()=>resolve(reply({references:[{id:'a',status:'pending',payment:'awaiting_payment',reviewInAccount:true}],checkedAt:new Date()})));
   if(url.endsWith('/b/payment-review'))return reply({hold:'Cancellation in progress',references:[{id:'b',status:'IN_CANCEL',payment:'unknown',reviewInAccount:false}],checkedAt:new Date()});
   if(url.endsWith('/a/cancel')){orders[0].cancelStatus='manual_required';return reply({message:'Task opened.'});}
   throw new Error('Unexpected action: '+url);
 };
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 w.eval(await read('integrations.js'));await tick();
 $('[data-payment-review="a"]').click();
 $('[data-payment-review="b"]').click();await tick();
 resolvePayment();await tick();
 assert.equal($('#supplierPaymentAccount').hidden,true);
 assert.match($('#supplierPaymentStatus').textContent,/Cancellation in progress/);
 assert.match($('#supplierPaymentItems').textContent,/IN_CANCEL/);
 $('[data-cancel-supplier="a"]').click();
 assert.equal($('#supplierPaymentPanel').hidden,true);
 assert.equal($('#supplierCancelReview').hidden,true);
 $('#confirmSupplierCancel').click();await tick();
 assert.equal($('#supplierCancelReview').hidden,false);
 $('#supplierCancelReview').elements.evidence.value='Evidence for first reference';
 $('[data-cancel-supplier="b"]').click();
 assert.equal($('#supplierCancelReview').elements.evidence.value,'');
 assert.equal($('#supplierCancelAccount').hidden,false);
});
