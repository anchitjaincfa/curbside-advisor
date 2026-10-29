import { randomBytes, randomUUID } from 'node:crypto';
import { seedWorkspace } from '../shared/seed.js';
import { addDays, generateForecast, getLocalDate } from '../shared/engine.js';
import { validateWorkspace } from '../shared/schema.js';
import type { WeatherSnapshot, WorkspaceResponse } from '../shared/types.js';

const base = process.env.SMOKE_BASE_URL || 'https://curbside-advisor.vercel.app';
if (base !== 'https://curbside-advisor.vercel.app') throw new Error('Unexpected production smoke destination');
const email = 'curbside-smoke-' + randomUUID() + '@example.test';
const password = randomBytes(24).toString('base64url');
const cookies = new Map<string,string>();
async function call(path: string, method='GET', body?: unknown) {
  const response = await fetch(base + path, {method, headers:{Origin:base, ...(body ? {'Content-Type':'application/json'}:{}), ...(cookies.size ? {Cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')}:{})}, body:body ? JSON.stringify(body):undefined, redirect:'error'});
  for (const value of response.headers.getSetCookie()) { const [pair]=value.split(';'); const i=pair.indexOf('='); cookies.set(pair.slice(0,i),pair.slice(i+1)); }
  let data: any;
  try { data=await response.json(); } catch { throw new Error('Unexpected non-JSON response at ' + path); }
  return {status:response.status,data};
}
let created=false;
const evidence:Record<string,unknown>={fixtureEmail:email};
try {
  const health=await call('/api/health');
  evidence.health=health.status;
  if(!health.data.capabilities?.auth || health.data.demoOnly) throw new Error('Production accounts are not enabled');
  const signup=await call('/api/auth/sign-up/email','POST',{email,password,name:'Release smoke fixture'});
  if(signup.status!==200) throw new Error('Production sign-up failed ('+signup.status+')');
  created=true; evidence.signup=signup.status;
  const loaded=await call('/api/workspace');
  if(loaded.status!==200) throw new Error('Production workspace could not be loaded');
  let {workspace,revision}=loaded.data as WorkspaceResponse;
  const today=getLocalDate(workspace.truck.timeZone),date=addDays(today,1);
  workspace={...seedWorkspace(false),truck:{...workspace.truck,name:'Release smoke truck',ownerName:'Smoke operator',capacity:100,baselineDemand:65},locations:[{id:'smoke-location',name:'Operator-confirmed test venue',address:'San Francisco, CA (test fixture)',lat:37.7749,lon:-122.4194,type:'office',baseDemand:65,feeCents:0,travelCostCents:0,covered:true,permitStatus:'confirmed',permitExpiresOn:addDays(today,30),confirmedOn:today,allowedDays:[0,1,2,3,4,5,6],openTime:'09:00',closeTime:'17:00',notes:''}],menu:[{id:'smoke-menu',name:'Test serving',priceCents:1400,costCents:400,mixPercent:100,stock:100,active:true}]};
  workspace=validateWorkspace(workspace);
  const initialSave=await call('/api/workspace','PUT',{workspace,revision});
  if(initialSave.status!==200) throw new Error('Production initial save failed ('+initialSave.status+')');
  revision=initialSave.data.revision;
  const weatherResult=await call('/api/weather?locationId=smoke-location&lat=37.7749&lon=-122.4194');
  evidence.weather={status:weatherResult.status,source:weatherResult.data.source||'unavailable'};
  const weather=weatherResult.status===200 ? weatherResult.data as WeatherSnapshot:undefined;
  const forecast=generateForecast(workspace,'smoke-location',date,weather);
  if(!forecast.eligible||forecast.sample) throw new Error('Smoke forecast eligibility/provenance invalid');
  workspace.plans=[{id:'smoke-plan',date,locationId:'smoke-location',forecast,status:'planned'}];
  const saved=await call('/api/workspace','PUT',{workspace:validateWorkspace(workspace),revision});
  if(saved.status!==200) throw new Error('Production forecast snapshot save failed ('+saved.status+')');
  evidence.persist=saved.status;
  const beforeResponse=await call('/api/workspace');
  if(beforeResponse.status!==200||!beforeResponse.data.workspace) throw new Error('Could not read workspace before drafting');
  const before=JSON.stringify(beforeResponse.data.workspace);
  const ai=await call('/api/advisor','POST',{forecastId:forecast.id,requestId:randomUUID()});
  evidence.ai={status:ai.status,source:ai.data.source,result:ai.data.status,model:ai.data.model||null,message:ai.data.message||null};
  const afterResponse=await call('/api/workspace');
  if(afterResponse.status!==200||!afterResponse.data.workspace) throw new Error('Could not read workspace after drafting');
  const after=JSON.stringify(afterResponse.data.workspace);
  if(before!==after) throw new Error('Advisor changed workspace');
  evidence.advisorKeptForecastImmutable=true;
  const archive=await call('/api/account/export?full=true');
  evidence.archive={status:archive.status,forecastCount:archive.data.forecastArchive?.length??0,draftCount:archive.data.advisorDrafts?.length??0};
  if(archive.status!==200||!(archive.data.forecastArchive?.length>=1)) throw new Error('Full account archive did not contain the saved forecast');
  const status=await call('/api/health');
  evidence.aiLastSuccess=!!status.data.aiDraft?.lastSuccessAt;
  if(ai.status!==200||ai.data.source!=='ai'||ai.data.status!=='success') throw new Error('Live AI drafting was not verified');
} finally {
  if(created) {
    try {
      let removed=await call('/api/account','DELETE',{confirmation:'DELETE',password});
      if(removed.status!==200) {
        await call('/api/auth/sign-in/email','POST',{email,password});
        removed=await call('/api/account','DELETE',{confirmation:'DELETE',password});
      }
      evidence.cleanup=removed.status;
      if(removed.status!==200) evidence.cleanupRequired=true;
    } catch (problem) {
      evidence.cleanupError=problem instanceof Error ? problem.message : 'Cleanup could not be confirmed';
      evidence.cleanupRequired=true;
    }
    if(evidence.cleanupRequired) process.exitCode=1;
  }
  console.log(JSON.stringify(evidence));
}
