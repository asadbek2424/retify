// SMM panel, standard "API v2" (most panels: JustAnotherPanel, Peakerr, SMMRush, local UZ panels ...).
// Env: SMM_API_URL (e.g. https://panel.example/api/v2), SMM_API_KEY. Used for Nakrutka and TG Pro.
const { request } = require('./http');

const url = () => process.env.SMM_API_URL || '';
const configured = () => !!(url() && process.env.SMM_API_KEY);

async function call(action, params = {}) {
  const body = new URLSearchParams({ key: process.env.SMM_API_KEY || '', action, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  const { json, text } = await request(url(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, name: 'SMM panel' });
  if (!json) throw new Error('SMM panel: ' + text.slice(0, 200));
  if (json.error) throw new Error('SMM panel: ' + json.error);
  return json;
}

module.exports = {
  configured,
  services: () => call('services'),                       // [{ service, name, type, category, rate, min, max }]
  add: (service, link, quantity) => call('add', { service, link, quantity }), // { order }
  status: (order) => call('status', { order }),           // { charge, start_count, status, remains, currency }
  balance: () => call('balance'),                          // { balance, currency }
};
