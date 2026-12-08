/* ==========================================================================
   Audio Viewer & Basic WAV Editor for AzForge Playground
   Formats: .ogg, .wav, .mp3, .flac (Web Audio decode + pure-JS WAV/OGG meta,
            Waveform / Stereo / FFT Spectrogram, region select, WAV export)
   ========================================================================== */
(function (root, factory) {
  var mod = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = mod;
  }
  if (root) {
    root.AzAudioCodec = mod;
    if (root.AzCustomEditors && typeof document !== "undefined") {
      mod._registerEditor(root);
    }
  }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function () {
  "use strict";

  var AUDIO_EXTS = { ".ogg": true, ".wav": true, ".mp3": true, ".flac": true };
  var FFT_SIZE = 1024;
  var MAX_SPECTRO_SLICES = 900;
  var WAVE_BINS = 4096;

  function toU8(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return new Uint8Array(0);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function formatTime(sec, showMs) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    var mins = Math.floor(sec / 60);
    var rem = sec - mins * 60;
    var s = Math.floor(rem);
    var base = String(mins).padStart(2, "0") + ":" + String(s).padStart(2, "0");
    if (!showMs) return base;
    var ms = Math.floor((rem - s) * 1000);
    return base + "." + String(ms).padStart(3, "0");
  }

  function linearToDb(v) {
    if (!Number.isFinite(v) || v <= 1e-6) return -120;
    return 20 * Math.log10(v);
  }

  /* ---------- Pure-JS Header Metadata Parsers (WAV / OGG Vorbis) ---------- */
  function parseAudioHeader(input, ext) {
    var u8 = toU8(input);
    var e = String(ext || "").toLowerCase();
    var info = { format: e ? e.slice(1).toUpperCase() : "AUDIO", channels: 0, sampleRate: 0, bitDepth: 0, bitrateKbps: 0, codec: "" };
    if (u8.length < 12) return info;
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

    // RIFF WAVE
    if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 &&
        u8[8] === 0x57 && u8[9] === 0x41 && u8[10] === 0x56 && u8[11] === 0x45) {
      info.format = "WAV";
      var off = 12;
      while (off + 8 <= u8.length) {
        var id = String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);
        var sz = dv.getUint32(off + 4, true);
        if (id === "fmt " && off + 8 + 16 <= u8.length) {
          var fmtTag = dv.getUint16(off + 8, true);
          info.channels = dv.getUint16(off + 10, true);
          info.sampleRate = dv.getUint32(off + 12, true);
          var byteRate = dv.getUint32(off + 16, true);
          info.bitDepth = dv.getUint16(off + 22, true);
          info.bitrateKbps = byteRate ? Math.round((byteRate * 8) / 1000) : 0;
          info.codec = fmtTag === 1 ? "PCM" : (fmtTag === 3 ? "IEEE Float" : ("Tag 0x" + fmtTag.toString(16)));
          break;
        }
        off += 8 + sz + (sz & 1);
      }
      return info;
    }

    // OggS + Vorbis identification header (\x01vorbis)
    if (u8[0] === 0x4F && u8[1] === 0x67 && u8[2] === 0x67 && u8[3] === 0x53 && u8.length >= 58) {
      info.format = "OGG";
      var lim = Math.min(u8.length - 30, 128);
      for (var i = 26; i < lim; i++) {
        if (u8[i] === 0x01 && u8[i + 1] === 0x76 && u8[i + 2] === 0x6F && u8[i + 3] === 0x72 &&
            u8[i + 4] === 0x62 && u8[i + 5] === 0x69 && u8[i + 6] === 0x73) {
          info.codec = "Vorbis";
          info.channels = u8[i + 11];
          info.sampleRate = dv.getUint32(i + 12, true);
          var nom = dv.getInt32(i + 20, true);
          if (nom > 0) info.bitrateKbps = Math.round(nom / 1000);
          break;
        }
      }
      return info;
    }

    // fLaC
    if (u8[0] === 0x66 && u8[1] === 0x4C && u8[2] === 0x61 && u8[3] === 0x43 && u8.length >= 26) {
      info.format = "FLAC";
      info.codec = "FLAC";
      var sr = (u8[18] << 12) | (u8[19] << 4) | (u8[20] >> 4);
      info.sampleRate = sr;
      info.channels = ((u8[20] >> 1) & 7) + 1;
      info.bitDepth = (((u8[20] & 1) << 4) | (u8[21] >> 4)) + 1;
      return info;
    }

    return info;
  }

  /* ---------- Pure-JS 16-bit PCM WAV Encoder ---------- */
  function encodeWavPcm16(channelArrays, sampleRate) {
    var numCh = channelArrays.length;
    var numFrames = numCh > 0 ? channelArrays[0].length : 0;
    var bytesPerSample = 2;
    var blockAlign = numCh * bytesPerSample;
    var dataBytes = numFrames * blockAlign;
    var out = new Uint8Array(44 + dataBytes);
    var dv = new DataView(out.buffer);
    function putAscii(off, str) {
      for (var i = 0; i < str.length; i++) out[off + i] = str.charCodeAt(i);
    }
    putAscii(0, "RIFF");
    dv.setUint32(4, 36 + dataBytes, true);
    putAscii(8, "WAVE");
    putAscii(12, "fmt ");
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true); // PCM
    dv.setUint16(22, numCh, true);
    dv.setUint32(24, sampleRate >>> 0, true);
    dv.setUint32(28, (sampleRate * blockAlign) >>> 0, true);
    dv.setUint16(32, blockAlign, true);
    dv.setUint16(34, 16, true);
    putAscii(36, "data");
    dv.setUint32(40, dataBytes, true);

    var p = 44;
    for (var f = 0; f < numFrames; f++) {
      for (var c = 0; c < numCh; c++) {
        var s = clamp(channelArrays[c][f] || 0, -1, 1);
        dv.setInt16(p, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
        p += 2;
      }
    }
    return out;
  }

  /* ---------- Waveform Peaks, Stats & Radix-2 FFT Spectrogram ---------- */
  function computeStats(channelArrays) {
    var peak = 0;
    var sumSq = 0;
    var count = 0;
    for (var c = 0; c < channelArrays.length; c++) {
      var arr = channelArrays[c];
      for (var i = 0; i < arr.length; i++) {
        var v = arr[i];
        var a = v < 0 ? -v : v;
        if (a > peak) peak = a;
        sumSq += v * v;
      }
      count += arr.length;
    }
    var rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    return {
      peak: peak,
      rms: rms,
      peakDb: linearToDb(peak),
      rmsDb: linearToDb(rms)
    };
  }

  function buildPeaks(samples, binCount) {
    var len = samples.length;
    var bins = Math.min(binCount || WAVE_BINS, Math.max(1, len));
    var minArr = new Float32Array(bins);
    var maxArr = new Float32Array(bins);
    var rmsArr = new Float32Array(bins);
    var step = len / bins;
    for (var b = 0; b < bins; b++) {
      var s0 = Math.floor(b * step);
      var s1 = Math.max(s0 + 1, Math.min(len, Math.floor((b + 1) * step)));
      var mn = 1, mx = -1, sq = 0;
      for (var i = s0; i < s1; i++) {
        var v = samples[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        sq += v * v;
      }
      minArr[b] = mn;
      maxArr[b] = mx;
      rmsArr[b] = Math.sqrt(sq / (s1 - s0));
    }
    return { count: bins, min: minArr, max: maxArr, rms: rmsArr };
  }

  function mixToMono(channelArrays) {
    var numCh = channelArrays.length;
    if (numCh === 0) return new Float32Array(0);
    if (numCh === 1) return channelArrays[0];
    var len = channelArrays[0].length;
    var out = new Float32Array(len);
    var inv = 1 / numCh;
    for (var i = 0; i < len; i++) {
      var sum = 0;
      for (var c = 0; c < numCh; c++) sum += channelArrays[c][i];
      out[i] = sum * inv;
    }
    return out;
  }

  function fftRadix2(re, im) {
    var n = re.length;
    for (var i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        var tr = re[i]; re[i] = re[j]; re[j] = tr;
        var ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var ang = -2 * Math.PI / len;
      var wLenRe = Math.cos(ang);
      var wLenIm = Math.sin(ang);
      var half = len >> 1;
      for (var k = 0; k < n; k += len) {
        var wRe = 1, wIm = 0;
        for (var m = 0; m < half; m++) {
          var uRe = re[k + m], uIm = im[k + m];
          var vRe = re[k + m + half] * wRe - im[k + m + half] * wIm;
          var vIm = re[k + m + half] * wIm + im[k + m + half] * wRe;
          re[k + m] = uRe + vRe;
          im[k + m] = uIm + vIm;
          re[k + m + half] = uRe - vRe;
          im[k + m + half] = uIm - vIm;
          var nextRe = wRe * wLenRe - wIm * wLenIm;
          wIm = wRe * wLenIm + wIm * wLenRe;
          wRe = nextRe;
        }
      }
    }
  }

  function thermalColor(norm) {
    norm = clamp(norm, 0, 1);
    if (norm < 0.2) {
      var t0 = norm / 0.2;
      return [0, 0, Math.round(t0 * 150)];
    }
    if (norm < 0.4) {
      var t1 = (norm - 0.2) / 0.2;
      return [0, Math.round(t1 * 200), Math.round(150 * (1 - t1))];
    }
    if (norm < 0.6) {
      var t2 = (norm - 0.4) / 0.2;
      return [Math.round(t2 * 255), 200, 0];
    }
    if (norm < 0.8) {
      var t3 = (norm - 0.6) / 0.2;
      return [255, Math.round(200 * (1 - t3 * 0.5)), 0];
    }
    var t4 = (norm - 0.8) / 0.2;
    return [255, Math.round(100 + t4 * 155), Math.round(t4 * 255)];
  }

  function computeSpectrogramRgba(mono, fftSize, maxSlices) {
    var n = fftSize || FFT_SIZE;
    var numBins = n >> 1;
    var len = mono.length;
    if (len === 0) return { width: 1, height: numBins, rgba: new Uint8Array(numBins * 4) };
    var hop = Math.max(n >> 2, Math.ceil(Math.max(1, len - n) / (maxSlices || MAX_SPECTRO_SLICES)));
    var numSlices = Math.max(1, Math.min(maxSlices || MAX_SPECTRO_SLICES, Math.floor(Math.max(0, len - n) / hop) + 1));

    var win = new Float32Array(n);
    for (var w = 0; w < n; w++) win[w] = 0.5 * (1 - Math.cos(2 * Math.PI * w / (n - 1)));

    var re = new Float32Array(n);
    var im = new Float32Array(n);
    var rgba = new Uint8Array(numSlices * numBins * 4);
    var invN = 2 / n;

    for (var s = 0; s < numSlices; s++) {
      var base = s * hop;
      for (var i = 0; i < n; i++) {
        re[i] = (base + i < len ? mono[base + i] : 0) * win[i];
        im[i] = 0;
      }
      fftRadix2(re, im);
      for (var b = 0; b < numBins; b++) {
        var mag = Math.sqrt(re[b] * re[b] + im[b] * im[b]) * invN;
        var db = linearToDb(mag);
        var col = thermalColor((db + 80) / 80);
        var py = numBins - 1 - b;
        var di = (py * numSlices + s) * 4;
        rgba[di] = col[0];
        rgba[di + 1] = col[1];
        rgba[di + 2] = col[2];
        rgba[di + 3] = 255;
      }
    }
    return { width: numSlices, height: numBins, rgba: rgba };
  }

  /* ---------- Basic Audio Transforms ---------- */
  function cloneChannels(ch) {
    return ch.map(function (a) { return new Float32Array(a); });
  }

  function trimChannels(ch, startFrame, endFrame) {
    var len = ch[0] ? ch[0].length : 0;
    var s = clamp(startFrame | 0, 0, len);
    var e = clamp(endFrame | 0, s + 1, len);
    if (s >= e) return cloneChannels(ch);
    return ch.map(function (a) { return new Float32Array(a.subarray(s, e)); });
  }

  function applyGain(ch, gain, startFrame, endFrame) {
    var out = cloneChannels(ch);
    var len = out[0] ? out[0].length : 0;
    var s = startFrame != null ? clamp(startFrame | 0, 0, len) : 0;
    var e = endFrame != null ? clamp(endFrame | 0, s, len) : len;
    for (var c = 0; c < out.length; c++) {
      for (var i = s; i < e; i++) out[c][i] = clamp(out[c][i] * gain, -1, 1);
    }
    return out;
  }

  function applyFade(ch, isIn, startFrame, endFrame) {
    var out = cloneChannels(ch);
    var len = out[0] ? out[0].length : 0;
    var s = startFrame != null ? clamp(startFrame | 0, 0, len) : 0;
    var e = endFrame != null ? clamp(endFrame | 0, s, len) : len;
    var span = Math.max(1, e - s);
    for (var c = 0; c < out.length; c++) {
      for (var i = s; i < e; i++) {
        var t = (i - s) / span;
        out[c][i] *= isIn ? t : (1 - t);
      }
    }
    return out;
  }

  function reverseChannels(ch, startFrame, endFrame) {
    var out = cloneChannels(ch);
    var len = out[0] ? out[0].length : 0;
    var s = startFrame != null ? clamp(startFrame | 0, 0, len) : 0;
    var e = endFrame != null ? clamp(endFrame | 0, s, len) : len;
    for (var c = 0; c < out.length; c++) {
      var l = s, r = e - 1;
      while (l < r) {
        var tmp = out[c][l]; out[c][l] = out[c][r]; out[c][r] = tmp;
        l++; r--;
      }
    }
    return out;
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function isRu(win) {
    if (win.AzI18n && typeof win.AzI18n.getLang === "function") return win.AzI18n.getLang() === "ru";
    return (document.documentElement.lang || "").toLowerCase().indexOf("ru") === 0;
  }

  var AV_ICONS = {
    play: '<polygon points="6,4 20,12 6,20" fill="currentColor" stroke="none"/>',
    pause: '<rect x="5" y="4" width="5" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="5" height="16" rx="1" fill="currentColor" stroke="none"/>',
    stop: '<rect x="5" y="5" width="14" height="14" rx="1.5" fill="currentColor" stroke="none"/>',
    vol: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6"/>',
    mute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'
  };

  function avIcon(name, size) {
    var s = size || 14;
    return '<svg class="aztv-svg" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (AV_ICONS[name] || "") + "</svg>";
  }

  function formatBytesFallback(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
  }

  /* ---------- Editor Registration ---------- */
  function registerEditor(win) {
    function T(ru, en) { return isRu(win) ? ru : en; }

    win.AzCustomEditors.register({
      id: "audio-viewer",
      priority: 18,
      fullWidth: true,
      labelRu: "Аудио",
      labelEn: "Audio",
      match: function (ctx) {
        if (!ctx) return false;
        return !!AUDIO_EXTS[(ctx.ext || "").toLowerCase()];
      },
      render: function (box, ctx) {
        var fmtBytes = ctx.formatBytes || formatBytesFallback;
        var ext = (ctx.ext || ".ogg").toLowerCase();
        var isWav = ext === ".wav";
        var headerMeta = parseAudioHeader(ctx.bytes, ext);
        var disposed = false;

        var st = {
          loaded: false,
          error: "",
          sampleRate: headerMeta.sampleRate || 44100,
          numChannels: headerMeta.channels || 0,
          duration: 0,
          channels: [], // Float32Array[]
          mono: null,
          peaksMono: null,
          peaksL: null,
          peaksR: null,
          stats: { peak: 0, rms: 0, peakDb: -120, rmsDb: -120 },
          mode: "waveform", // waveform | stereo | spectrogram
          zoom: 1,
          scroll: 0, // 0 .. (1 - 1/zoom)
          playing: false,
          playPos: 0, // seconds
          volume: 0.85,
          muted: false,
          loop: false,
          playSel: false,
          selStart: 0, // normalized 0..1
          selEnd: 0,
          hasSel: false,
          showInfo: false,
          showEdit: false,
          dirty: false,
          saving: false,
          undo: []
        };

        var audioCtx = null;
        var srcNode = null;
        var gainNode = null;
        var playStartedAt = 0; // audioCtx.currentTime
        var playOffsetSec = 0;
        var playRangeStart = 0;
        var playRangeEnd = 0;
        var spectroCanvas = null;
        var rafId = 0;
        var viewCanvas = null;
        var viewCtx = null;
        var resizeObs = null;
        var fallbackAudioUrl = "";

        var drag = { mode: null, startX: 0, startScroll: 0, anchorNorm: 0 };

        var root = document.createElement("div");
        root.className = "azce-root azav-root";
        box.innerHTML = "";
        box.appendChild(root);

        function ensureAudioCtx() {
          if (audioCtx) return audioCtx;
          var Ctor = win.AudioContext || win.webkitAudioContext;
          if (!Ctor) return null;
          audioCtx = new Ctor();
          gainNode = audioCtx.createGain();
          gainNode.gain.value = st.muted ? 0 : st.volume;
          gainNode.connect(audioCtx.destination);
          return audioCtx;
        }

        function setDirty(flag) {
          st.dirty = !!flag;
          if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(isWav && st.dirty);
          var btn = root.querySelector("#azavBtnSave");
          if (btn) {
            btn.classList.toggle("is-dirty", st.dirty);
            btn.classList.toggle("is-primary", !st.dirty);
            btn.disabled = st.saving || !st.dirty || !st.loaded;
            btn.textContent = st.dirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save");
          }
        }

        function rebuildWaveCache() {
          st.numChannels = st.channels.length;
          var frames = st.channels[0] ? st.channels[0].length : 0;
          st.duration = st.sampleRate > 0 ? (frames / st.sampleRate) : 0;
          st.mono = mixToMono(st.channels);
          st.peaksMono = buildPeaks(st.mono, WAVE_BINS);
          st.peaksL = st.channels[0] ? buildPeaks(st.channels[0], WAVE_BINS) : null;
          st.peaksR = st.channels[1] ? buildPeaks(st.channels[1], WAVE_BINS) : st.peaksL;
          st.stats = computeStats(st.channels);
          spectroCanvas = null;
          if (st.playPos > st.duration) st.playPos = 0;
        }

        function ensureSpectrogram() {
          if (spectroCanvas || !st.mono) return;
          var sp = computeSpectrogramRgba(st.mono, FFT_SIZE, MAX_SPECTRO_SLICES);
          var c = document.createElement("canvas");
          c.width = sp.width;
          c.height = sp.height;
          var g = c.getContext("2d");
          var id = g.createImageData(sp.width, sp.height);
          id.data.set(sp.rgba);
          g.putImageData(id, 0, 0);
          spectroCanvas = c;
        }

        var duckHeld = false;
        function setGameDuck(on) {
          var duck = win.AzGameAudioDuck;
          if (!duck) return;
          if (on && !duckHeld) {
            duckHeld = true;
            duck.acquire();
          } else if (!on && duckHeld) {
            duckHeld = false;
            duck.release();
          }
        }

        function stopPlayback(resetPos) {
          if (srcNode) {
            try { srcNode.onended = null; srcNode.stop(); srcNode.disconnect(); } catch (_) {}
            srcNode = null;
          }
          if (st.playing && audioCtx) {
            st.playPos = currentPlayheadSec();
          }
          st.playing = false;
          setGameDuck(false);
          if (resetPos) {
            st.playPos = (st.playSel && st.hasSel) ? (Math.min(st.selStart, st.selEnd) * st.duration) : 0;
          }
          updateTransportUi();
          scheduleDraw();
        }

        function currentPlayheadSec() {
          if (!st.playing || !audioCtx || st.duration <= 0) return st.playPos;
          var elapsed = Math.max(0, audioCtx.currentTime - playStartedAt);
          var span = Math.max(0.001, playRangeEnd - playRangeStart);
          if (st.loop) {
            return playRangeStart + ((playOffsetSec - playRangeStart + elapsed) % span);
          }
          return Math.min(playRangeEnd, playOffsetSec + elapsed);
        }

        function startPlayback(fromSec) {
          if (!st.loaded || !st.channels.length || st.duration <= 0) return;
          var ac = ensureAudioCtx();
          if (!ac) return;
          if (ac.state === "suspended") ac.resume().catch(function () {});
          if (srcNode) {
            try { srcNode.onended = null; srcNode.stop(); srcNode.disconnect(); } catch (_) {}
            srcNode = null;
          }

          var buf = ac.createBuffer(st.numChannels, st.channels[0].length, st.sampleRate);
          for (var c = 0; c < st.numChannels; c++) buf.copyToChannel(st.channels[c], c);

          var rStart = 0, rEnd = st.duration;
          if (st.playSel && st.hasSel) {
            var a = Math.min(st.selStart, st.selEnd);
            var b = Math.max(st.selStart, st.selEnd);
            if (b - a > 0.0005) { rStart = a * st.duration; rEnd = b * st.duration; }
          }
          var offset = fromSec != null ? fromSec : st.playPos;
          if (offset < rStart || offset >= rEnd - 0.005) offset = rStart;

          var node = ac.createBufferSource();
          node.buffer = buf;
          node.loop = !!st.loop;
          if (st.loop) {
            node.loopStart = rStart;
            node.loopEnd = rEnd;
          }
          node.connect(gainNode);
          playStartedAt = ac.currentTime;
          playOffsetSec = offset;
          playRangeStart = rStart;
          playRangeEnd = rEnd;
          st.playPos = offset;
          st.playing = true;
          srcNode = node;

          node.onended = function () {
            if (srcNode !== node || disposed) return;
            srcNode = null;
            st.playing = false;
            st.playPos = rStart;
            setGameDuck(false);
            updateTransportUi();
            scheduleDraw();
          };

          // Smooth 25 ms fade-down on game audio, zero delay on preview so the very first tick is audible
          setGameDuck(true);
          if (st.loop) node.start(0, offset);
          else node.start(0, offset, Math.max(0.001, rEnd - offset));

          updateTransportUi();
          scheduleDraw();
        }

        function updateTransportUi() {
          var pBtn = root.querySelector("#azavPlay");
          if (pBtn) {
            pBtn.innerHTML = avIcon(st.playing ? "pause" : "play", 14);
            pBtn.title = st.playing ? T("Пауза (Space)", "Pause (Space)") : T("Воспроизвести (Space)", "Play (Space)");
            pBtn.classList.toggle("is-primary", st.playing);
          }
          var tEl = root.querySelector("#azavTime");
          if (tEl) {
            tEl.textContent = formatTime(currentPlayheadSec(), true) + " / " + formatTime(st.duration, true);
          }
          var selEl = root.querySelector("#azavSelInfo");
          if (selEl) {
            if (st.hasSel && Math.abs(st.selEnd - st.selStart) > 0.0005) {
              var a = Math.min(st.selStart, st.selEnd) * st.duration;
              var b = Math.max(st.selStart, st.selEnd) * st.duration;
              selEl.textContent = formatTime(a, true) + " – " + formatTime(b, true) + " (" + (b - a).toFixed(2) + "s)";
              selEl.classList.remove("hidden");
            } else {
              selEl.textContent = "";
              selEl.classList.add("hidden");
            }
          }
          var clrBtn = root.querySelector("#azavClearSel");
          if (clrBtn) clrBtn.classList.toggle("hidden", !st.hasSel);
          var zEl = root.querySelector("#azavZoomVal");
          if (zEl) zEl.textContent = st.zoom.toFixed(st.zoom >= 10 ? 0 : 1) + "×";
          var sc = root.querySelector("#azavScrollBar");
          if (sc) {
            var maxSc = Math.max(0, 1 - 1 / st.zoom);
            sc.disabled = maxSc <= 0.0001;
            sc.value = maxSc > 0 ? String(Math.round((st.scroll / maxSc) * 1000)) : "0";
          }
        }

        function setZoom(nextZoom, anchorXNorm) {
          var z = clamp(nextZoom, 1, 64);
          var oldSpan = 1 / st.zoom;
          var newSpan = 1 / z;
          var ax = anchorXNorm != null ? clamp(anchorXNorm, 0, 1) : 0.5;
          var worldAtAnchor = st.scroll + ax * oldSpan;
          st.zoom = z;
          st.scroll = clamp(worldAtAnchor - ax * newSpan, 0, Math.max(0, 1 - newSpan));
          updateTransportUi();
          scheduleDraw();
        }

        function visibleRange() {
          var span = 1 / st.zoom;
          var start = clamp(st.scroll, 0, Math.max(0, 1 - span));
          return { start: start, end: Math.min(1, start + span), span: span };
        }

        function xToNorm(px, width) {
          var vr = visibleRange();
          return clamp(vr.start + (px / Math.max(1, width)) * vr.span, 0, 1);
        }

        function normToX(norm, width) {
          var vr = visibleRange();
          return ((norm - vr.start) / vr.span) * width;
        }

        /* ----- Canvas Drawing ----- */
        function scheduleDraw() {
          if (rafId || disposed) return;
          rafId = requestAnimationFrame(function () {
            rafId = 0;
            drawCanvas();
            if (st.playing && !disposed) {
              updateTransportUi();
              scheduleDraw();
            }
          });
        }

        function drawPeakTrack(g, peaks, x, y, w, h, vr, isLight, strokeColor, rmsColor) {
          var mid = y + h * 0.5;
          var half = h * 0.45;
          g.strokeStyle = isLight ? "rgba(15,23,42,0.14)" : "rgba(148,163,184,0.18)";
          g.lineWidth = 1;
          g.beginPath(); g.moveTo(x, mid + 0.5); g.lineTo(x + w, mid + 0.5); g.stroke();

          var total = peaks.count;
          var cols = Math.max(1, Math.floor(w));
          g.fillStyle = strokeColor;
          for (var px = 0; px < cols; px++) {
            var n0 = vr.start + (px / cols) * vr.span;
            var n1 = vr.start + ((px + 1) / cols) * vr.span;
            var b0 = clamp(Math.floor(n0 * total), 0, total - 1);
            var b1 = clamp(Math.ceil(n1 * total), b0 + 1, total);
            var mn = 1, mx = -1;
            for (var b = b0; b < b1; b++) {
              if (peaks.min[b] < mn) mn = peaks.min[b];
              if (peaks.max[b] > mx) mx = peaks.max[b];
            }
            var yTop = mid - mx * half;
            var yBot = mid - mn * half;
            g.fillRect(x + px, yTop, 1, Math.max(1, yBot - yTop));
          }
          g.fillStyle = rmsColor;
          for (var rx = 0; rx < cols; rx++) {
            var rn0 = vr.start + (rx / cols) * vr.span;
            var rn1 = vr.start + ((rx + 1) / cols) * vr.span;
            var rb0 = clamp(Math.floor(rn0 * total), 0, total - 1);
            var rb1 = clamp(Math.ceil(rn1 * total), rb0 + 1, total);
            var rm = 0;
            for (var rb = rb0; rb < rb1; rb++) {
              if (peaks.rms[rb] > rm) rm = peaks.rms[rb];
            }
            var rh = rm * half;
            g.fillRect(x + rx, mid - rh, 1, Math.max(1, rh * 2));
          }
        }

        function pickTickStep(visSec, widthPx) {
          var targetTicks = Math.max(2, Math.floor(widthPx / 72));
          var raw = visSec / targetTicks;
          var steps = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
          for (var i = 0; i < steps.length; i++) if (steps[i] >= raw) return steps[i];
          return Math.ceil(raw / 60) * 60;
        }

        function drawCanvas() {
          if (!viewCanvas || !viewCtx || !st.loaded) return;
          var dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
          var cw = viewCanvas.clientWidth;
          var ch = viewCanvas.clientHeight;
          if (cw <= 0 || ch <= 0) return;
          var tw = Math.round(cw * dpr), th = Math.round(ch * dpr);
          if (viewCanvas.width !== tw || viewCanvas.height !== th) {
            viewCanvas.width = tw; viewCanvas.height = th;
          }

          // Auto-scroll during zoomed playback
          var curSec = currentPlayheadSec();
          if (st.playing && st.zoom > 1 && st.duration > 0) {
            var vr0 = visibleRange();
            var prog = curSec / st.duration;
            if (prog > vr0.start + vr0.span * 0.94 || prog < vr0.start) {
              st.scroll = clamp(prog - vr0.span * 0.12, 0, Math.max(0, 1 - vr0.span));
            }
          }

          var g = viewCtx;
          g.save();
          g.scale(dpr, dpr);
          var isLight = document.body.getAttribute("data-theme") === "light";
          var rulerH = 22;
          var bodyH = Math.max(20, ch - rulerH);
          var vr = visibleRange();

          // Background
          g.fillStyle = isLight ? "#f1f5f9" : "#070d1a";
          g.fillRect(0, 0, cw, ch);

          // Timeline ruler
          g.fillStyle = isLight ? "#e2e8f0" : "#0c1426";
          g.fillRect(0, 0, cw, rulerH);
          g.strokeStyle = isLight ? "#cbd5e1" : "rgba(148,163,184,0.22)";
          g.beginPath(); g.moveTo(0, rulerH - 0.5); g.lineTo(cw, rulerH - 0.5); g.stroke();

          if (st.duration > 0) {
            var visSec = vr.span * st.duration;
            var step = pickTickStep(visSec, cw);
            var tStart = vr.start * st.duration;
            var tEnd = vr.end * st.duration;
            var first = Math.floor(tStart / step) * step;
            g.font = "10px 'JetBrains Mono', monospace";
            g.textBaseline = "top";
            for (var t = first; t <= tEnd + step * 0.01; t += step) {
              if (t < 0) continue;
              var tx = Math.round(normToX(t / st.duration, cw)) + 0.5;
              g.strokeStyle = isLight ? "rgba(15,23,42,0.28)" : "rgba(148,163,184,0.35)";
              g.beginPath(); g.moveTo(tx, rulerH - 6); g.lineTo(tx, rulerH); g.stroke();
              g.strokeStyle = isLight ? "rgba(15,23,42,0.06)" : "rgba(148,163,184,0.07)";
              g.beginPath(); g.moveTo(tx, rulerH); g.lineTo(tx, ch); g.stroke();
              var lbl = step < 1 ? (t.toFixed(step < 0.05 ? 3 : (step < 0.1 ? 2 : 1)) + "s") : formatTime(t, false);
              g.fillStyle = isLight ? "#475569" : "#94a3b8";
              g.fillText(lbl, tx + 3, 4);
            }
          }

          // Wave / Stereo / Spectrogram body
          if (st.mode === "spectrogram") {
            ensureSpectrogram();
            g.fillStyle = "#00000a";
            g.fillRect(0, rulerH, cw, bodyH);
            if (spectroCanvas) {
              var sx = vr.start * spectroCanvas.width;
              var sw = Math.max(1, vr.span * spectroCanvas.width);
              g.imageSmoothingEnabled = true;
              g.drawImage(spectroCanvas, sx, 0, sw, spectroCanvas.height, 0, rulerH, cw, bodyH);
            }
            // Frequency reference lines (from AS AudioViewer)
            var nyq = st.sampleRate * 0.5;
            var freqs = [100, 500, 1000, 2000, 5000, 10000, 20000];
            g.font = "9.5px 'JetBrains Mono', monospace";
            g.textAlign = "right";
            g.textBaseline = "bottom";
            for (var fi = 0; fi < freqs.length; fi++) {
              var fr = freqs[fi];
              if (fr >= nyq * 0.96) break;
              var fy = Math.round(rulerH + bodyH * (1 - fr / nyq)) + 0.5;
              g.strokeStyle = "rgba(255,255,255,0.16)";
              g.beginPath(); g.moveTo(0, fy); g.lineTo(cw, fy); g.stroke();
              g.fillStyle = "rgba(255,255,255,0.72)";
              g.fillText(fr >= 1000 ? ((fr / 1000) + "kHz") : (fr + "Hz"), cw - 5, fy - 1);
            }
            g.textAlign = "left";
          } else if (st.mode === "stereo" && st.numChannels >= 2) {
            var halfH = Math.floor(bodyH * 0.5);
            drawPeakTrack(g, st.peaksL, 0, rulerH, cw, halfH, vr, isLight,
              isLight ? "rgba(2,132,199,0.5)" : "rgba(56,189,248,0.45)",
              isLight ? "#0284c7" : "#38bdf8");
            g.strokeStyle = isLight ? "#cbd5e1" : "rgba(148,163,184,0.22)";
            g.beginPath(); g.moveTo(0, rulerH + halfH + 0.5); g.lineTo(cw, rulerH + halfH + 0.5); g.stroke();
            drawPeakTrack(g, st.peaksR, 0, rulerH + halfH, cw, bodyH - halfH, vr, isLight,
              isLight ? "rgba(16,185,129,0.5)" : "rgba(52,211,153,0.45)",
              isLight ? "#059669" : "#34d399");
            g.font = "10px 'JetBrains Mono', monospace";
            g.fillStyle = isLight ? "#0369a1" : "#7dd3fc";
            g.fillText("L", 6, rulerH + 6);
            g.fillStyle = isLight ? "#047857" : "#6ee7b7";
            g.fillText("R", 6, rulerH + halfH + 6);
          } else if (st.peaksMono) {
            drawPeakTrack(g, st.peaksMono, 0, rulerH, cw, bodyH, vr, isLight,
              isLight ? "rgba(2,132,199,0.48)" : "rgba(56,189,248,0.42)",
              isLight ? "#0284c7" : "#38bdf8");
          }

          // Region selection overlay
          if (st.hasSel && Math.abs(st.selEnd - st.selStart) > 0.0005) {
            var sA = Math.min(st.selStart, st.selEnd);
            var sB = Math.max(st.selStart, st.selEnd);
            var x0 = clamp(normToX(sA, cw), 0, cw);
            var x1 = clamp(normToX(sB, cw), 0, cw);
            if (x1 > x0) {
              g.fillStyle = "rgba(56, 189, 248, 0.2)";
              g.fillRect(x0, rulerH, x1 - x0, bodyH);
              g.strokeStyle = "#38bdf8";
              g.lineWidth = 1;
              g.beginPath();
              g.moveTo(x0 + 0.5, rulerH); g.lineTo(x0 + 0.5, ch);
              g.moveTo(x1 + 0.5, rulerH); g.lineTo(x1 + 0.5, ch);
              g.stroke();
            }
          }

          // Playhead
          if (st.duration > 0) {
            var phX = normToX(curSec / st.duration, cw);
            if (phX >= -2 && phX <= cw + 2) {
              g.strokeStyle = "#f97316";
              g.lineWidth = 1.5;
              g.beginPath(); g.moveTo(phX, 0); g.lineTo(phX, ch); g.stroke();
              g.fillStyle = "#f97316";
              g.beginPath();
              g.moveTo(phX - 5, 0); g.lineTo(phX + 5, 0); g.lineTo(phX, 7);
              g.closePath(); g.fill();
            }
          }
          g.restore();
        }

        function selectedFrameRange() {
          var len = st.channels[0] ? st.channels[0].length : 0;
          if (!st.hasSel || Math.abs(st.selEnd - st.selStart) <= 0.0005) return [0, len];
          var a = Math.min(st.selStart, st.selEnd);
          var b = Math.max(st.selStart, st.selEnd);
          return [Math.floor(a * len), Math.ceil(b * len)];
        }

        function mutateAudio(nextChannels, clearSel) {
          stopPlayback(false);
          st.undo.push(cloneChannels(st.channels));
          if (st.undo.length > 12) st.undo.shift();
          st.channels = nextChannels;
          if (clearSel) { st.hasSel = false; st.selStart = st.selEnd = 0; }
          rebuildWaveCache();
          setDirty(true);
          renderShell();
        }

        function doSaveWav(afterFn) {
          if (!isWav || !st.loaded || st.saving || !ctx.onSaveBytes) return;
          st.saving = true;
          setDirty(st.dirty);
          var wav = encodeWavPcm16(st.channels, st.sampleRate);
          Promise.resolve(ctx.onSaveBytes(wav)).then(function () {
            st.saving = false;
            ctx.bytes = wav;
            if (ctx.source === "memfs") { ctx.edited = true; ctx.hasOriginal = true; }
            setDirty(false);
            headerMeta = parseAudioHeader(wav, ".wav");
            if (ctx.notify) {
              ctx.notify(
                ctx.source === "memfs" ? T("Сохранено в MEMFS", "Saved to MEMFS") : T("Аудио сохранено", "Audio saved"),
                ctx.path + " (" + fmtBytes(wav.length) + ")",
                "ok"
              );
            }
            if (afterFn) afterFn();
            renderShell();
          }, function (err) {
            st.saving = false;
            setDirty(st.dirty);
            if (ctx.notify) ctx.notify(T("Ошибка сохранения", "Save failed"), String((err && err.message) || err), "err");
          });
        }

        function ioSummaryHtml() {
          var io = ctx.ioStats;
          if (!io || (!io.reads && !io.writes && !io.mods)) return "";
          var parts = [];
          if (io.reads) parts.push("READ ×" + io.reads);
          if (io.writes) parts.push("WRITE ×" + io.writes);
          if (io.mods) parts.push("MOD ×" + io.mods);
          return '<span class="azce-io-chip">' + escHtml(parts.join(" · ")) + "</span>";
        }

        function renderShell() {
          if (resizeObs) { try { resizeObs.disconnect(); } catch (_) {} resizeObs = null; }
          var isMem = ctx.source === "memfs";
          var fmtPill = headerMeta.format + (headerMeta.codec && headerMeta.codec !== headerMeta.format ? (" · " + headerMeta.codec) : "");
          var pills =
            '<span class="azce-pill ' + (isMem ? "is-memfs" : "is-proj") + '">' + (isMem ? "MEMFS" : escHtml(T("ПРОЕКТ", "PROJECT"))) + "</span>" +
            '<span class="azce-pill is-fmt">' + escHtml(fmtPill) + "</span>" +
            (ctx.edited ? '<span class="azce-pill is-edit">' + escHtml(T("ИЗМЕНЁН", "EDITED")) + "</span>" : "") +
            (ctx.isMod ? '<span class="azce-pill is-mod">MOD</span>' : "");

          var actions =
            (isWav
              ? ('<button type="button" class="azce-btn ' + (st.dirty ? "is-dirty" : "is-primary") + '" id="azavBtnSave"' + (st.dirty && st.loaded ? "" : " disabled") + ' title="Ctrl+S">' +
                  escHtml(st.dirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save")) + "</button>")
              : "") +
            (ctx.onReload ? '<button type="button" class="azce-btn" id="azavBtnReload" title="' + escHtml(T("Обновить", "Reload")) + '">↻</button>' : "") +
            (isMem && ctx.onCopyToResmod ? '<button type="button" class="azce-btn" id="azavBtnResmod"' + (ctx.hasProject ? "" : " disabled") + '>→ resmod/</button>' : "") +
            (ctx.onReplace ? '<button type="button" class="azce-btn" id="azavBtnReplace">' + escHtml(T("Заменить...", "Replace...")) + "</button>" : "") +
            (isMem && ctx.onRevert ? '<button type="button" class="azce-btn" id="azavBtnRevert"' + (ctx.hasOriginal ? "" : " disabled") + '>↩ ' + escHtml(T("Откат", "Revert")) + "</button>" : "") +
            '<button type="button" class="azce-btn" id="azavBtnDownload" title="' + escHtml(T("Скачать оригинал", "Download original")) + '">↓</button>' +
            (st.loaded && !isWav ? '<button type="button" class="azce-btn" id="azavBtnDlWav" title="' + escHtml(T("Экспорт в WAV (16-bit PCM)", "Export WAV (16-bit PCM)")) + '">↓ WAV</button>' : "") +
            (!isMem && ctx.onDelete ? '<button type="button" class="azce-btn is-danger" id="azavBtnDelete">' + escHtml(T("Удалить", "Delete")) + "</button>" : "");

          var bodyHtml;
          if (st.error) {
            var mime = ext === ".ogg" ? "audio/ogg" : (ext === ".wav" ? "audio/wav" : "audio/mpeg");
            if (!fallbackAudioUrl && ctx.bytes.length) fallbackAudioUrl = URL.createObjectURL(new Blob([ctx.bytes], { type: mime }));
            bodyHtml =
              '<div class="azce-empty">' +
                '<div class="azce-empty-title">' + escHtml(T("Не удалось декодировать форму волны", "Could not decode waveform")) + "</div>" +
                '<div class="azce-cell-hint">' + escHtml(st.error) + "</div>" +
                (fallbackAudioUrl ? ('<audio controls src="' + fallbackAudioUrl + '"></audio>') : "") +
              "</div>";
          } else if (!st.loaded) {
            bodyHtml = '<div class="azce-empty"><span>' + escHtml(T("Декодирование аудио...", "Decoding audio...")) + "</span></div>";
          } else {
            var chText = st.numChannels === 1 ? "Mono" : (st.numChannels === 2 ? "Stereo" : (st.numChannels + "ch"));
            var frames = st.channels[0] ? st.channels[0].length : 0;
            bodyHtml =
              '<div class="azce-subbar">' +
                '<div class="azce-tabs">' +
                  '<button type="button" class="azce-tab' + (st.mode === "waveform" ? " is-active" : "") + '" data-mode="waveform">' + escHtml(T("Волна", "Waveform")) + "</button>" +
                  '<button type="button" class="azce-tab' + (st.mode === "stereo" ? " is-active" : "") + '" data-mode="stereo"' + (st.numChannels < 2 ? " disabled" : "") + '>' + escHtml(T("Стерео", "Stereo")) + "</button>" +
                  '<button type="button" class="azce-tab' + (st.mode === "spectrogram" ? " is-active" : "") + '" data-mode="spectrogram">' + escHtml(T("Спектр", "Spectrogram")) + "</button>" +
                "</div>" +
                '<div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">' +
                  '<button type="button" class="azce-btn azav-compact-only' + (st.showEdit ? " is-primary" : "") + '" id="azavToggleEdit">' + escHtml(T("Правка", "Edit")) + "</button>" +
                  '<button type="button" class="azce-btn azav-compact-only' + (st.showInfo ? " is-primary" : "") + '" id="azavToggleInfo">' + escHtml(T("Инфо", "Info")) + "</button>" +
                  '<button type="button" class="azce-btn azce-btn-icon" id="azavZoomOut">−</button>' +
                  '<span class="azce-cell-hint" id="azavZoomVal" style="min-width:30px;text-align:center">' + st.zoom.toFixed(st.zoom >= 10 ? 0 : 1) + "×</span>" +
                  '<button type="button" class="azce-btn azce-btn-icon" id="azavZoomIn">+</button>' +
                  '<button type="button" class="azce-btn" id="azavZoomFit">1×</button>' +
                "</div>" +
              "</div>" +
              '<div class="azce-toolbar azav-compact-only' + (st.showEdit ? "" : " hidden") + '">' +
                '<button type="button" class="azce-btn" data-av-act="trim"' + (st.hasSel ? "" : " disabled") + '>' + escHtml(T("Обрезать", "Trim")) + "</button>" +
                '<button type="button" class="azce-btn" data-av-act="norm">' + escHtml(T("Нормал. −1dB", "Norm −1dB")) + "</button>" +
                '<button type="button" class="azce-btn" data-av-act="dn">−3 dB</button>' +
                '<button type="button" class="azce-btn" data-av-act="up">+3 dB</button>' +
                '<button type="button" class="azce-btn" data-av-act="fi">' + escHtml(T("Фейд вх.", "Fade In")) + "</button>" +
                '<button type="button" class="azce-btn" data-av-act="fo">' + escHtml(T("Фейд вых.", "Fade Out")) + "</button>" +
                '<button type="button" class="azce-btn" data-av-act="rev">' + escHtml(T("Реверс", "Reverse")) + "</button>" +
                '<button type="button" class="azce-btn aztv-sub-icon" data-av-act="undo" title="' + escHtml(T("Отменить (Ctrl+Z)", "Undo (Ctrl+Z)")) + '"' + (st.undo.length ? "" : " disabled") + ">" + avIcon("undo", 14) + "</button>" +
                (!isWav && st.dirty ? ('<span class="azce-pill is-edit">' + escHtml(T("Экспорт → WAV", "Export → WAV")) + "</span>") : "") +
              "</div>" +
              '<div class="azav-workspace">' +
                '<div class="azav-main">' +
                  '<div class="azav-canvas-wrap">' +
                    '<canvas class="azav-canvas" id="azavCanvas"></canvas>' +
                  "</div>" +
                  '<div class="azav-scroll-row">' +
                    '<input type="range" id="azavScrollBar" min="0" max="1000" value="0"' + (st.zoom <= 1 ? " disabled" : "") + ">" +
                  "</div>" +
                "</div>" +
                '<aside class="azav-side' + (st.showInfo ? " is-open" : "") + '">' +
                  '<div class="azav-side-card">' +
                    '<div class="azce-section-title">' + escHtml(T("Свойства", "Properties")) + "</div>" +
                    '<div class="azce-kv-grid azav-kv-grid">' +
                      '<div class="azce-kv"><span class="azce-kv-k">' + escHtml(T("Частота", "Sample rate")) + '</span><span class="azce-kv-v">' + st.sampleRate + " Hz</span></div>" +
                      '<div class="azce-kv"><span class="azce-kv-k">' + escHtml(T("Каналы", "Channels")) + '</span><span class="azce-kv-v">' + escHtml(chText) + "</span></div>" +
                      '<div class="azce-kv"><span class="azce-kv-k">' + escHtml(T("Длина", "Duration")) + '</span><span class="azce-kv-v">' + formatTime(st.duration, true) + "</span></div>" +
                      '<div class="azce-kv"><span class="azce-kv-k">' + escHtml(T("Сэмплов", "Frames")) + '</span><span class="azce-kv-v">' + frames.toLocaleString() + "</span></div>" +
                      (headerMeta.bitDepth ? ('<div class="azce-kv"><span class="azce-kv-k">' + escHtml(T("Битность", "Bit depth")) + '</span><span class="azce-kv-v">' + headerMeta.bitDepth + " bit</span></div>") : "") +
                      (headerMeta.bitrateKbps ? ('<div class="azce-kv"><span class="azce-kv-k">' + escHtml(T("Битрейт", "Bitrate")) + '</span><span class="azce-kv-v">' + headerMeta.bitrateKbps + " kbps</span></div>") : "") +
                      '<div class="azce-kv"><span class="azce-kv-k">Peak</span><span class="azce-kv-v">' + st.stats.peakDb.toFixed(1) + " dBFS</span></div>" +
                      '<div class="azce-kv"><span class="azce-kv-k">RMS</span><span class="azce-kv-v">' + st.stats.rmsDb.toFixed(1) + " dBFS</span></div>" +
                    "</div>" +
                  "</div>" +
                  '<div class="azav-side-card azav-wide-only">' +
                    '<div class="azce-section-title">' + escHtml(T("Обработка", "Processing")) + "</div>" +
                    '<div class="azav-edit-grid">' +
                      '<button type="button" class="azce-btn" id="azavEdTrim" data-av-act="trim"' + (st.hasSel ? "" : " disabled") + '>' + escHtml(T("Обрезать", "Trim")) + "</button>" +
                      '<button type="button" class="azce-btn" id="azavEdNorm" data-av-act="norm">' + escHtml(T("Нормал. −1dB", "Norm −1dB")) + "</button>" +
                      '<button type="button" class="azce-btn" id="azavEdGainDn" data-av-act="dn">−3 dB</button>' +
                      '<button type="button" class="azce-btn" id="azavEdGainUp" data-av-act="up">+3 dB</button>' +
                      '<button type="button" class="azce-btn" id="azavEdFadeIn" data-av-act="fi">' + escHtml(T("Фейд вх.", "Fade In")) + "</button>" +
                      '<button type="button" class="azce-btn" id="azavEdFadeOut" data-av-act="fo">' + escHtml(T("Фейд вых.", "Fade Out")) + "</button>" +
                      '<button type="button" class="azce-btn" id="azavEdRev" data-av-act="rev">' + escHtml(T("Реверс", "Reverse")) + "</button>" +
                      '<button type="button" class="azce-btn" id="azavEdUndo" data-av-act="undo" title="' + escHtml(T("Отменить (Ctrl+Z)", "Undo (Ctrl+Z)")) + '"' + (st.undo.length ? "" : " disabled") + ">" + avIcon("undo", 13) + " " + escHtml(T("Откат", "Undo")) + "</button>" +
                    "</div>" +
                    (!isWav && st.dirty ? ('<div style="margin-top:6px"><span class="azce-pill is-edit">' + escHtml(T("Экспорт → WAV", "Export → WAV")) + "</span></div>") : "") +
                  "</div>" +
                "</aside>" +
              "</div>" +
              '<div class="azav-transport">' +
                '<div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">' +
                  '<button type="button" class="azce-btn azav-tbtn' + (st.playing ? " is-primary" : "") + '" id="azavPlay" aria-label="Play">' + avIcon(st.playing ? "pause" : "play", 14) + "</button>" +
                  '<button type="button" class="azce-btn azav-tbtn" id="azavStop" title="' + escHtml(T("Стоп", "Stop")) + '" aria-label="Stop">' + avIcon("stop", 13) + "</button>" +
                  '<button type="button" class="azce-btn' + (st.loop ? " is-primary" : "") + '" id="azavLoop" title="' + escHtml(T("Зациклить", "Loop")) + '">↻ ' + escHtml(T("Повтор", "Loop")) + "</button>" +
                  '<button type="button" class="azce-btn' + (st.playSel ? " is-primary" : "") + '" id="azavPlaySel" title="' + escHtml(T("Играть только выделенный регион", "Play selection only")) + '">' + escHtml(T("Регион", "Sel")) + "</button>" +
                  '<span class="azav-time" id="azavTime">' + formatTime(currentPlayheadSec(), true) + " / " + formatTime(st.duration, true) + "</span>" +
                "</div>" +
                '<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">' +
                  '<span class="azce-cell-hint hidden" id="azavSelInfo"></span>' +
                  '<button type="button" class="azce-btn azce-btn-icon hidden" id="azavClearSel" title="' + escHtml(T("Снять выделение (Esc)", "Clear selection (Esc)")) + '">✕</button>' +
                  '<button type="button" class="azce-btn azav-tbtn" id="azavMute" title="' + escHtml(T("Звук", "Mute")) + '" aria-label="Mute">' + avIcon(st.muted ? "mute" : "vol", 14) + "</button>" +
                  '<input type="range" id="azavVol" min="0" max="100" value="' + Math.round(st.volume * 100) + '" style="width:68px">' +
                "</div>" +
              "</div>";
          }

          root.innerHTML =
            '<div class="azce-head">' +
              '<div class="azce-head-left">' +
                '<div class="azce-title-row">' +
                  pills +
                  '<span class="azce-path" title="' + escHtml((isMem ? "/" : "") + ctx.path) + '">' + escHtml((isMem ? "/" : "") + ctx.path) + "</span>" +
                "</div>" +
                '<div class="azce-meta-row">' +
                  "<span>" + escHtml(fmtBytes(ctx.bytes.length) + (st.loaded ? (" · " + (st.sampleRate / 1000).toFixed(st.sampleRate % 1000 ? 1 : 0) + " kHz · " + (st.numChannels === 1 ? "Mono" : st.numChannels + "ch") + " · " + formatTime(st.duration, true)) : "")) + "</span>" +
                  ioSummaryHtml() +
                "</div>" +
              "</div>" +
              '<div class="azce-head-actions">' + actions + "</div>" +
            "</div>" +
            bodyHtml;

          wireShell();
        }

        function wireShell() {
          var bSave = root.querySelector("#azavBtnSave");
          if (bSave) bSave.addEventListener("click", function () { doSaveWav(); });
          var bRel = root.querySelector("#azavBtnReload");
          if (bRel) bRel.addEventListener("click", function () { if (ctx.onReload) ctx.onReload(); });
          var bRes = root.querySelector("#azavBtnResmod");
          if (bRes) bRes.addEventListener("click", function () {
            if (isWav && st.dirty) doSaveWav(function () { ctx.onCopyToResmod(); });
            else ctx.onCopyToResmod();
          });
          var bRep = root.querySelector("#azavBtnReplace");
          if (bRep) bRep.addEventListener("click", function () { if (ctx.onReplace) ctx.onReplace(); });
          var bRev = root.querySelector("#azavBtnRevert");
          if (bRev) bRev.addEventListener("click", function () { if (ctx.onRevert) ctx.onRevert(); });
          var bDel = root.querySelector("#azavBtnDelete");
          if (bDel) bDel.addEventListener("click", function () { if (ctx.onDelete) ctx.onDelete(); });
          var bDl = root.querySelector("#azavBtnDownload");
          if (bDl) bDl.addEventListener("click", function () {
            var name = ctx.path.split("/").pop() || "audio";
            var out = (isWav && st.dirty && st.loaded) ? encodeWavPcm16(st.channels, st.sampleRate) : ctx.bytes;
            if (ctx.onDownload) ctx.onDownload(out, name);
          });
          var bDlWav = root.querySelector("#azavBtnDlWav");
          if (bDlWav) bDlWav.addEventListener("click", function () {
            var base = (ctx.path.split("/").pop() || "audio").replace(/\.[^.]+$/, "");
            if (ctx.onDownload) ctx.onDownload(encodeWavPcm16(st.channels, st.sampleRate), base + ".wav");
          });

          if (!st.loaded) return;

          var mBtns = root.querySelectorAll("[data-mode]");
          for (var i = 0; i < mBtns.length; i++) {
            mBtns[i].addEventListener("click", function () {
              st.mode = this.getAttribute("data-mode");
              for (var k = 0; k < mBtns.length; k++) mBtns[k].classList.toggle("is-active", mBtns[k] === this);
              scheduleDraw();
            });
          }

          root.querySelector("#azavToggleInfo").addEventListener("click", function () { st.showInfo = !st.showInfo; renderShell(); });
          root.querySelector("#azavToggleEdit").addEventListener("click", function () { st.showEdit = !st.showEdit; renderShell(); });
          root.querySelector("#azavZoomOut").addEventListener("click", function () { setZoom(st.zoom / 1.8); });
          root.querySelector("#azavZoomIn").addEventListener("click", function () { setZoom(st.zoom * 1.8); });
          root.querySelector("#azavZoomFit").addEventListener("click", function () { setZoom(1, 0); });

          var scBar = root.querySelector("#azavScrollBar");
          scBar.addEventListener("input", function () {
            var maxSc = Math.max(0, 1 - 1 / st.zoom);
            st.scroll = (parseInt(scBar.value, 10) / 1000) * maxSc;
            scheduleDraw();
          });

          root.querySelector("#azavPlay").addEventListener("click", function () {
            if (st.playing) stopPlayback(false); else startPlayback();
          });
          root.querySelector("#azavStop").addEventListener("click", function () { stopPlayback(true); });
          root.querySelector("#azavLoop").addEventListener("click", function () {
            st.loop = !st.loop;
            this.classList.toggle("is-primary", st.loop);
            if (st.playing) startPlayback(currentPlayheadSec());
          });
          root.querySelector("#azavPlaySel").addEventListener("click", function () {
            st.playSel = !st.playSel;
            this.classList.toggle("is-primary", st.playSel);
            if (st.playing) startPlayback();
          });
          root.querySelector("#azavClearSel").addEventListener("click", function () {
            st.hasSel = false; st.selStart = st.selEnd = 0;
            updateTransportUi();
            var trs = root.querySelectorAll('[data-av-act="trim"]');
            for (var ti = 0; ti < trs.length; ti++) trs[ti].disabled = true;
            scheduleDraw();
          });
          root.querySelector("#azavMute").addEventListener("click", function () {
            st.muted = !st.muted;
            this.innerHTML = avIcon(st.muted ? "mute" : "vol", 14);
            if (gainNode) gainNode.gain.value = st.muted ? 0 : st.volume;
          });
          var vol = root.querySelector("#azavVol");
          vol.addEventListener("input", function () {
            st.volume = clamp((parseInt(vol.value, 10) || 0) / 100, 0, 1);
            if (st.muted && st.volume > 0) { st.muted = false; root.querySelector("#azavMute").innerHTML = avIcon("vol", 14); }
            if (gainNode) gainNode.gain.value = st.muted ? 0 : st.volume;
          });

          function runAvAction(act) {
            if (act === "trim") {
              if (!st.hasSel) return;
              var rt = selectedFrameRange();
              mutateAudio(trimChannels(st.channels, rt[0], rt[1]), true);
            } else if (act === "norm") {
              var rn = selectedFrameRange();
              var pk = 0;
              for (var c = 0; c < st.channels.length; c++) {
                for (var j = rn[0]; j < rn[1]; j++) {
                  var a = Math.abs(st.channels[c][j]);
                  if (a > pk) pk = a;
                }
              }
              if (pk <= 1e-6) return;
              mutateAudio(applyGain(st.channels, Math.pow(10, -1 / 20) / pk, rn[0], rn[1]), false);
            } else if (act === "dn") {
              var rd = selectedFrameRange();
              mutateAudio(applyGain(st.channels, Math.pow(10, -3 / 20), rd[0], rd[1]), false);
            } else if (act === "up") {
              var ru = selectedFrameRange();
              mutateAudio(applyGain(st.channels, Math.pow(10, 3 / 20), ru[0], ru[1]), false);
            } else if (act === "fi") {
              var rfi = selectedFrameRange();
              mutateAudio(applyFade(st.channels, true, rfi[0], rfi[1]), false);
            } else if (act === "fo") {
              var rfo = selectedFrameRange();
              mutateAudio(applyFade(st.channels, false, rfo[0], rfo[1]), false);
            } else if (act === "rev") {
              var rrv = selectedFrameRange();
              mutateAudio(reverseChannels(st.channels, rrv[0], rrv[1]), false);
            } else if (act === "undo") {
              if (!st.undo.length) return;
              stopPlayback(false);
              st.channels = st.undo.pop();
              rebuildWaveCache();
              if (!st.undo.length) setDirty(false);
              renderShell();
            }
          }
          var actBtns = root.querySelectorAll("[data-av-act]");
          for (var ai = 0; ai < actBtns.length; ai++) {
            actBtns[ai].addEventListener("click", function () { runAvAction(this.getAttribute("data-av-act")); });
          }

          // Interactive canvas
          viewCanvas = root.querySelector("#azavCanvas");
          viewCtx = viewCanvas.getContext("2d");

          viewCanvas.addEventListener("wheel", function (ev) {
            ev.preventDefault();
            var rect = viewCanvas.getBoundingClientRect();
            if (ev.shiftKey && st.zoom > 1) {
              var span = 1 / st.zoom;
              st.scroll = clamp(st.scroll + (ev.deltaY > 0 ? 0.12 : -0.12) * span, 0, Math.max(0, 1 - span));
              updateTransportUi(); scheduleDraw();
            } else {
              var ax = clamp((ev.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
              setZoom(st.zoom * (ev.deltaY < 0 ? 1.35 : 0.74), ax);
            }
          }, { passive: false });

          viewCanvas.addEventListener("pointerdown", function (ev) {
            viewCanvas.setPointerCapture(ev.pointerId);
            var rect = viewCanvas.getBoundingClientRect();
            var lx = ev.clientX - rect.left;
            var ly = ev.clientY - rect.top;
            if (ev.button === 1 || (ev.button === 0 && ev.altKey)) {
              drag.mode = "pan";
              drag.startX = ev.clientX;
              drag.startScroll = st.scroll;
              return;
            }
            if (ev.button !== 0) return;
            var norm = xToNorm(lx, rect.width);
            if (ly <= 22) {
              drag.mode = "scrub";
              st.playPos = norm * st.duration;
              if (st.playing) startPlayback(st.playPos);
              updateTransportUi(); scheduleDraw();
            } else {
              drag.mode = "select";
              drag.startX = ev.clientX;
              drag.anchorNorm = norm;
              st.playPos = norm * st.duration;
              if (st.playing) startPlayback(st.playPos);
              updateTransportUi(); scheduleDraw();
            }
          });

          viewCanvas.addEventListener("pointermove", function (ev) {
            if (!drag.mode) return;
            var rect = viewCanvas.getBoundingClientRect();
            if (drag.mode === "pan") {
              var dx = (ev.clientX - drag.startX) / Math.max(1, rect.width);
              var span = 1 / st.zoom;
              st.scroll = clamp(drag.startScroll - dx * span, 0, Math.max(0, 1 - span));
              updateTransportUi(); scheduleDraw();
            } else if (drag.mode === "scrub") {
              var sn = xToNorm(ev.clientX - rect.left, rect.width);
              st.playPos = sn * st.duration;
              if (st.playing) startPlayback(st.playPos);
              updateTransportUi(); scheduleDraw();
            } else if (drag.mode === "select") {
              if (Math.abs(ev.clientX - drag.startX) >= 4) {
                var en = xToNorm(ev.clientX - rect.left, rect.width);
                st.hasSel = true;
                st.selStart = drag.anchorNorm;
                st.selEnd = en;
                var trsOn = root.querySelectorAll('[data-av-act="trim"]');
              for (var tOn = 0; tOn < trsOn.length; tOn++) trsOn[tOn].disabled = false;
                updateTransportUi(); scheduleDraw();
              }
            }
          });

          function endDrag() { drag.mode = null; }
          viewCanvas.addEventListener("pointerup", endDrag);
          viewCanvas.addEventListener("pointercancel", endDrag);

          function syncWideClass() {
            var w = root.clientWidth || box.clientWidth || 0;
            if (w <= 0) return;
            root.classList.toggle("is-wide", w >= 860);
          }
          syncWideClass();
          if (typeof ResizeObserver !== "undefined") {
            resizeObs = new ResizeObserver(function () { syncWideClass(); scheduleDraw(); });
            resizeObs.observe(root);
            resizeObs.observe(viewCanvas);
          }
          updateTransportUi();
          scheduleDraw();
        }

        function isTypingTarget(el) {
          if (!el) return false;
          var tag = (el.tagName || "").toUpperCase();
          if (tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) return true;
          if (tag === "INPUT") {
            var type = String(el.type || "text").toLowerCase();
            return type !== "range" && type !== "color" && type !== "checkbox" && type !== "radio" && type !== "button" && type !== "submit" && type !== "file";
          }
          return false;
        }

        function onKeyDown(ev) {
          if (win.AzCustomEditors && win.AzCustomEditors.isActiveBox) {
            if (!win.AzCustomEditors.isActiveBox(box)) return;
          } else if (box.classList.contains("hidden") || win._azGameHasFocus) {
            return;
          }
          var mod = (ev.ctrlKey || ev.metaKey) && !ev.altKey;
          var code = ev.code || "";
          if (mod && (code === "KeyS" || ev.key === "s" || ev.key === "S") && isWav) {
            ev.preventDefault();
            ev.stopPropagation();
            if (st.dirty) doSaveWav();
            return;
          }
          if (isTypingTarget(ev.target)) return;
          if (mod && (code === "KeyZ" || ev.key === "z" || ev.key === "Z") && st.undo.length) {
            ev.preventDefault();
            ev.stopPropagation();
            stopPlayback(false);
            st.channels = st.undo.pop();
            rebuildWaveCache();
            if (!st.undo.length) setDirty(false);
            renderShell();
            return;
          }
          if (code === "Space" && st.loaded) {
            ev.preventDefault();
            if (st.playing) stopPlayback(false); else startPlayback();
          } else if ((code === "Escape" || ev.key === "Escape") && st.hasSel) {
            st.hasSel = false; st.selStart = st.selEnd = 0;
            updateTransportUi(); scheduleDraw();
          }
        }
        document.addEventListener("keydown", onKeyDown);

        renderShell();

        var acInit = ensureAudioCtx();
        if (!acInit || ctx.bytes.length === 0) {
          st.error = ctx.bytes.length === 0 ? T("Пустой аудиофайл (0 Б)", "Empty audio file (0 B)") : "Web Audio API unavailable";
          renderShell();
        } else {
          var copyBuf = ctx.bytes.buffer.slice(ctx.bytes.byteOffset, ctx.bytes.byteOffset + ctx.bytes.byteLength);
          acInit.decodeAudioData(copyBuf).then(function (audioBuf) {
            if (disposed) return;
            st.sampleRate = audioBuf.sampleRate;
            st.channels = [];
            for (var c = 0; c < audioBuf.numberOfChannels; c++) {
              st.channels.push(new Float32Array(audioBuf.getChannelData(c)));
            }
            rebuildWaveCache();
            st.loaded = true;
            renderShell();
          }, function (err) {
            if (disposed) return;
            st.error = String((err && err.message) || err || "decodeAudioData failed");
            renderShell();
          });
        }

        return {
          onI18n: function () { renderShell(); scheduleDraw(); },
          onActivate: function () { syncWideClass(); scheduleDraw(); },
          onDeactivate: function () { if (st.playing) stopPlayback(false); },
          dispose: function () {
            disposed = true;
            stopPlayback(false);
            if (rafId) cancelAnimationFrame(rafId);
            if (resizeObs) { try { resizeObs.disconnect(); } catch (_) {} }
            if (fallbackAudioUrl) { try { URL.revokeObjectURL(fallbackAudioUrl); } catch (_) {} }
            if (audioCtx && typeof audioCtx.close === "function") {
              try { audioCtx.close(); } catch (_) {}
            }
            document.removeEventListener("keydown", onKeyDown);
            if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(false);
          }
        };
      }
    });
  }

  return {
    parseAudioHeader: parseAudioHeader,
    encodeWavPcm16: encodeWavPcm16,
    computeStats: computeStats,
    buildPeaks: buildPeaks,
    mixToMono: mixToMono,
    fftRadix2: fftRadix2,
    thermalColor: thermalColor,
    computeSpectrogramRgba: computeSpectrogramRgba,
    trimChannels: trimChannels,
    applyGain: applyGain,
    applyFade: applyFade,
    reverseChannels: reverseChannels,
    formatTime: formatTime,
    _registerEditor: registerEditor
  };
});
