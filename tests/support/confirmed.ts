import {chromium} from '@playwright/test';
import postgres from 'postgres';
import {randomUUID} from 'node:crypto';

const browser=await chromium.launch();
const sql=postgres(process.env.DATABASE_URL!,{max:1});
const baseURL=process.env.SLIP_BASE_URL!;
const ids=new Set();
try{
 for(let i=0;i<2;i++){
 const page=await browser.newPage({baseURL});
 const email=randomUUID()+'@example.test';
 await page.goto('/my-shares');
 await page.fill('#email',email);
 await page.click('button[type=submit]');
 await page.getByText('Check your inbox',{exact:false}).waitFor();
 const query=new URLSearchParams({query:'to:"'+email+'"'});
 const inbox=process.env.MAILPIT_URL+'/api/v1/';
 const {messages}=await (await fetch(inbox+'search?'+query)).json();
 const {Text}=await (await fetch(inbox+'message/'+messages[0].ID)).json();
 const url=Text.match(/https?:\/\/[^\s"'<>()]+\/auth\/v1\/verify\?[^\s"'<>()]+/)[0].replaceAll('&amp;','&');
 const user=async()=> (await sql`select id,email_confirmed_at from auth.users where email=${email}`)[0];
 const pending=await user();
 if(!pending||pending.email_confirmed_at||!(await page.locator('#library-signin').isVisible()))throw Error('Pending state');
 await page.goto(url);
 const verified=await user();
 const cookies=(await page.context().cookies()).filter(c=>/auth-token(\.\d+)?$/.test(c.name));
 if(!verified?.email_confirmed_at||verified.id!==pending.id||!cookies.length||!cookies.every(c=>c.secure&&c.httpOnly&&c.sameSite==='Lax')||await page.locator('#library-signin').count())throw Error('Confirmed state');
 ids.add(verified.id);
 await page.close();
 }
 if(ids.size!==2)throw Error('Distinct accounts');
}finally{await browser.close();await sql.end()}
