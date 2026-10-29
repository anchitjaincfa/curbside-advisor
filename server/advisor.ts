import type { Forecast } from '../shared/types.js';
import { buildBrief } from '../shared/engine.js';
import { getWorkspace, getSavedForecast } from './repository.js';
import { claimAdvisorAttempt, finishAdvisorAttempt, advisorServiceStatus } from './advisor-repository.js';

export const ADVISOR_MODEL = 'anthropic/claude-haiku-5.5';
const GATEWAY = 'https://ai-gateway.vercel.sh/v1/chat/completions';
export type AdvisorErrorClass = 'timeout' | 'credit_unavailable' | 'authentication' | 'provider_rate_limit' | 'provider_error' | 'invalid_response' | 'invalid_output';
export interface AdvisorDraft {
  text: string;
  source: 'ai' | 'standard';
  status: 'success' | 'unavailable' | 'quota' | 'invalid_output';
  model?: string;
  message?: string;
}
export class AdvisorForecastMissing extends Error {
  constructor() { super('Saved forecast not found in your workspace.'); }
}
class ProviderFailure extends Error {
  constructor(public category: AdvisorErrorClass) { super(category); }
}
type Options = { fetcher?: typeof fetch; env?: Record<string, string | undefined>; now?: Date };
function gatewayConfiguration(env: Record<string, string | undefined>) {
  // Read at request time: Vercel can rotate the OIDC credential between invocations.
  const token = env.AI_GATEWAY_API_KEY || env.VERCEL_OIDC_TOKEN || '';
  return { token, configured: env.VERCEL_ENV === 'production' && env.AI_DRAFT_ENABLED === 'true' && !!token };
}

export function safeAdvisorFacts(forecast: Forecast) {
  const type = forecast.inputSnapshot.location.type;
  const locationType = ['market', 'office', 'brewery', 'event', 'other'].includes(type) ? type : 'other';
  // No names, addresses, contacts, email, phone, arbitrary notes, events, CRM, IDs or numeric amounts.
  return {
    locationType,
    covered: forecast.inputSnapshot.location.covered === true,
    eligible: forecast.eligible === true,
    weather: forecast.weatherSource === 'nws' ? 'nws_forecast' : forecast.weatherSource === 'manual' ? 'operator_assumption' : 'unknown',
    rainRisk: forecast.weatherFactor < 0.8 ? 'elevated' : forecast.weatherFactor < 0.95 ? 'moderate' : 'low_or_unquantified',
    demandBasis: forecast.confidence === 'history' ? 'own_history' : 'uncalibrated_prior',
    contribution: forecast.profitCents > 0 ? 'positive_planning_estimate' : 'nonpositive_planning_estimate',
    stockConstraint: forecast.stockShortfall > 0,
    scenarios: 'uncalibrated_planning_ranges',
  } as const;
}

const NUMBER_WORDS = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|dozen|half|quarter|double|triple|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|once|twice)\b/i;
export function validAdvisorText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 20 && value.length <= 1200 &&
    !/[\p{N}\p{Sc}%<>{}\[\]`]/u.test(value) &&
    !/[\u0000-\u0008\u000B-\u001F\u007F]/u.test(value) &&
    !NUMBER_WORDS.test(value) && !/https?:|www\.|(?:dollars?|cents?|percent(?:age)?)/i.test(value);
}
async function gatewayText(token: string, facts: ReturnType<typeof safeAdvisorFacts>, fetcher: typeof fetch): Promise<string> {
  let response: Response;
  try {
    response = await fetcher(GATEWAY, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        model: ADVISOR_MODEL,
        max_tokens: 400,
        temperature: 0.2,
        stream: false,
        messages: [
          { role: 'system', content: 'Write a short, plain English operational draft for a food truck owner using ONLY supplied categorical facts. Refer to the saved location without naming it. Describe weather as uncertainty, never certainty. Do not add any claims, places, events, times, quantities, money, percentages, digits, spelled-out numbers, numbered lists, links, markup or guarantees. Do not repeat numeric facts or invent them. Say the calculated plan contains the quantities. Keep it concise and editable; do not perform or claim any action.' },
          { role: 'user', content: JSON.stringify(facts) },
        ],
      }),
    });
  } catch (error) {
    const timeout = error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name);
    throw new ProviderFailure(timeout ? 'timeout' : 'provider_error');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    const category = response.status === 402 ? 'credit_unavailable' : [401, 403].includes(response.status) ? 'authentication' : response.status === 429 ? 'provider_rate_limit' : 'provider_error';
    throw new ProviderFailure(category);
  }
  if (Number(response.headers.get('content-length') || 0) > 65536) {
    await response.body?.cancel().catch(() => {});
    throw new ProviderFailure('invalid_response');
  }
  let parsed: unknown;
  try {
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing response body');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 65536) { await reader.cancel(); throw new Error('Response too large'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    const timeout = error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name);
    throw new ProviderFailure(timeout ? 'timeout' : 'invalid_response');
  }
  const candidate = parsed as { choices?: { message?: { content?: unknown } }[] };
  const text = candidate?.choices?.[0]?.message?.content;
  if (!validAdvisorText(text)) throw new ProviderFailure('invalid_output');
  return text.trim();
}

export async function createAdvisorDraft(ownerId: string, forecastId: string, requestId: string, options: Options = {}): Promise<AdvisorDraft> {
  const workspace = (await getWorkspace(ownerId)).workspace;
  if (!workspace.plans.some((plan) => plan.forecast.id === forecastId)) throw new AdvisorForecastMissing();
  const forecast = await getSavedForecast(ownerId, forecastId);
  if (!forecast) throw new AdvisorForecastMissing();
  const fallback = (status: AdvisorDraft['status'], message: string): AdvisorDraft => ({ text: buildBrief(workspace, forecast), source: 'standard', status, message });
  const env = options.env ?? process.env;
  const configuration = gatewayConfiguration(env);
  const isSample = ('sample' in forecast && forecast.sample === true) || forecast.weatherSource === 'sample' || forecast.inputSnapshot.weather?.source === 'sample';
  if (!configuration.configured || isSample || !forecast.eligible) {
    return fallback('unavailable', isSample ? 'AI prose is disabled for sample forecasts.' : !forecast.eligible ? 'This saved forecast is ineligible; review the standard plan.' : 'AI prose is not configured. The standard advisor remains available.');
  }
  const now = options.now ?? new Date();
  const claim = await claimAdvisorAttempt(ownerId, requestId, forecastId, now.toISOString().slice(0, 10), fallback('quota', 'The daily AI draft allowance is exhausted. The standard advisor remains available.'));
  if (claim.kind === 'cached') return claim.result ?? fallback('unavailable', 'This draft request is already being processed. No duplicate provider request was sent.');
  let result: AdvisorDraft;
  let errorClass: AdvisorErrorClass | null = null;
  try {
    const text = await gatewayText(configuration.token, safeAdvisorFacts(forecast), options.fetcher ?? fetch);
    result = { text, source: 'ai', status: 'success', model: ADVISOR_MODEL, message: 'Editable AI prose; the calculated plan remains the source of numeric facts.' };
  } catch (error) {
    errorClass = error instanceof ProviderFailure ? error.category : 'provider_error';
    result = fallback(errorClass === 'invalid_output' ? 'invalid_output' : 'unavailable', 'AI prose was unavailable or failed validation. The standard advisor is shown; no automatic retry was made.');
  }
  try { await finishAdvisorAttempt(ownerId, requestId, result, errorClass); }
  catch { console.error('advisor_status_write_failed'); }
  return result;
}

export async function getAdvisorHealth(env: Record<string, string | undefined> = process.env) {
  const { configured } = gatewayConfiguration(env);
  try {
    const status = await advisorServiceStatus();
    return { configured, ...status, available: configured && !!status.lastSuccessAt && !status.lastErrorClass };
  } catch { return { configured, lastSuccessAt: null, lastErrorClass: null, available: false }; }
}
