// The caller holds the order row lock. Never award on a reservation or an
// uncollected COD order. Preserve pre-upgrade awards when confirming old CODs.
export async function settleLoyalty(client, order, rate) {
  if (!order.user_id || !rate) return;
  const points = Math.floor(Number(order.total) * rate);
  if (!Number.isSafeInteger(points) || points <= 0) return;
  const previous = await client.query("select 1 from loyalty_ledger where order_id=$1 and reason='Purchase'", [order.id]);
  if (previous.rowCount) return;
  await post(client,order,points,'Purchase');
}

async function post(client,order,points,reason) {
  await client.query('insert into loyalty_ledger(user_id,points,reason,order_id) values($1,$2,$3,$4)', [order.user_id,points,reason,order.id]);
  await client.query('update users set loyalty_points=greatest(0,loyalty_points+$1) where id=$2',[points,order.user_id]);
}

// Synchronize with the cumulative, settled refund amount. Duplicate webhooks
// and the synchronous refund response must produce the same ledger.
export async function adjustLoyalty(client,order,cancelled=false) {
  if (!order.user_id) return;
  const {earned,balance} = (await client.query(`
    select coalesce(sum(points) filter(where reason='Purchase'),0) earned,
           coalesce(sum(points),0) balance from loyalty_ledger
     where order_id=$1 and user_id=$2 and reason in ('Purchase','Refund adjustment','Cancellation')
  `,[order.id,order.user_id])).rows[0];
  if (!Number(earned)) return;
  const total=Math.round(Number(order.total)*100);
  const refunded=cancelled ? total : Number((await client.query(
    "select coalesce(sum(amount),0)*100 as cents from refunds where order_id=$1 and status='succeeded'",[order.id])).rows[0].cents);
  const target=total<=0 ? 0 : Number(BigInt(earned)*BigInt(Math.max(0,total-refunded))/BigInt(total));
  const delta=target-Number(balance);
  if (delta) await post(client,order,delta,cancelled?'Cancellation':'Refund adjustment');
}
