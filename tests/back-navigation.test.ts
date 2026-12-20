import test from 'node:test';
import assert from 'node:assert/strict';
import { tabFromUrl, tabPath, urlForTab } from '../src/components/navigation/routes.ts';

test('each page has its own URL path', () => {
  assert.equal(tabPath('control'), '/control');
  assert.equal(tabPath('affaires'), '/affaires');
  assert.equal(tabFromUrl(new URL('https://jimmy.example/affaires')), 'affaires');
  assert.equal(tabFromUrl(new URL('https://jimmy.example/targets?canton=VD')), 'targets');
});

test('legacy ?tab= deep links still resolve', () => {
  assert.equal(tabFromUrl(new URL('https://jimmy.example/?tab=leads&leadId=abc')), 'leads');
  assert.equal(tabFromUrl(new URL('https://jimmy.example/?leadId=abc')), 'leads');
  assert.equal(tabFromUrl(new URL('https://jimmy.example/')), 'control');
});

test('urlForTab moves to the page path and drops stale params', () => {
  const from = new URL('https://jimmy.example/leads?leadId=abc&tab=leads');
  assert.equal(urlForTab(from, 'control').href, 'https://jimmy.example/control');
  const sales = urlForTab(new URL('https://jimmy.example/control'), 'affaires');
  assert.equal(sales.href, 'https://jimmy.example/affaires');
  const lead = urlForTab(sales, 'leads', { leadId: 'x1' });
  assert.equal(lead.href, 'https://jimmy.example/leads?leadId=x1');
});
