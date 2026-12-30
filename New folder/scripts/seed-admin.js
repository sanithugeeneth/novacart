import 'dotenv/config';
import {Pool} from 'pg';
import {configureAdmin} from '../services/admin-credentials.js';
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL for the intended database.');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
try {
  const result=await configureAdmin(pool,process.env,true);
  console.log('Administrator: '+result+'.');
} finally {await pool.end();}
