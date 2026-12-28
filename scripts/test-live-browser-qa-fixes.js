#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const socialJs = fs.readFileSync(path.join(ROOT, 'social.js'), 'utf8');
const socialHtml = fs.readFileSync(path.join(ROOT, 'social.html'), 'utf8');
const i18nJs = fs.readFileSync(path.join(ROOT, 'i18n.js'), 'utf8');

// 1. social.js guards navigate(), openComposer(), and data loaders when unauthenticated
assert.ok(socialJs.includes('function navigate(view){if(!state.user||!state.profile){'), 'navigate() must guard null state.user/state.profile');
assert.ok(socialJs.includes('function openComposer(type){if(!state.user||!state.profile){'), 'openComposer() must guard null state.user/state.profile');
assert.ok(socialJs.includes('async function loadCreators(){if(!state.user)return;'), 'loadCreators() must guard null state.user');
assert.ok(socialJs.includes('async function loadSaved(){if(!state.user)return;'), 'loadSaved() must guard null state.user');
assert.ok(socialJs.includes('async function loadStudio(){\n if(!state.user)return;'), 'loadStudio() must guard null state.user');
assert.ok(socialJs.includes('async function loadNotifications(){if(!state.user)return;'), 'loadNotifications() must guard null state.user');
assert.ok(socialJs.includes('async function loadConversations(){\n if(!state.user)return;'), 'loadConversations() must guard null state.user');

// 2. social.html mediaImagePreview has non-empty valid data URI src (no naturalWidth===0 broken image)
assert.ok(socialHtml.includes('id="mediaImagePreview" src="data:image/gif;base64,'), 'mediaImagePreview must have inline transparent GIF src');

// 3. i18n.js contains Uzbek/Russian translations for live QA English leaks
for (const key of [
  'Reset password page',
  'Please sign in to create a post.',
  'By creating an account, you agree to the',
  'AIVANTA · PLANS · DEMO',
  'Secure checkout.',
  '/ forever',
  'No activation fee'
]) {
  assert.ok(i18nJs.includes(JSON.stringify(key)), `i18n.js must translate: ${key}`);
}

console.log('PASS: all 15 live-browser QA regression assertions passed');
