import type { ObsOverlaySettings } from '../../shared/types';
import { DEFAULT_OBS_SETTINGS, MIN_FONT_SIZE } from '../../shared/validation';

export const OVERLAY_VERSION = 2;

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderOverlayHtml(initialSettings: ObsOverlaySettings = DEFAULT_OBS_SETTINGS): string {
  const initialJson = safeJsonForScript(initialSettings);
  const initialFontSize = Number.isFinite(initialSettings.fontSize)
    ? Math.max(MIN_FONT_SIZE, Math.round(initialSettings.fontSize))
    : DEFAULT_OBS_SETTINGS.fontSize;
  const chatBadges = initialSettings.chatBadges;
  const bodyClasses: string[] = [];
  if (!initialSettings.showTimestamps) {
    bodyClasses.push('hide-timestamps');
  }
  if (!initialSettings.showPlatformBadges) {
    bodyClasses.push('hide-badges');
  }
  if (initialSettings.showChatBadges === false) {
    bodyClasses.push('hide-chat-badges');
  }
  if (chatBadges?.twitch === false) {
    bodyClasses.push('hide-chat-badges-twitch');
  }
  if (chatBadges?.youtube === false) {
    bodyClasses.push('hide-chat-badges-youtube');
  }
  if (chatBadges?.x === false) {
    bodyClasses.push('hide-chat-badges-x');
  }
  const bodyClassAttr = bodyClasses.length > 0 ? ` class="${bodyClasses.join(' ')}"` : '';

  return `<!DOCTYPE html>
<html lang="en" style="--font-size: ${initialFontSize}px;">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>multichat OBS Overlay</title>
<style>
  :root {
    --font-size: ${initialFontSize}px;
  }
  html, body {
    background: transparent !important;
    overflow: hidden;
    margin: 0;
    padding: 0;
    width: 100vw;
    height: 100vh;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: var(--font-size);
    color: #f4f4f5;
    -webkit-font-smoothing: antialiased;
  }
  #chat {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
  }
  #chat-list {
    margin-top: auto;
    display: flex;
    flex-direction: column;
    width: 100%;
    box-sizing: border-box;
    padding: 8px 12px;
    gap: 4px;
  }
  .msg-row {
    line-height: 1.38;
    word-wrap: break-word;
    overflow-wrap: anywhere;
    text-shadow:
      0 1px 2px rgba(0, 0, 0, 0.95),
      0 0 4px rgba(0, 0, 0, 0.85),
      1px 0 1px rgba(0, 0, 0, 0.75),
      -1px 0 1px rgba(0, 0, 0, 0.75);
    padding: 2px 6px;
    border-radius: 4px;
    animation: msg-in 0.16s ease-out;
    transition: opacity 0.45s ease-out;
  }
  .msg-row.fading {
    opacity: 0;
  }
  .msg-row.highlight-superchat {
    background: rgba(245, 158, 11, 0.18);
    border-left: 3px solid var(--highlight-color, #f59e0b);
    padding: 4px 8px;
  }
  .msg-row.highlight-membership {
    background: rgba(34, 197, 94, 0.18);
    border-left: 3px solid var(--highlight-color, #22c55e);
    padding: 4px 8px;
  }
  .msg-ts {
    color: rgba(228, 228, 231, 0.78);
    font-size: 0.82em;
    margin-right: 6px;
    font-variant-numeric: tabular-nums;
  }
  body.hide-timestamps .msg-ts {
    display: none;
  }
  .platform-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.05em;
    height: 1.05em;
    margin-right: 5px;
    vertical-align: -0.15em;
    flex-shrink: 0;
  }
  .platform-badge svg {
    width: 100%;
    height: 100%;
    display: block;
    filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.9));
  }
  body.hide-badges .platform-badge {
    display: none;
  }
  .author-badge {
    height: 1.12em;
    width: auto;
    vertical-align: -0.16em;
    margin-right: 4px;
  }
  .author-badge-svg {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.12em;
    flex-shrink: 0;
  }
  .author-badge-svg svg {
    width: 100%;
    height: 100%;
    display: block;
    filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.9));
  }
  body.hide-chat-badges .author-badge,
  body.hide-chat-badges-twitch .msg-row[data-platform="twitch"] .author-badge,
  body.hide-chat-badges-youtube .msg-row[data-platform="youtube"] .author-badge,
  body.hide-chat-badges-x .msg-row[data-platform="x"] .author-badge {
    display: none;
  }
  .highlight-amount {
    display: inline-block;
    font-size: 0.82em;
    font-weight: 700;
    color: #fef3c7;
    background: rgba(0, 0, 0, 0.45);
    border-radius: 3px;
    padding: 0 5px;
    margin-right: 5px;
    vertical-align: baseline;
  }
  .msg-author {
    font-weight: 700;
  }
  .msg-sep {
    color: rgba(244, 244, 245, 0.75);
    margin-right: 5px;
  }
  .msg-body {
    color: #fafafa;
  }
  .emote-stack {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    vertical-align: middle;
    line-height: 1;
  }
  .emote-img {
    height: 1.65em;
    width: auto;
    max-width: 6em;
    vertical-align: middle;
    object-fit: contain;
  }
  .emote-zw {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    pointer-events: none;
    height: 1.65em;
    width: auto;
    max-width: 6em;
  }
  @keyframes msg-in {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
</style>
</head>
<body${bodyClassAttr}>
<div id="chat" aria-live="polite"><div id="chat-list"></div></div>
<script>
(function () {
  var OVERLAY_VERSION = ${OVERLAY_VERSION};
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var chatEl = document.getElementById('chat');
  var chatListEl = document.getElementById('chat-list') || chatEl;
  var currentSettings = ${initialJson};
  var entries = [];
  var entryById = Object.create(null);
  var eventSource = null;
  var reconnectTimer = null;
  var reconnectDelay = 1000;

  function scrollToBottom() {
    if (!chatEl) {
      return;
    }
    chatEl.scrollTop = chatEl.scrollHeight;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () {
        if (chatEl) {
          chatEl.scrollTop = chatEl.scrollHeight;
        }
      });
    }
  }

  var DEFAULT_AUTHOR_COLORS = {
    twitch: '#bf94ff',
    youtube: '#ff8a8a',
    x: '#e4e4e7'
  };

  function isSafeUrl(url) {
    return typeof url === 'string' && /^https?:\\/\\//i.test(url);
  }

  function isSafeColor(color) {
    return typeof color === 'string' &&
      /^(#[0-9a-fA-F]{3,8}|rgb\\(\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*\\)|rgba\\(\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*\\d{1,3}\\s*,\\s*(0|1|0?\\.\\d+)\\s*\\))$/.test(color.trim());
  }

  function formatTimestamp(ts) {
    var d = new Date(typeof ts === 'number' && isFinite(ts) ? ts : Date.now());
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    return hh + ':' + mm;
  }

  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    var keys = Object.keys(attrs);
    for (var i = 0; i < keys.length; i += 1) {
      el.setAttribute(keys[i], attrs[keys[i]]);
    }
    return el;
  }

  function createPlatformBadge(platform) {
    var wrap = document.createElement('span');
    wrap.className = 'platform-badge platform-' + platform;
    wrap.setAttribute('aria-label', platform);

    var svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    if (platform === 'twitch') {
      svg.appendChild(svgEl('path', {
        fill: '#9146FF',
        d: 'M4.3 2L2 6.3V20h5.2v2h3.4l2.4-2h4.2L22 15.2V2H4.3zm15.7 12.2l-3 3h-5.2l-2.4 2v-2H5.6V4h14.4v10.2z'
      }));
      svg.appendChild(svgEl('rect', { x: '14.5', y: '7', width: '2', height: '5.5', fill: '#FFFFFF' }));
      svg.appendChild(svgEl('rect', { x: '10', y: '7', width: '2', height: '5.5', fill: '#FFFFFF' }));
    } else if (platform === 'youtube') {
      svg.appendChild(svgEl('rect', {
        x: '1.5',
        y: '4.5',
        width: '21',
        height: '15',
        rx: '4',
        fill: '#FF0000'
      }));
      svg.appendChild(svgEl('polygon', {
        points: '10,8.7 16,12 10,15.3',
        fill: '#FFFFFF'
      }));
    } else {
      svg.appendChild(svgEl('path', {
        fill: '#FFFFFF',
        d: 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.451-6.231zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77z'
      }));
    }
    wrap.appendChild(svg);
    return wrap;
  }

  function createRoleBadgeSvg(id, color) {
    var svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
    if (id === 'owner') {
      var ownerFill = isSafeColor(color) ? color.trim() : '#ffd600';
      svg.appendChild(svgEl('path', {
        fill: ownerFill,
        d: 'M3 18h18v2H3v-2zm0-2L5 7l4.5 4L12 5l2.5 6L19 7l2 9H3z'
      }));
      return { svg: svg, defaultLabel: 'Owner' };
    }
    if (id === 'moderator') {
      var modFill = isSafeColor(color) ? color.trim() : '#5e84f1';
      svg.appendChild(svgEl('path', {
        fill: modFill,
        d: 'M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z'
      }));
      return { svg: svg, defaultLabel: 'Moderator' };
    }
    if (id === 'member') {
      var memberFill = isSafeColor(color) ? color.trim() : '#2ba640';
      svg.appendChild(svgEl('path', {
        fill: memberFill,
        d: 'M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.3l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.5z'
      }));
      return { svg: svg, defaultLabel: 'Member' };
    }
    if (id === 'verified') {
      var verifiedFill = isSafeColor(color) ? color.trim() : '#d4d4d8';
      svg.appendChild(svgEl('circle', {
        cx: '12',
        cy: '12',
        r: '10',
        fill: verifiedFill
      }));
      svg.appendChild(svgEl('path', {
        fill: '#18181b',
        d: 'M9.8 16.2L6.2 12.6l1.4-1.4 2.2 2.2 6.6-6.6 1.4 1.4-8 8z'
      }));
      return { svg: svg, defaultLabel: 'Verified' };
    }
    if (id === 'x-verified') {
      var xVerifiedFill = isSafeColor(color) ? color.trim() : '#1d9bf0';
      svg.appendChild(svgEl('path', {
        fill: xVerifiedFill,
        d: 'M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81s-1.26 2.52-.8 3.91c-1.31.67-2.2 1.91-2.2 3.34s.89 2.67 2.2 3.34c-.46 1.39-.21 2.9.8 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34z'
      }));
      svg.appendChild(svgEl('path', {
        fill: '#ffffff',
        d: 'M10.54 16.2L6.8 12.46l1.42-1.42 2.32 2.32 5.24-5.24 1.42 1.42-6.66 6.66z'
      }));
      return { svg: svg, defaultLabel: 'Verified' };
    }
    if (id === 'x-moderator') {
      var xModFill = isSafeColor(color) ? color.trim() : '#00ba7c';
      svg.appendChild(svgEl('path', {
        fill: xModFill,
        d: 'M12 2L4 5.5v6c0 5.1 3.4 9.7 8 11 4.6-1.3 8-5.9 8-11v-6L12 2z'
      }));
      svg.appendChild(svgEl('path', {
        fill: '#ffffff',
        d: 'M10.5 15.2l-2.7-2.7 1.2-1.2 1.5 1.5 4.5-4.5 1.2 1.2-5.7 5.7z'
      }));
      return { svg: svg, defaultLabel: 'Moderator' };
    }
    return null;
  }

  function createAuthorBadge(badge) {
    if (!badge || typeof badge !== 'object') {
      return null;
    }
    var id = typeof badge.id === 'string' ? badge.id : '';
    var rawLabel = typeof badge.label === 'string' ? badge.label.trim() : '';

    if (isSafeUrl(badge.iconUrl)) {
      var badgeImg = document.createElement('img');
      badgeImg.className = 'author-badge';
      badgeImg.src = badge.iconUrl;
      badgeImg.alt = rawLabel;
      badgeImg.title = rawLabel;
      badgeImg.decoding = 'async';
      if (id) {
        badgeImg.setAttribute('data-badge-id', id);
      }
      return badgeImg;
    }

    var roleSvg = createRoleBadgeSvg(id, badge.color);
    if (!roleSvg) {
      return null;
    }

    var wrap = document.createElement('span');
    wrap.className = 'author-badge author-badge-svg';
    if (id) {
      wrap.setAttribute('data-badge-id', id);
    }
    var ariaLabel = rawLabel || roleSvg.defaultLabel;
    wrap.title = ariaLabel;
    wrap.setAttribute('aria-label', ariaLabel);
    wrap.appendChild(roleSvg.svg);
    return wrap;
  }

  function createEmoteImg(emote, className) {
    var img = document.createElement('img');
    img.className = className;
    img.src = emote.url;
    img.alt = typeof emote.name === 'string' ? emote.name : '';
    img.title = typeof emote.name === 'string' ? emote.name : '';
    img.decoding = 'async';
    if (emote.provider) {
      img.setAttribute('data-provider', String(emote.provider));
    }
    if (emote.zeroWidth) {
      img.setAttribute('data-zero-width', 'true');
    }
    return img;
  }

  function renderSegments(container, segments, rawText) {
    var list = Array.isArray(segments) && segments.length > 0
      ? segments
      : (typeof rawText === 'string' && rawText.length > 0 ? [{ type: 'text', text: rawText }] : []);

    var i = 0;
    while (i < list.length) {
      var seg = list[i];
      if (!seg) {
        i += 1;
        continue;
      }
      if (seg.type === 'text') {
        if (typeof seg.text === 'string' && seg.text.length > 0) {
          container.appendChild(document.createTextNode(seg.text));
        }
        i += 1;
        continue;
      }
      if (seg.type === 'emote' && seg.emote && isSafeUrl(seg.emote.url)) {
        var overlays = [];
        var lookahead = i + 1;
        while (lookahead < list.length) {
          var next = list[lookahead];
          if (
            next &&
            next.type === 'emote' &&
            next.emote &&
            next.emote.zeroWidth &&
            isSafeUrl(next.emote.url)
          ) {
            overlays.push(next.emote);
            lookahead += 1;
            continue;
          }
          if (
            next &&
            next.type === 'text' &&
            typeof next.text === 'string' &&
            next.text.trim() === '' &&
            lookahead + 1 < list.length
          ) {
            var afterSpace = list[lookahead + 1];
            if (
              afterSpace &&
              afterSpace.type === 'emote' &&
              afterSpace.emote &&
              afterSpace.emote.zeroWidth &&
              isSafeUrl(afterSpace.emote.url)
            ) {
              overlays.push(afterSpace.emote);
              lookahead += 2;
              continue;
            }
          }
          break;
        }

        if (overlays.length > 0) {
          var stack = document.createElement('span');
          stack.className = 'emote-stack';
          stack.appendChild(createEmoteImg(seg.emote, 'emote-img emote-base'));
          for (var j = 0; j < overlays.length; j += 1) {
            stack.appendChild(createEmoteImg(overlays[j], 'emote-img emote-zw'));
          }
          container.appendChild(stack);
          i = lookahead;
        } else {
          container.appendChild(createEmoteImg(seg.emote, 'emote-img emote-base'));
          i += 1;
        }
        continue;
      }
      if (seg.type === 'emote' && seg.emote && typeof seg.emote.name === 'string') {
        container.appendChild(document.createTextNode(seg.emote.name));
      }
      i += 1;
    }
  }

  function clearEntryTimers(entry) {
    if (entry.fadeTimer !== null) {
      clearTimeout(entry.fadeTimer);
      entry.fadeTimer = null;
    }
    if (entry.removeTimer !== null) {
      clearTimeout(entry.removeTimer);
      entry.removeTimer = null;
    }
  }

  function removeEntry(entry) {
    clearEntryTimers(entry);
    if (entry.el.parentNode) {
      entry.el.parentNode.removeChild(entry.el);
    }
    var idx = entries.indexOf(entry);
    if (idx !== -1) {
      entries.splice(idx, 1);
    }
    if (entryById[entry.key] === entry) {
      delete entryById[entry.key];
    }
  }

  function clearAllEntries() {
    while (entries.length > 0) {
      removeEntry(entries[0]);
    }
  }

  function scheduleFade(entry) {
    clearEntryTimers(entry);
    entry.el.classList.remove('fading');
    var seconds = Number(currentSettings.fadeAfterSeconds) || 0;
    if (seconds <= 0) {
      return;
    }
    var elapsed = Date.now() - entry.addedAt;
    var remaining = Math.max(0, seconds * 1000 - elapsed);
    entry.fadeTimer = setTimeout(function () {
      entry.fadeTimer = null;
      entry.el.classList.add('fading');
      entry.removeTimer = setTimeout(function () {
        entry.removeTimer = null;
        removeEntry(entry);
      }, 450);
    }, remaining);
  }

  function trimMessages() {
    var limit = Math.max(1, Number(currentSettings.maxMessages) || 40);
    while (entries.length > limit) {
      removeEntry(entries[0]);
    }
  }

  function applySettings(next) {
    if (!next || typeof next !== 'object') {
      return;
    }
    var mergedChatBadges = Object.assign(
      { twitch: true, youtube: true, x: true },
      currentSettings && currentSettings.chatBadges && typeof currentSettings.chatBadges === 'object'
        ? currentSettings.chatBadges
        : {},
      next.chatBadges && typeof next.chatBadges === 'object' ? next.chatBadges : {}
    );
    currentSettings = Object.assign({}, currentSettings, next, {
      chatBadges: mergedChatBadges
    });
    var parsedFont = Number(currentSettings.fontSize);
    var fontSize = Math.max(8, Math.round(isFinite(parsedFont) && parsedFont > 0 ? parsedFont : ${DEFAULT_OBS_SETTINGS.fontSize}));
    document.documentElement.style.setProperty('--font-size', fontSize + 'px');
    document.body.classList.toggle('hide-timestamps', !currentSettings.showTimestamps);
    document.body.classList.toggle('hide-badges', !currentSettings.showPlatformBadges);
    document.body.classList.toggle('hide-chat-badges', currentSettings.showChatBadges === false);
    document.body.classList.toggle('hide-chat-badges-twitch', mergedChatBadges.twitch === false);
    document.body.classList.toggle('hide-chat-badges-youtube', mergedChatBadges.youtube === false);
    document.body.classList.toggle('hide-chat-badges-x', mergedChatBadges.x === false);
    trimMessages();
    for (var i = 0; i < entries.length; i += 1) {
      scheduleFade(entries[i]);
    }
  }

  function appendMessage(msg) {
    if (!msg || typeof msg !== 'object') {
      return;
    }
    var platform = typeof msg.platform === 'string' ? msg.platform : 'twitch';
    var id = typeof msg.id === 'string' ? msg.id : String(Date.now() + '-' + Math.random());
    var key = platform + ':' + id;
    if (entryById[key]) {
      return;
    }

    var row = document.createElement('div');
    row.className = 'msg-row';
    row.setAttribute('data-msg-id', id);
    row.setAttribute('data-platform', platform);

    if (msg.highlight && typeof msg.highlight === 'object') {
      if (msg.highlight.kind === 'superchat') {
        row.classList.add('highlight-superchat');
      } else if (msg.highlight.kind === 'membership') {
        row.classList.add('highlight-membership');
      }
      if (isSafeColor(msg.highlight.color)) {
        row.style.setProperty('--highlight-color', msg.highlight.color.trim());
      }
    }

    var tsEl = document.createElement('span');
    tsEl.className = 'msg-ts';
    tsEl.appendChild(document.createTextNode(formatTimestamp(msg.timestamp)));
    row.appendChild(tsEl);

    row.appendChild(createPlatformBadge(platform));

    if (Array.isArray(msg.badges)) {
      for (var b = 0; b < msg.badges.length; b += 1) {
        var badgeEl = createAuthorBadge(msg.badges[b]);
        if (badgeEl) {
          row.appendChild(badgeEl);
        }
      }
    }

    if (msg.highlight && typeof msg.highlight.amount === 'string' && msg.highlight.amount.trim()) {
      var amtEl = document.createElement('span');
      amtEl.className = 'highlight-amount';
      amtEl.appendChild(document.createTextNode(msg.highlight.amount.trim()));
      row.appendChild(amtEl);
    }

    var authorEl = document.createElement('span');
    authorEl.className = 'msg-author';
    var displayName =
      typeof msg.authorDisplayName === 'string' && msg.authorDisplayName
        ? msg.authorDisplayName
        : (typeof msg.authorName === 'string' ? msg.authorName : 'unknown');
    authorEl.appendChild(document.createTextNode(displayName));
    authorEl.style.color = isSafeColor(msg.authorColor)
      ? msg.authorColor.trim()
      : (DEFAULT_AUTHOR_COLORS[platform] || '#e4e4e7');
    row.appendChild(authorEl);

    var sepEl = document.createElement('span');
    sepEl.className = 'msg-sep';
    sepEl.appendChild(document.createTextNode(':'));
    row.appendChild(sepEl);

    var bodyEl = document.createElement('span');
    bodyEl.className = 'msg-body';
    renderSegments(bodyEl, msg.segments, msg.rawText);
    row.appendChild(bodyEl);

    chatListEl.appendChild(row);

    var entry = {
      key: key,
      id: id,
      platform: platform,
      authorName: typeof msg.authorName === 'string' ? msg.authorName.toLowerCase() : '',
      el: row,
      addedAt: Date.now(),
      fadeTimer: null,
      removeTimer: null
    };
    entries.push(entry);
    entryById[key] = entry;
    trimMessages();
    scheduleFade(entry);
    scrollToBottom();
  }

  function handleDelete(ev) {
    if (!ev || typeof ev !== 'object' || typeof ev.platform !== 'string') {
      return;
    }
    var targetAuthor = typeof ev.authorName === 'string' ? ev.authorName.toLowerCase() : null;
    var toRemove = [];
    for (var i = 0; i < entries.length; i += 1) {
      var entry = entries[i];
      if (entry.platform !== ev.platform) {
        continue;
      }
      if (typeof ev.messageId === 'string' && ev.messageId) {
        if (entry.id === ev.messageId) {
          toRemove.push(entry);
        }
      } else if (targetAuthor) {
        if (entry.authorName === targetAuthor) {
          toRemove.push(entry);
        }
      } else {
        toRemove.push(entry);
      }
    }
    for (var r = 0; r < toRemove.length; r += 1) {
      removeEntry(toRemove[r]);
    }
  }

  function parseEventData(event) {
    try {
      return JSON.parse(event.data);
    } catch (_err) {
      return null;
    }
  }

  function scheduleReconnect() {
    if (reconnectTimer !== null) {
      return;
    }
    var delay = reconnectDelay;
    reconnectDelay = Math.min(reconnectDelay * 2, 10000);
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function connect() {
    if (typeof EventSource === 'undefined') {
      return;
    }
    if (eventSource) {
      try {
        eventSource.close();
      } catch (_err) {
        // ignore
      }
      eventSource = null;
    }
    var es = new EventSource('/events');
    eventSource = es;

    es.onopen = function () {
      reconnectDelay = 1000;
    };

    es.addEventListener('init', function (event) {
      var payload = parseEventData(event);
      if (!payload) {
        return;
      }
      if (
        typeof payload.overlayVersion === 'number' &&
        payload.overlayVersion !== OVERLAY_VERSION &&
        typeof window.location !== 'undefined' &&
        typeof window.location.reload === 'function'
      ) {
        window.location.reload();
        return;
      }
      clearAllEntries();
      if (payload.settings) {
        applySettings(payload.settings);
      }
      if (Array.isArray(payload.messages)) {
        for (var i = 0; i < payload.messages.length; i += 1) {
          appendMessage(payload.messages[i]);
        }
      }
      scrollToBottom();
    });

    es.addEventListener('message', function (event) {
      var msg = parseEventData(event);
      if (msg) {
        appendMessage(msg);
      }
    });

    es.addEventListener('delete', function (event) {
      var ev = parseEventData(event);
      if (ev) {
        handleDelete(ev);
      }
    });

    es.addEventListener('settings', function (event) {
      var nextSettings = parseEventData(event);
      if (nextSettings) {
        applySettings(nextSettings);
        scrollToBottom();
      }
    });

    es.onerror = function () {
      if (es.readyState === 2) {
        scheduleReconnect();
      }
    };
  }

  if (chatListEl) {
    chatListEl.addEventListener('load', scrollToBottom, true);
    if (typeof ResizeObserver === 'function') {
      var ro = new ResizeObserver(scrollToBottom);
      ro.observe(chatListEl);
    }
  }
  window.addEventListener('resize', scrollToBottom);

  applySettings(currentSettings);
  scrollToBottom();
  connect();
})();
</script>
</body>
</html>`;
}
