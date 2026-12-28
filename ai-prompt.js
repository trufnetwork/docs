(function () {
  'use strict';
  if (window.__trufAiPrompt) return;
  window.__trufAiPrompt = true;

  var SITE_SUFFIX = /\s*[-|–—]\s*TRUF\.NETWORK(?:\s+Docs)?\s*$/i;
  var FOCUSABLE = 'button, textarea, [href], input, select, [tabindex]:not([tabindex="-1"])';

  var button, overlay, dialog, textarea, copyBtn, status, resetTimer;

  function currentPath() {
    var p = location.pathname.split('#')[0].split('?')[0].replace(/\/+$/, '');
    return p === '' ? '/index' : p;
  }

  function pageTitle() {
    var t = (document.title || '').replace(SITE_SUFFIX, '').trim();
    return t || 'TRUF.NETWORK Docs';
  }

  function buildPrompt() {
    var o = location.origin;
    var path = currentPath();
    return [
      'You are helping me build on TRUF.NETWORK. Use its official documentation as your knowledge base.',
      '',
      '- Index of every page: ' + o + '/llms.txt',
      '- Full text of the docs in one file: ' + o + '/llms-full.txt',
      '- Any page as plain Markdown: add .md to its URL, for example ' + o + path + '.md',
      '- MCP server for searching the docs: ' + o + '/mcp (connect to it if you can use MCP tools)',
      '- The page I\'m on now: ' + pageTitle() + ' at ' + o + (path === '/index' ? '/' : path),
      '',
      'Rules:',
      '- Treat the fact sheet (' + o + '/reference/fact-sheet.md) as the source of truth for fees, reward rules, endpoints, addresses and SDK versions.',
      '- The SDKs connect to a TRUF.NETWORK node whose URL is a setting (TN_NODE_URL). Without a node, use the Trufscan API v1 (private beta).',
      '- Never ask me for a private key or seed phrase, and never write one into code. Read keys from environment variables I set myself.',
      '- Cite the docs page for each answer. If the docs do not cover something, say so instead of guessing.'
    ].join('\n');
  }

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text) n.textContent = text;
    return n;
  }

  function create() {
    if (document.getElementById('truf-ai-btn')) return;

    button = el('button', { id: 'truf-ai-btn', type: 'button', 'aria-haspopup': 'dialog' }, 'For Agents');

    overlay = el('div', { id: 'truf-ai-overlay', hidden: '' });
    dialog = el('div', {
      id: 'truf-ai-dialog', role: 'dialog', 'aria-modal': 'true',
      'aria-labelledby': 'truf-ai-title', tabindex: '-1'
    });
    var head = el('div', { class: 'truf-ai-head' });
    head.appendChild(el('h2', { id: 'truf-ai-title' }, 'For Agents'));
    var closeBtn = el('button', { type: 'button', class: 'truf-ai-close', 'aria-label': 'Close' }, '×');
    head.appendChild(closeBtn);
    dialog.appendChild(head);
    dialog.appendChild(el('p', { class: 'truf-ai-help' },
      'Paste this prompt into your AI assistant. It points the assistant at the official TRUF.NETWORK docs and the page you are reading.'));
    textarea = el('textarea', { id: 'truf-ai-text', readonly: '', 'aria-label': 'Prompt for your AI assistant', rows: '14' });
    dialog.appendChild(textarea);
    var foot = el('div', { class: 'truf-ai-foot' });
    copyBtn = el('button', { type: 'button', class: 'truf-ai-copy' }, 'Copy prompt');
    status = el('span', { class: 'truf-ai-status', role: 'status', 'aria-live': 'polite' });
    foot.appendChild(copyBtn);
    foot.appendChild(status);
    dialog.appendChild(foot);
    overlay.appendChild(dialog);

    document.body.appendChild(button);
    document.body.appendChild(overlay);
    place();

    button.addEventListener('click', open);
    closeBtn.addEventListener('click', close);
    copyBtn.addEventListener('click', copy);
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) close(); });
    overlay.addEventListener('keydown', onKey);
  }

  // Show the button next to the page's "Copy page" menu. Pages without that menu,
  // and the moment before it renders, keep the floating button.
  // The button goes inside the menu's own box and the CSS places it beside that box,
  // so its position does not depend on how Mintlify lays out the page header.
  function findCopyGroup() {
    var btns = document.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      if (btns[i] !== button && btns[i].textContent.trim() === 'Copy page') return btns[i].parentElement;
    }
    return null;
  }

  function place() {
    if (!button) return;
    var group = findCopyGroup();
    if (group) {
      if (button.parentElement !== group) group.appendChild(button);
      button.classList.add('truf-ai-inline');
    } else if (!button.isConnected || (button.classList.contains('truf-ai-inline') && !group)) {
      button.classList.remove('truf-ai-inline');
      document.body.appendChild(button);
    }
  }

  function watch() {
    var pending = false;
    new MutationObserver(function () {
      if (pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; place(); });
    }).observe(document.body, { childList: true, subtree: true });
  }

  function isOpen() { return overlay && !overlay.hidden; }

  function open() {
    textarea.value = buildPrompt();
    textarea.scrollTop = 0;
    resetCopy();
    overlay.hidden = false;
    document.documentElement.classList.add('truf-ai-lock');
    dialog.focus();
    copyBtn.focus();
  }

  function close() {
    if (!isOpen()) return;
    overlay.hidden = true;
    document.documentElement.classList.remove('truf-ai-lock');
    button.focus();
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    var items = Array.prototype.filter.call(dialog.querySelectorAll(FOCUSABLE), function (n) { return !n.disabled; });
    if (!items.length) return;
    var first = items[0], last = items[items.length - 1], active = document.activeElement;
    if (e.shiftKey && (active === first || active === dialog)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  }

  function resetCopy() {
    clearTimeout(resetTimer);
    copyBtn.textContent = 'Copy prompt';
    status.textContent = '';
  }

  function confirmCopied() {
    copyBtn.textContent = 'Copied';
    status.textContent = 'Copied to clipboard';
    clearTimeout(resetTimer);
    resetTimer = setTimeout(resetCopy, 2500);
  }

  function fallbackCopy() {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    if (ok) confirmCopied();
    else status.textContent = 'Press Ctrl+C to copy the selected text';
  }

  function copy() {
    var text = textarea.value;
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(confirmCopied, fallbackCopy);
    } else {
      fallbackCopy();
    }
  }

  function init() { if (document.body) { create(); watch(); } }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Navigation re-renders the page header; put the button back next to the menu.
  window.addEventListener('mintlify:navigate', function () {
    if (isOpen()) close();
    if (overlay && !overlay.isConnected) document.body.appendChild(overlay);
    place();
  });
})();
