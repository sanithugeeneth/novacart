import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

// Bootstrap once. Rotation is explicit; a deployment must never silently
// promote a registered shopper or undo a later password change.
export async function configureAdmin(pool, env, rotate = false) {
  const email=String(env.ADMIN_EMAIL||'').trim().toLowerCase();
  const password=String(env.ADMIN_PASSWORD||'');
  if (!email || !password) {
    if (rotate) throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD are required.');
    return 'disabled';
  }
  if ((rotate || env.NODE_ENV==='production') && (password.length < Math.max(12, Number(env.ADMIN_PASSWORD_MIN)||12) ||
      !/[a-z]/i.test(password) || !/\d/.test(password) || !/[^a-z0-9]/i.test(password) ||
      Buffer.byteLength(password)>72 || /CHANGE[-_ ]/i.test(password))) {
    throw new Error('Use a new admin password with 12+ characters, a letter, digit and symbol (max 72 bytes).');
  }
  const client=await pool.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtext($1))',['bootstrap:'+email]);
    const old=(await client.query('select id,is_admin,password_hash from users where email=$1 for update',[email])).rows[0];
    if (old && !old.is_admin) throw new Error('ADMIN_EMAIL belongs to a non-admin account. Choose a dedicated administrator address.');
    let result='unchanged';
    if (!old || (rotate && !await bcrypt.compare(password,old.password_hash))) {
      const hash=await bcrypt.hash(password,12);
      if (!old) {
        await client.query('insert into users(id,name,email,password_hash,email_verified,is_admin) values($1,$2,$3,$4,true,true)', [crypto.randomUUID(),'NovaCart Admin',email,hash]);
        result='created';
      } else {
        await client.query('update users set password_hash=$1,updated_at=now() where id=$2',[hash,old.id]);
        await client.query('update sessions set revoked_at=now() where user_id=$1 and revoked_at is null',[old.id]);
        await client.query('update password_resets set used_at=now() where user_id=$1 and used_at is null',[old.id]);
        await client.query('delete from admin_email_challenges where user_id=$1',[old.id]);
        await client.query("insert into audit_logs(actor_user_id,action,entity_type,entity_id,details) values($1,'admin_password_rotated','user',$2,'{}')",[old.id,old.id]);
        result='rotated';
      }
    }
    await client.query('commit');
    return result;
  } catch(error) {
    await client.query('rollback').catch(()=>{});
    throw error;
  } finally {client.release();}
}
