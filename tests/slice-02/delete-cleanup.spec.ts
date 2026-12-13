import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { slugCandidate, slugKey } from '../../src/lib/server/crypto.ts';
import { accountId, claimSlug, sharesOf, versionCount, withDatabase } from '../support/db.ts';
import { runner } from '../support/env.ts';
import { expectation, observe } from '../support/report.ts';
import { change, matrix, post, secret, twoVersions } from '../support/shares.ts';
import { signIn } from '../support/session.ts';

function cleanup(){
  return spawn(process.execPath,['scripts/cleanup-shares.ts'],{stdio:'ignore',env:{DATABASE_URL:runner.databaseUrl}});
}

test('confirmation, interrupted cleanup and permanent slug reservation',async ({browser,context})=>{
  expectation('Cancel is inert. Delete denies all paths. Rollback and retry leave one opaque claim, no content, quota intact.');
  const {page,email}=await signIn(context,'delete');
  const guest=await browser.newPage();
  const owner=await accountId(email);
  const command={kind:'create',slug:'',source:secret(),visibility:'link',requestId:randomUUID()};
  const {shareId,url,slug}=await post(page,command);
  const history='/my-shares/'+slug;
  await page.goto(history);
  const button=page.getByRole('button',{name:'Delete',exact:true});
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByRole('dialog')).toContainText(slug);
  await expect(page.getByRole('dialog')).toContainText('Version 1');
  await page.getByRole('button',{name:'Cancel'}).click();
  await expect(button).toBeFocused();
  await matrix([page,guest],slug,url,'link',command.source);
  await button.click();
  await change(page,'Confirm delete');
  await expect(page).toHaveURL(/\/my-shares$/);
  await expect(page.locator('main')).not.toContainText(slug);
  await matrix([page,guest],slug,url,'off',command.source);
  for(const path of [history,'/share/'+slug+'/edit']) expect((await page.request.get(path)).status()).toBe(404);
  await post(page,command,'publish',404);
  await post(page,{kind:'restore',shareId,base:1,fromVersion:1,requestId:randomUUID()},'publish',404);
  await post(page,{shareId,action:'reopen',policyRevision:1},'shares/access',404);
  await withDatabase(sql=>sql.begin(async tx=>{
    await tx`lock table slip.versions in access exclusive mode`;
    const child=cleanup();
    const done=once(child,'exit');
    try {
      await expect.poll(async()=>withDatabase(async watcher=>Number((await watcher`select count(*) n from pg_stat_activity where wait_event_type='Lock' and query ilike '%slip.versions%'`)[0]!.n)),{timeout:15000}).toBeGreaterThan(0);
    } finally {
      child.kill('SIGTERM');
      await done;
    }
  }));
  expect(await versionCount(shareId)).toBe(1);
  for(let i=0;i<2;i++) expect((await once(cleanup(),'exit'))[0]).toBe(0);
  expect(await sharesOf(email)).toHaveLength(0);
  expect(await versionCount(shareId)).toBe(0);
  const claims=await withDatabase(sql=>sql`select * from slip.slug_reservations where slug=${slug}`);
  expect(claims.length).toBe(1);
  expect(Object.keys(claims[0]!).sort()).toEqual(['claim_key','slug']);
  expect(claims[0]!.claim_key.length).toBe(32);
  await post(page,command,'publish',404);
  const foreign=await browser.newContext();
  const other=await signIn(foreign,'next');
  expect((await post(other.page,{...command,slug},'publish',409)).code).toBe('slug_taken');
  const next={...command,requestId:randomUUID()};
  const candidate=(i:number)=>slugCandidate(slugKey(runner.slipSecret),owner,next.requestId,i);
  await claimSlug(await accountId(other.email),candidate(0));
  expect((await post(page,next)).slug).toBe(candidate(1));
  for(let i=2;i<runner.publishLimit;i++)await post(page,{...command,requestId:randomUUID()});
  await post(page,{...command,requestId:randomUUID()},'publish',429);
  observe('Interrupted item rolled back. Two cleanups completed. Deleted replay 404, slug 409, quota 429.');
  await guest.close();
  await foreign.close();
});

for(const kind of ['edit','restore'])for(const first of ['delete','publish'])test(first+' wins against '+kind+' / delete',async ({context})=>{
  expectation('Serialize both orders. Delete must match the current version and a deleted share accepts no write.');
  const {page}=await signIn(context,'race');
  const {slug,shareId,edit,restore,path}=await twoVersions(page);
  await page.goto(path);
  await expect(page.getByRole('button',{name:'Delete',exact:true})).toBeVisible();
  const actions=[
    ()=>post(page,{action:'delete',shareId,base:2,confirmSlug:slug,policyRevision:0},'shares/access',first==='delete'?200:409),
    ()=>post(page,kind==='restore'?restore:{...edit,base:2,requestId:randomUUID()},'publish',first==='delete'?404:200)
  ];
  if(first==='publish')actions.reverse();
  const pending:Promise<unknown>[]=[];
  await withDatabase(sql=>sql.begin(async tx=>{
    await tx`select id from slip.shares where id=${shareId} for update`;
    for(const action of actions){
      pending.push(action());
      await expect.poll(async()=>withDatabase(async db=>Number((await db`select count(*) n from pg_stat_activity where wait_event_type='Lock' and wait_event=${pending.length===1?'transactionid':'advisory'}`)[0]!.n))).toBeGreaterThan(0);
    }
  }));
  await Promise.all(pending);
  expect(await versionCount(shareId)).toBe(first==='delete'?2:3);
  observe(first+' acquired the advisory lock first, stale or deleted write refused');
});
