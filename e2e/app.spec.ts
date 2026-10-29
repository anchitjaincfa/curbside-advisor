import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function navigate(page: Page, label: string) {
  const button = page.getByRole('button', {name:label, exact:true});
  if (!await button.isVisible()) await page.getByRole('button', {name:'Open navigation',exact:true}).click();
  await button.click();
}
test('demo stays local, all screens work, accessible forms retain focus and edits persist', async ({page}, testInfo) => {
  const apiCalls:string[] = [], errors:string[] = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/**', route=>{apiCalls.push(route.request().url());return route.abort();});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:/Good morning/})).toBeVisible();
  await expect(page.getByText('Demo workspace · sample data')).toBeVisible();
  await page.screenshot({path:'test-results/dashboard-'+testInfo.project.name+'.png',fullPage:true});
  const accessibility = await new AxeBuilder({page}).analyze();
  expect(accessibility.violations.filter(v=>['critical','serious'].includes(v.impact||''))).toEqual([]);
  for (const label of ['Locations','Week planner','Menu & prep','Events','Partnerships','Service logs','Insights','Briefs','Settings']) {
    await navigate(page,label);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('main h2').first()).toBeVisible();
  }
  await navigate(page,'Locations');
  await page.getByRole('button',{name:'Add location',exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel('Location name').fill('Test courtyard');
  await dialog.getByLabel('Address / neighborhood').fill('100 Sample Street, San Francisco');
  await dialog.getByLabel('Operator-confirmed eligibility').selectOption('confirmed');
  // Typing in a later field must not jump focus to the first control.
  const notes=dialog.getByLabel('Notes, restrictions & provenance');
  await notes.pressSequentially('Confirmed with venue',{delay:5});
  await expect(notes).toBeFocused();
  await expect(notes).toHaveValue('Confirmed with venue');
  await dialog.getByRole('button',{name:'Save location',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await page.getByLabel('Search locations').fill('Test courtyard');
  await expect(page.getByRole('heading',{name:'Test courtyard',exact:true})).toBeVisible();
  await page.reload();
  await navigate(page,'Locations');
  await page.getByLabel('Search locations').fill('Test courtyard');
  await expect(page.getByRole('heading',{name:'Test courtyard',exact:true})).toBeVisible();
  await navigate(page,'Today');
  const task=page.getByLabel('New checklist task');
  await task.fill('Check cold storage');
  await page.getByRole('button',{name:'Add task',exact:true}).click();
  await expect(page.getByLabel('Check cold storage',{exact:true})).not.toBeChecked();
  await page.getByLabel('Check cold storage',{exact:true}).check();
  await expect(page.getByLabel('Check cold storage',{exact:true})).toBeChecked();
  await page.reload();
  await expect(page.getByLabel('Check cold storage',{exact:true})).toBeChecked();
  expect(apiCalls).toEqual([]);
  expect(errors).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth+2)).toBe(true);
});

test('JSON backup export/import round-trips and malformed import leaves demo intact', async ({page})=>{
  await page.goto('/');
  await navigate(page,'Settings');
  const downloadPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download JSON backup',exact:true}).click();
  const download=await downloadPromise;
  const stream=await download.createReadStream();
  const chunks:Buffer[]=[]; if(stream)for await(const chunk of stream)chunks.push(Buffer.from(chunk));
  const data=Buffer.concat(chunks).toString('utf8');
  const backup=JSON.parse(data);
  expect(backup.schemaVersion).toBe(1);
  expect(backup.locations.length).toBeGreaterThan(0);
  await page.getByLabel('Import workspace JSON').setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{"schemaVersion":999}')});
  await expect(page.getByRole('status')).toContainText(/import|backup|schema|invalid|check/i);
  await expect(page.getByRole('dialog',{name:'Replace workspace from backup?'})).toHaveCount(0);
  await page.getByLabel('Import workspace JSON').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(data)});
  await expect(page.getByRole('dialog',{name:'Replace workspace from backup?'})).toBeVisible();
  await page.getByRole('button',{name:'Back up & replace workspace',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(backup.truck.name,{exact:true}).first()).toBeVisible();
});

test('cloud account lifecycle, form focus, durable save and private data isolation', async ({page,context,baseURL})=>{
  test.skip(!!process.env.PLAYWRIGHT_DEMO_ONLY,'Preview intentionally has no account APIs.');
  const email='curbside-e2e-'+Date.now()+'-'+Math.random().toString(16).slice(2)+'@example.test';
  let password='Curbside-test-pass-42!';
  let created=false, deleted=false;
  const origin=new URL(baseURL!).origin;
  async function openAuth(signup=false) {
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    const modal=page.getByRole('dialog');
    if(signup)await modal.getByRole('button',{name:'Create account',exact:true}).click();
    return modal;
  }
  try {
    await page.goto('/');
    let modal=await openAuth(true);
    await modal.getByRole('textbox',{name:'Your name',exact:true}).fill('Test operator');
    await modal.getByLabel('Email address',{exact:true}).fill(email);
    const pass=modal.getByLabel('Password',{exact:true});
    await pass.pressSequentially(password,{delay:5});
    await expect(pass).toBeFocused();
    await expect(pass).toHaveValue(password);
    await modal.getByRole('button',{name:'Create account',exact:true}).click();
    created=true;
    await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible();
    await expect(page.getByText('Saved to cloud',{exact:true})).toBeVisible();
    await navigate(page,'Settings');
    await page.getByRole('button',{name:'Edit truck settings',exact:true}).click();
    modal=page.getByRole('dialog');
    await modal.getByRole('textbox',{name:'Truck name',exact:true}).fill('Durable test truck');
    await modal.getByRole('textbox',{name:'Your name',exact:true}).fill('Test operator');
    await modal.getByRole('textbox',{name:'Cuisine',exact:true}).fill('Tacos');
    await modal.getByRole('textbox',{name:'Home city',exact:true}).fill('Oakland, CA');
    await modal.getByRole('button',{name:'Save truck settings',exact:true}).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByText('Saved to cloud',{exact:true})).toBeVisible();
    await expect(page.locator('.truck-switcher')).toContainText('Durable test truck');
    // A successful commit with a lost response must reconcile without losing the edit.
    let dropResponse = true;
    const lostResponse = async (route: import('@playwright/test').Route) => {
      if (route.request().method() === 'PUT' && dropResponse) {
        dropResponse = false; await route.fetch(); await route.abort();
      } else await route.continue();
    };
    await page.route('**/api/workspace', lostResponse);
    await page.getByRole('button',{name:'Edit truck settings',exact:true}).click();
    modal=page.getByRole('dialog');
    await modal.getByRole('textbox',{name:'Truck name',exact:true}).fill('Reconciled test truck');
    await modal.getByRole('button',{name:'Save truck settings',exact:true}).click();
    await expect(modal).toHaveCount(0);
    await expect.poll(()=>dropResponse).toBe(false);
    await expect(page.getByText('Saved to cloud',{exact:true})).toBeVisible();
    await expect(page.locator('.truck-switcher')).toContainText('Reconciled test truck');
    await page.unroute('**/api/workspace',lostResponse);
    // A true revision conflict keeps the pending document available for backup.
    let conflictOnce=true;
    const conflictResponse=async (route: import('@playwright/test').Route)=>{
      if(route.request().method()==='PUT'&&conflictOnce){conflictOnce=false;await route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'Concurrent revision changed.'})});}
      else await route.continue();
    };
    await page.route('**/api/workspace',conflictResponse);
    await page.getByRole('button',{name:'Edit truck settings',exact:true}).click();
    modal=page.getByRole('dialog');
    await modal.getByRole('textbox',{name:'Truck name',exact:true}).fill('Pending conflict truck');
    await modal.getByRole('button',{name:'Save truck settings',exact:true}).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByText('Saving paused to protect your work',{exact:true})).toBeVisible();
    const pendingDownload=page.waitForEvent('download');
    await page.getByRole('button',{name:'Download pending backup',exact:true}).click();
    const pendingFile=await pendingDownload;
    const pendingStream=await pendingFile.createReadStream();
    const pendingChunks:Buffer[]=[]; if(pendingStream)for await(const chunk of pendingStream)pendingChunks.push(Buffer.from(chunk));
    expect(JSON.parse(Buffer.concat(pendingChunks).toString('utf8')).truck.name).toBe('Pending conflict truck');
    await page.getByRole('button',{name:'Back up & reload cloud version',exact:true}).click();
    await expect(page.getByText('Saved to cloud',{exact:true})).toBeVisible();
    await expect(page.locator('.truck-switcher')).toContainText('Reconciled test truck');
    await page.unroute('**/api/workspace',conflictResponse);
    let expireOnce=true;
    const expiredResponse=async(route:import('@playwright/test').Route)=>{
      if(route.request().method()==='PUT'&&expireOnce){expireOnce=false;await route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'Session expired.'})});}
      else await route.continue();
    };
    await page.route('**/api/workspace',expiredResponse);
    await page.getByRole('button',{name:'Edit truck settings',exact:true}).click();
    modal=page.getByRole('dialog');
    await modal.getByRole('textbox',{name:'Truck name',exact:true}).fill('Expired-session pending truck');
    await modal.getByRole('button',{name:'Save truck settings',exact:true}).click();
    await expect(modal).toHaveCount(0);
    await page.getByRole('button',{name:'Back up & sign in again',exact:true}).click();
    modal=page.getByRole('dialog');
    await modal.getByLabel('Email address',{exact:true}).fill(email);
    await modal.getByLabel('Password',{exact:true}).fill(password);
    await modal.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.locator('.truck-switcher')).toContainText('Reconciled test truck');
    await expect(page.getByText('Saved to cloud',{exact:true})).toBeVisible();
    await page.unroute('**/api/workspace',expiredResponse);
    await page.getByRole('button',{name:'Sign out',exact:true}).click();
    await expect(page.getByText('Demo workspace · sample data')).toBeVisible();
    modal=await openAuth(false);
    await modal.getByLabel('Email address',{exact:true}).fill(email);
    await modal.getByLabel('Password',{exact:true}).fill(password);
    await modal.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.locator('.truck-switcher')).toContainText('Reconciled test truck');
    await expect(page.getByText('Saved to cloud',{exact:true})).toBeVisible();
    await navigate(page,'Settings');
    await page.getByRole('button',{name:'Change password',exact:true}).click();
    modal=page.getByRole('dialog');
    await modal.getByLabel('Current password',{exact:true}).fill(password);
    password='Curbside-test-pass-99!';
    await modal.getByLabel('New password',{exact:true}).fill(password);
    await modal.getByRole('button',{name:'Change password',exact:true}).click();
    await expect(modal).toHaveCount(0);
    await page.getByRole('button',{name:'Delete account & data',exact:true}).click();
    modal=page.getByRole('dialog');
    await modal.getByLabel('Current password',{exact:true}).fill(password);
    await modal.getByRole('button',{name:'Back up & permanently delete',exact:true}).click();
    await expect(page.getByText('Demo workspace · sample data')).toBeVisible();
    deleted=true;
    const unauthorized=await context.request.get('/api/workspace');
    expect(unauthorized.status()).toBe(401);
  } finally {
    // Remove only this test-created account if an assertion interrupted its UI cleanup.
    if(created&&!deleted) {
      try {
        await context.request.post('/api/auth/sign-in/email',{headers:{Origin:origin},data:{email,password},timeout:5000});
        await context.request.delete('/api/account',{headers:{Origin:origin},data:{confirmation:'DELETE',password},timeout:5000});
      } catch { console.warn('Disposable test fixture cleanup did not complete; preserving the original failure.'); }
    }
  }
});
