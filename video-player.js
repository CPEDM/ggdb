(function () {
  'use strict';

  var DEFAULT_GAS_API_URL = 'https://script.google.com/macros/s/AKfycby_BNI89e4ER03u9B2JRlL5cM8y8gpPjzBetjRRfELx0828Gc_ZNW5H6NWNeX7XB9qwwQ/exec';
  var API_URL_STORAGE_KEY = 'gyeongwa_gas_api_url_v1';
  var VIDEO_CACHE_PREFIX = 'gyeongwa_video_cache_v1_';

  var opts = (window.GYEONGWA_VIDEO_OPTS && typeof window.GYEONGWA_VIDEO_OPTS === 'object')
    ? window.GYEONGWA_VIDEO_OPTS
    : {};

  var channelId = '';
  var gasApiUrl = '';
  var currentState = {
    channelId: 'video1',
    enabled: true,
    urls: [],
    fit: 'cover',
    muted: true,
    rotate: 0,
    caption: ''
  };

  var activeIdx = 0; // 0: videoA, 1: videoB
  var playlistIndex = 0;
  var lastPlaylistSig = '';
  var userUnmutedOnce = false;
  var idleTimer = null;
  var toastTimer = null;
  var retryTimer = null;
  var pollTimer = null;
  var lastStageTapMs = 0;

  var els = {};

  function getQueryParam(name) {
    try {
      var s = window.location.search || '';
      if (!s || s.length < 2) return '';
      var pairs = s.substring(1).split('&');
      for (var i = 0; i < pairs.length; i++) {
        var kv = pairs[i].split('=');
        if (decodeURIComponent(kv[0] || '') === name) {
          return decodeURIComponent((kv[1] || '').replace(/\+/g, ' '));
        }
      }
    } catch (e) {}
    return '';
  }

  function saveLocal(key, val) {
    try { window.localStorage.setItem(key, val); } catch (e) {}
  }

  function loadLocal(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }

  function showToast(msg, ms) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.className = 'vp-toast';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.className = 'vp-toast hidden';
    }, ms || 4000);
  }

  function mountDom() {
    var root = document.getElementById('videoRoot');
    if (!root) return false;
    root.innerHTML =
      '<div id="vpStage" class="vp-stage">' +
        '<video id="vpVideoA" class="vp-video is-active fit-cover" playsinline webkit-playsinline muted preload="auto"></video>' +
        '<video id="vpVideoB" class="vp-video is-standby fit-cover" playsinline webkit-playsinline muted preload="auto"></video>' +
        '<div id="vpStandby" class="vp-standby">' +
          '<div id="vpStandbyBadge" class="vp-standby-badge">견과다방</div>' +
          '<div id="vpStandbyTitle" class="vp-standby-title">영상 불러오는 중...</div>' +
          '<div id="vpStandbyDesc" class="vp-standby-desc">구글 시트 [영상제어] 시트와 연결 중입니다.</div>' +
        '</div>' +
        '<div id="vpCaption" class="vp-caption hidden"></div>' +
        '<div id="vpControls" class="vp-controls">' +
          '<span id="vpChTag" class="vp-ch-tag">video1</span>' +
          '<button id="vpMuteBtn" type="button" class="vp-btn">소리 켜기</button>' +
          '<button id="vpFsBtn" type="button" class="vp-btn">전체화면</button>' +
          '<button id="vpApiBtn" type="button" class="vp-btn warn hidden">시트 연결</button>' +
        '</div>' +
      '</div>' +
      '<div id="vpToast" class="vp-toast hidden"></div>' +
      '<div id="vpModal" class="vp-modal-backdrop hidden">' +
        '<div class="vp-modal-card">' +
          '<div class="vp-modal-title">구글 시트 API 연결 설정</div>' +
          '<div class="vp-modal-desc">Apps Script 웹 앱 URL(https://script.google.com/macros/s/.../exec)을 입력해 주세요.</div>' +
          '<input id="vpApiInput" class="vp-modal-input" type="url" placeholder="https://script.google.com/macros/s/.../exec">' +
          '<div class="vp-modal-actions">' +
            '<button id="vpApiCancel" type="button" class="vp-modal-btn">닫기</button>' +
            '<button id="vpApiSave" type="button" class="vp-modal-btn primary">저장</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    els.stage = document.getElementById('vpStage');
    els.videos = [document.getElementById('vpVideoA'), document.getElementById('vpVideoB')];
    els.standby = document.getElementById('vpStandby');
    els.standbyBadge = document.getElementById('vpStandbyBadge');
    els.standbyTitle = document.getElementById('vpStandbyTitle');
    els.standbyDesc = document.getElementById('vpStandbyDesc');
    els.caption = document.getElementById('vpCaption');
    els.controls = document.getElementById('vpControls');
    els.chTag = document.getElementById('vpChTag');
    els.muteBtn = document.getElementById('vpMuteBtn');
    els.fsBtn = document.getElementById('vpFsBtn');
    els.apiBtn = document.getElementById('vpApiBtn');
    els.toast = document.getElementById('vpToast');
    els.modal = document.getElementById('vpModal');
    els.apiInput = document.getElementById('vpApiInput');
    els.apiCancel = document.getElementById('vpApiCancel');
    els.apiSave = document.getElementById('vpApiSave');
    return true;
  }

  function applyStageLayout() {
    if (!els.stage) return;
    var w = window.innerWidth || 1280;
    var h = window.innerHeight || 720;
    var rot = currentState.rotate || 0;

    if (rot === 90 || rot === 270) {
      els.stage.style.width = h + 'px';
      els.stage.style.height = w + 'px';
      els.stage.style.webkitTransform = 'translate(-50%, -50%) rotate(' + rot + 'deg)';
      els.stage.style.transform = 'translate(-50%, -50%) rotate(' + rot + 'deg)';
    } else {
      els.stage.style.width = '100%';
      els.stage.style.height = '100%';
      els.stage.style.webkitTransform = rot === 180 ? 'translate(-50%, -50%) rotate(180deg)' : 'translate(-50%, -50%)';
      els.stage.style.transform = rot === 180 ? 'translate(-50%, -50%) rotate(180deg)' : 'translate(-50%, -50%)';
    }
  }

  function isInFullscreen() {
    return !!(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement ||
      window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    );
  }

  function updateControlsUi() {
    if (!els.muteBtn || !els.fsBtn) return;
    var activeVid = els.videos[activeIdx];
    var isMuted = activeVid ? !!activeVid.muted : !!currentState.muted;
    els.muteBtn.textContent = isMuted ? '소리 켜기' : '음소거';
    els.fsBtn.className = isInFullscreen() ? 'vp-btn hidden' : 'vp-btn';
    els.apiBtn.className = gasApiUrl ? 'vp-btn warn hidden' : 'vp-btn warn';
    els.chTag.textContent = channelId;
  }

  function wakeControls() {
    if (!els.controls) return;
    els.controls.className = 'vp-controls';
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(function () {
      if (currentState.enabled && currentState.urls.length > 0) {
        els.controls.className = 'vp-controls is-idle';
      }
    }, 4000);
  }

  function toggleFullscreen() {
    var docEl = document.documentElement;
    if (isInFullscreen()) {
      if (document.exitFullscreen) document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      return;
    }
    var req = docEl.requestFullscreen || docEl.webkitRequestFullscreen || docEl.mozRequestFullScreen || docEl.msRequestFullscreen;
    if (req) {
      try {
        var ret = req.call(docEl);
        if (ret && typeof ret.catch === 'function') {
          ret.catch(function () {
            showToast('아이패드는 Safari [공유 ➔ 홈 화면에 추가]로 실행하면 전체화면이 됩니다.', 4500);
          });
        }
      } catch (e) {
        showToast('아이패드는 Safari [공유 ➔ 홈 화면에 추가]로 실행하면 전체화면이 됩니다.', 4500);
      }
    } else {
      showToast('아이패드는 Safari [공유 ➔ 홈 화면에 추가]로 실행하면 전체화면이 됩니다.', 4500);
    }
  }

  function safePlay(videoEl, allowFallbackMute) {
    try {
      var p = videoEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function () {
          if (allowFallbackMute && !videoEl.muted) {
            videoEl.muted = true;
            updateControlsUi();
            showToast('브라우저 정책으로 음소거 재생 중입니다. [소리 켜기]를 눌러 주세요.', 4500);
            try { videoEl.play(); } catch (e2) {}
          }
        });
      }
    } catch (e) {}
  }

  function applyFitClass() {
    var fitCls = (currentState.fit === 'contain') ? 'fit-contain' : 'fit-cover';
    els.videos[0].className = 'vp-video ' + (activeIdx === 0 ? 'is-active ' : 'is-standby ') + fitCls;
    els.videos[1].className = 'vp-video ' + (activeIdx === 1 ? 'is-active ' : 'is-standby ') + fitCls;
  }

  function stopVideos() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    for (var i = 0; i < 2; i++) {
      try {
        els.videos[i].pause();
        els.videos[i].removeAttribute('src');
        els.videos[i].load();
      } catch (e) {}
    }
  }

  function preloadNextVideo() {
    if (currentState.urls.length <= 1) return;
    var standbyIdx = 1 - activeIdx;
    var nextUrlIdx = (playlistIndex + 1) % currentState.urls.length;
    var nextUrl = currentState.urls[nextUrlIdx];
    var standbyEl = els.videos[standbyIdx];
    if (standbyEl.getAttribute('data-url') !== nextUrl) {
      standbyEl.muted = true;
      standbyEl.loop = false;
      standbyEl.setAttribute('data-url', nextUrl);
      standbyEl.src = nextUrl;
      try { standbyEl.load(); } catch (e) {}
    }
  }

  function startPlaylistPlayback() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    var urls = currentState.urls;
    if (!currentState.enabled || urls.length === 0) {
      stopVideos();
      return;
    }

    playlistIndex = 0;
    activeIdx = 0;
    var activeEl = els.videos[0];
    var standbyEl = els.videos[1];

    standbyEl.pause();
    standbyEl.removeAttribute('src');
    standbyEl.removeAttribute('data-url');
    standbyEl.load();

    activeEl.loop = (urls.length === 1);
    activeEl.muted = userUnmutedOnce ? activeEl.muted : !!currentState.muted;
    activeEl.setAttribute('data-url', urls[0]);
    activeEl.src = urls[0];
    applyFitClass();
    safePlay(activeEl, true);
    preloadNextVideo();
  }

  function advancePlaylist() {
    var urls = currentState.urls;
    if (!currentState.enabled || urls.length === 0) return;

    if (urls.length === 1) {
      var onlyEl = els.videos[activeIdx];
      try { onlyEl.currentTime = 0; } catch (e) {}
      safePlay(onlyEl, true);
      return;
    }

    var prevActive = els.videos[activeIdx];
    playlistIndex = (playlistIndex + 1) % urls.length;
    activeIdx = 1 - activeIdx;
    var nextEl = els.videos[activeIdx];
    var targetUrl = urls[playlistIndex];

    if (nextEl.getAttribute('data-url') !== targetUrl) {
      nextEl.setAttribute('data-url', targetUrl);
      nextEl.src = targetUrl;
    }
    nextEl.loop = false;
    nextEl.muted = userUnmutedOnce ? prevActive.muted : !!currentState.muted;
    try { nextEl.currentTime = 0; } catch (e) {}

    applyFitClass();
    safePlay(nextEl, true);

    try { prevActive.pause(); } catch (e2) {}
    setTimeout(function () {
      preloadNextVideo();
    }, 450);
  }

  function bindVideoEvents(vidIdx) {
    var el = els.videos[vidIdx];
    el.onended = function () {
      if (vidIdx === activeIdx) {
        advancePlaylist();
      }
    };
    el.onerror = function () {
      if (vidIdx !== activeIdx || !currentState.enabled || currentState.urls.length === 0) return;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(function () {
        if (currentState.urls.length > 1) {
          advancePlaylist();
        } else {
          try {
            el.src = currentState.urls[0];
            el.load();
            safePlay(el, true);
          } catch (e) {}
        }
      }, 3000);
    };
    el.onstalled = function () {
      if (vidIdx !== activeIdx || !currentState.enabled || currentState.urls.length === 0) return;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(function () {
        if (el.paused && currentState.enabled && currentState.urls.length > 0) {
          safePlay(el, true);
        }
      }, 4000);
    };
  }

  function renderVideoState() {
    applyStageLayout();

    if (currentState.caption && currentState.enabled && currentState.urls.length > 0) {
      els.caption.textContent = currentState.caption;
      els.caption.className = 'vp-caption';
    } else {
      els.caption.className = 'vp-caption hidden';
    }

    if (!currentState.enabled) {
      els.standbyBadge.textContent = '견과다방 · ' + channelId;
      els.standbyTitle.textContent = '모니터 대기 중';
      els.standbyDesc.textContent = '구글 시트 [영상제어] 탭에서 ' + channelId + '의 활성 체크박스를 켜면 재생됩니다.';
      els.standby.className = 'vp-standby';
    } else if (currentState.urls.length === 0) {
      els.standbyBadge.textContent = '견과다방 · ' + channelId;
      els.standbyTitle.textContent = '재생할 영상 주소가 없습니다';
      els.standbyDesc.textContent = '구글 시트 [영상제어] 탭의 ' + channelId + ' 행에 Cloudflare R2 영상 URL(https://...mp4)을 입력해 주세요.';
      els.standby.className = 'vp-standby';
    } else {
      els.standby.className = 'vp-standby hidden';
    }

    var playlistSig = [
      currentState.enabled ? '1' : '0',
      currentState.urls.join('\n')
    ].join('|');

    if (playlistSig !== lastPlaylistSig) {
      lastPlaylistSig = playlistSig;
      startPlaylistPlayback();
    } else {
      // URL 목록이 그대로면 영상을 재시작하지 않고 비율/음소거만 부드럽게 반영
      applyFitClass();
      if (!userUnmutedOnce && els.videos[activeIdx]) {
        els.videos[activeIdx].muted = !!currentState.muted;
      }
    }

    updateControlsUi();
    wakeControls();
  }

  function applyRemotePayload(data) {
    if (!data || typeof data !== 'object' || !data.channels) return;
    var chData = data.channels[channelId];
    if (!chData) {
      currentState = {
        channelId: channelId,
        enabled: true,
        urls: [],
        fit: 'cover',
        muted: true,
        rotate: 0,
        caption: ''
      };
    } else {
      currentState = {
        channelId: channelId,
        enabled: chData.enabled !== false,
        urls: Array.isArray(chData.urls) ? chData.urls : [],
        fit: chData.fit === 'contain' ? 'contain' : 'cover',
        muted: chData.muted !== false,
        rotate: typeof chData.rotate === 'number' ? chData.rotate : 0,
        caption: String(chData.caption || '')
      };
      saveLocal(VIDEO_CACHE_PREFIX + channelId, JSON.stringify(currentState));
    }
    renderVideoState();
  }

  function buildApiUrl(baseUrl, extra) {
    var sep = (baseUrl.indexOf('?') === -1) ? '?' : '&';
    return baseUrl + sep + 'api=video&ch=' + encodeURIComponent(channelId) + '&t=' + Date.now() + (extra || '');
  }

  function fetchViaJsonp(baseUrl) {
    var cbName = 'gwVideoCb_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
    var scriptEl = document.createElement('script');
    var done = false;

    function cleanup() {
      if (done) return;
      done = true;
      try { delete window[cbName]; } catch (e) { window[cbName] = undefined; }
      if (scriptEl && scriptEl.parentNode) scriptEl.parentNode.removeChild(scriptEl);
    }

    window[cbName] = function (res) {
      cleanup();
      applyRemotePayload(res);
    };

    var t = setTimeout(cleanup, 7000);
    scriptEl.onerror = function () {
      clearTimeout(t);
      cleanup();
    };
    scriptEl.src = buildApiUrl(baseUrl, '&callback=' + encodeURIComponent(cbName));
    (document.head || document.body || document.documentElement).appendChild(scriptEl);
  }

  function pollVideoConfig() {
    if (!gasApiUrl) return;
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', buildApiUrl(gasApiUrl, ''), true);
      xhr.timeout = 7000;
      xhr.onreadystatechange = function () {
        if (xhr.readyState === 4) {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              applyRemotePayload(JSON.parse(xhr.responseText));
              return;
            } catch (e) {}
          }
          fetchViaJsonp(gasApiUrl);
        }
      };
      xhr.ontimeout = function () { fetchViaJsonp(gasApiUrl); };
      xhr.onerror = function () { fetchViaJsonp(gasApiUrl); };
      xhr.send();
    } catch (e) {
      fetchViaJsonp(gasApiUrl);
    }
  }

  function schedulePoll() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(function () {
      pollVideoConfig();
      schedulePoll();
    }, 15000);
  }

  function init() {
    var qCh = String(getQueryParam('ch') || getQueryParam('id') || '').trim();
    channelId = qCh || String(opts.channel || 'video1').trim() || 'video1';

    var qApi = String(getQueryParam('api') || '').trim();
    if (qApi && qApi.indexOf('http') === 0) {
      gasApiUrl = qApi;
      saveLocal(API_URL_STORAGE_KEY, gasApiUrl);
    } else if (opts.apiUrl && String(opts.apiUrl).indexOf('http') === 0) {
      gasApiUrl = String(opts.apiUrl);
    } else if (DEFAULT_GAS_API_URL && DEFAULT_GAS_API_URL.indexOf('http') === 0) {
      gasApiUrl = DEFAULT_GAS_API_URL;
    } else {
      var saved = loadLocal(API_URL_STORAGE_KEY);
      if (saved && saved.indexOf('http') === 0) gasApiUrl = saved;
    }

    if (!mountDom()) return;
    bindVideoEvents(0);
    bindVideoEvents(1);

    var qSrc = String(getQueryParam('src') || '').trim();
    if (qSrc && qSrc.indexOf('http') === 0) {
      currentState.urls = [qSrc];
      currentState.fit = getQueryParam('fit') === 'contain' ? 'contain' : 'cover';
      currentState.rotate = parseInt(getQueryParam('rotate') || '0', 10) || 0;
      renderVideoState();
      return;
    }

    try {
      var cachedRaw = loadLocal(VIDEO_CACHE_PREFIX + channelId);
      if (cachedRaw) {
        var cachedObj = JSON.parse(cachedRaw);
        if (cachedObj && Array.isArray(cachedObj.urls)) {
          currentState = cachedObj;
        }
      }
    } catch (e) {}

    els.muteBtn.onclick = function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      userUnmutedOnce = true;
      var activeEl = els.videos[activeIdx];
      activeEl.muted = !activeEl.muted;
      if (!activeEl.muted) {
        safePlay(activeEl, true);
      }
      updateControlsUi();
      wakeControls();
    };

    els.fsBtn.onclick = function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      toggleFullscreen();
      wakeControls();
    };

    els.apiBtn.onclick = function (ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      els.apiInput.value = gasApiUrl || '';
      els.modal.className = 'vp-modal-backdrop';
    };

    els.apiCancel.onclick = function () {
      els.modal.className = 'vp-modal-backdrop hidden';
    };

    els.apiSave.onclick = function () {
      var v = String(els.apiInput.value || '').trim();
      if (v && v.indexOf('http') !== 0) {
        showToast('올바른 https:// 웹 앱 URL을 입력하세요.', 3500);
        return;
      }
      gasApiUrl = v;
      saveLocal(API_URL_STORAGE_KEY, gasApiUrl);
      els.modal.className = 'vp-modal-backdrop hidden';
      updateControlsUi();
      pollVideoConfig();
    };

    els.stage.onclick = function () {
      wakeControls();
      var now = Date.now();
      if (now - lastStageTapMs < 380) {
        toggleFullscreen();
        lastStageTapMs = 0;
      } else {
        lastStageTapMs = now;
      }
    };

    document.addEventListener('mousemove', wakeControls);
    document.addEventListener('fullscreenchange', updateControlsUi);
    document.addEventListener('webkitfullscreenchange', updateControlsUi);
    window.onresize = applyStageLayout;

    renderVideoState();
    if (gasApiUrl) {
      pollVideoConfig();
      schedulePoll();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
