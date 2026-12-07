/* AzForge Web IDE — Zero-dependency ZIP export/import, URL-hash share (#code=v1.),
   and optional File System Access API local folder sync (Chrome/Edge).
   Runs 100% in the browser — no server storage, no CDN dependencies. */
(function () {
  "use strict";

  var MAX_ZIP_ENTRIES = 10000;
  var MAX_IMPORT_FILES = 5000;
  var MAX_SINGLE_FILE_BYTES = 32 * 1024 * 1024;
  var MAX_TOTAL_BYTES = 256 * 1024 * 1024;
  var MAX_SHARE_RAW_BYTES = 64 * 1024;
  var MAX_SHARE_HASH_CHARS = 24000;
  var SHARE_PREFIX = "#code=v1.";
  /* Binary .azlink v1 header: "AZLK" + u16 version(1) + u16 flags(0) + PKZIP payload (unlimited size) */
  var AZLINK_MAGIC = new Uint8Array([0x41, 0x5A, 0x4C, 0x4B, 0x01, 0x00, 0x00, 0x00]);

  var SKIP_DIRS = {
    ".git": true, ".vs": true, ".vscode": true, ".idea": true,
    "node_modules": true, "__macosx": true, "x64": true, "x86": true,
    "win32": true, "debug": true, "release": true, "build": true,
    "obj": true, "ipch": true
  };
  var SKIP_FILES = {
    ".ds_store": true, "thumbs.db": true, "desktop.ini": true
  };

  var enc = new TextEncoder();
  var decUtf8 = new TextDecoder("utf-8", { fatal: false });
  var decLatin1 = new TextDecoder("latin1");

  /* In-memory map: projectId -> { handle: FileSystemDirectoryHandle, name: string } */
  var linkedFolders = {};

  function FS() { return window.AzIdeFs; }

  /* ---------- CRC-32 (IEEE 802.3 reflected polynomial) ---------- */
  var CRC_TABLE = new Uint32Array(256);
  (function initCrc() {
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      CRC_TABLE[i] = c >>> 0;
    }
  })();

  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* ---------- Native deflate-raw CompressionStream / DecompressionStream ---------- */
  function hasDeflateRaw() {
    return typeof CompressionStream === "function" && typeof DecompressionStream === "function";
  }

  function concatChunks(chunks, totalLen) {
    var out = new Uint8Array(totalLen);
    var off = 0;
    for (var i = 0; i < chunks.length; i++) {
      out.set(chunks[i], off);
      off += chunks[i].byteLength;
    }
    return out;
  }

  async function deflateRaw(bytes) {
    if (!hasDeflateRaw()) return null;
    try {
      var cs = new CompressionStream("deflate-raw");
      var writer = cs.writable.getWriter();
      var writeP = writer.write(bytes).then(function () { return writer.close(); });
      var reader = cs.readable.getReader();
      var chunks = [];
      var total = 0;
      while (true) {
        var r = await reader.read();
        if (r.done) break;
        chunks.push(r.value);
        total += r.value.byteLength;
      }
      await writeP;
      return concatChunks(chunks, total);
    } catch (e) {
      return null;
    }
  }

  async function inflateRaw(bytes, maxBytes) {
    if (!hasDeflateRaw()) {
      throw new Error("Browser does not support DecompressionStream('deflate-raw')");
    }
    var limit = maxBytes || MAX_SINGLE_FILE_BYTES;
    var ds = new DecompressionStream("deflate-raw");
    var writer = ds.writable.getWriter();
    var writeP = writer.write(bytes).then(function () { return writer.close(); }).catch(function () {});
    var reader = ds.readable.getReader();
    var chunks = [];
    var total = 0;
    while (true) {
      var r = await reader.read();
      if (r.done) break;
      total += r.value.byteLength;
      if (total > limit) {
        try { await reader.cancel(); } catch (_) {}
        try { await writer.abort(); } catch (_) {}
        throw new Error("Decompressed entry exceeds size limit (" + limit + " B)");
      }
      chunks.push(r.value);
    }
    await writeP;
    return concatChunks(chunks, total);
  }

  /* ---------- Base64url helpers ---------- */
  function bytesToBase64Url(bytes) {
    var bin = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function base64UrlToBytes(str) {
    var clean = String(str || "").trim().replace(/-/g, "+").replace(/_/g, "/");
    if (!clean || !/^[A-Za-z0-9+/]*=*$/.test(clean)) {
      throw new Error("Malformed base64url payload");
    }
    while (clean.length % 4) clean += "=";
    var bin = atob(clean);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* ---------- Minimal PKZIP Writer (STORE=0 + DEFLATE=8, UTF-8 GPBF 0x0800) ---------- */
  function dosDateTime(date) {
    var d = date || new Date();
    var yr = Math.max(1980, Math.min(2107, d.getFullYear()));
    var dosTime = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
    var dosDate = (((yr - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
    return { time: dosTime, date: dosDate };
  }

  async function buildZipBytes(entries) {
    var dt = dosDateTime(new Date());
    var GPBF_UTF8 = 0x0800;
    var localParts = [];
    var cdParts = [];
    var localOffset = 0;
    var cdTotal = 0;

    for (var i = 0; i < entries.length; i++) {
      var item = entries[i];
      var isDir = !!item.isDir;
      var pathStr = String(item.path || "").replace(/\\/g, "/").replace(/^\/+/, "");
      if (!pathStr) continue;
      if (isDir && !pathStr.endsWith("/")) pathStr += "/";

      var nameBytes = enc.encode(pathStr);
      var raw = isDir ? new Uint8Array(0) : (item.bytes instanceof Uint8Array ? item.bytes : new Uint8Array(item.bytes || 0));
      var crc = isDir ? 0 : crc32(raw);
      var method = 0;
      var payload = raw;

      if (!isDir && raw.length >= 64) {
        var deflated = await deflateRaw(raw);
        if (deflated && deflated.length < raw.length) {
          method = 8;
          payload = deflated;
        }
      }

      var lfh = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, GPBF_UTF8, true);
      lv.setUint16(8, method, true);
      lv.setUint16(10, dt.time, true);
      lv.setUint16(12, dt.date, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, payload.length, true);
      lv.setUint32(22, raw.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lfh.set(nameBytes, 30);

      var cdh = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, GPBF_UTF8, true);
      cv.setUint16(10, method, true);
      cv.setUint16(12, dt.time, true);
      cv.setUint16(14, dt.date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, payload.length, true);
      cv.setUint32(24, raw.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, isDir ? 0x10 : 0, true);
      cv.setUint32(42, localOffset, true);
      cdh.set(nameBytes, 46);

      localParts.push(lfh);
      if (payload.length) localParts.push(payload);
      localOffset += lfh.length + payload.length;

      cdParts.push(cdh);
      cdTotal += cdh.length;
    }

    var count = cdParts.length;
    if (count > 0xFFFF) throw new Error("Too many ZIP entries");

    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, count, true);
    ev.setUint16(10, count, true);
    ev.setUint32(12, cdTotal, true);
    ev.setUint32(16, localOffset, true);
    ev.setUint16(20, 0, true);

    var out = new Uint8Array(localOffset + cdTotal + 22);
    var off = 0;
    for (var j = 0; j < localParts.length; j++) {
      out.set(localParts[j], off);
      off += localParts[j].length;
    }
    for (var k = 0; k < cdParts.length; k++) {
      out.set(cdParts[k], off);
      off += cdParts[k].length;
    }
    out.set(eocd, off);
    return out;
  }

  /* ---------- Minimal PKZIP Reader (Central Directory + CRC-32 + Bomb Guards) ---------- */
  function findEocd(bytes, dv) {
    var minOff = Math.max(0, bytes.length - 65557);
    for (var i = bytes.length - 22; i >= minOff; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) {
        var commentLen = dv.getUint16(i + 20, true);
        if (i + 22 + commentLen === bytes.length) return i;
      }
    }
    return -1;
  }

  async function parseZipBytes(buf, opts) {
    opts = opts || {};
    var unlimited = !!opts.unlimited;
    var maxEntries = unlimited ? 0xFFFE : MAX_ZIP_ENTRIES;
    var maxSingle = unlimited ? 0x7FFFFFFF : MAX_SINGLE_FILE_BYTES;
    var maxTotal = unlimited ? 0x7FFFFFFF : MAX_TOTAL_BYTES;
    var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (bytes.length < 22) throw new Error("Invalid ZIP archive (too small)");
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var eocdOff = findEocd(bytes, dv);
    if (eocdOff < 0) throw new Error("Invalid ZIP archive (EOCD header not found)");

    var entryCount = dv.getUint16(eocdOff + 10, true);
    var cdSize = dv.getUint32(eocdOff + 12, true);
    var cdOff = dv.getUint32(eocdOff + 16, true);
    if (entryCount === 0xFFFF || cdSize === 0xFFFFFFFF || cdOff === 0xFFFFFFFF) {
      throw new Error("ZIP64 archives are not supported");
    }
    if (entryCount > maxEntries) {
      throw new Error("ZIP contains too many entries (limit " + maxEntries + ")");
    }
    if (cdOff + cdSize > eocdOff) {
      throw new Error("Corrupted ZIP central directory");
    }

    var rawEntries = [];
    var pos = cdOff;
    var totalUncomp = 0;

    for (var i = 0; i < entryCount; i++) {
      if (pos + 46 > cdOff + cdSize || dv.getUint32(pos, true) !== 0x02014b50) {
        throw new Error("Corrupted ZIP entry header #" + i);
      }
      var flags = dv.getUint16(pos + 8, true);
      var method = dv.getUint16(pos + 10, true);
      var expectedCrc = dv.getUint32(pos + 16, true);
      var compSize = dv.getUint32(pos + 20, true);
      var uncompSize = dv.getUint32(pos + 24, true);
      var nameLen = dv.getUint16(pos + 28, true);
      var extraLen = dv.getUint16(pos + 30, true);
      var commentLen = dv.getUint16(pos + 32, true);
      var localOff = dv.getUint32(pos + 42, true);

      if (pos + 46 + nameLen + extraLen + commentLen > cdOff + cdSize) {
        throw new Error("Truncated ZIP central directory entry");
      }
      var nameSlice = bytes.subarray(pos + 46, pos + 46 + nameLen);
      var rawName = (flags & 0x0800) ? decUtf8.decode(nameSlice) : decLatin1.decode(nameSlice);
      pos += 46 + nameLen + extraLen + commentLen;

      if (flags & 0x0001) throw new Error("Encrypted ZIP entries are not supported: " + rawName);
      if (compSize === 0xFFFFFFFF || uncompSize === 0xFFFFFFFF || localOff === 0xFFFFFFFF) {
        throw new Error("ZIP64 entry is not supported: " + rawName);
      }

      var slashName = rawName.replace(/\\/g, "/");
      var isAzMeta = !!(opts.keepAzlinkMeta && slashName === ".azlink_meta.json");
      if (!isAzMeta && isIgnoredArchivePath(slashName)) continue;
      var isDir = slashName.endsWith("/");
      if (isDir) {
        rawEntries.push({ rawPath: slashName.replace(/\/+$/, ""), isDir: true });
        continue;
      }
      if (FS() && FS().isSkippedBinaryExt && FS().isSkippedBinaryExt(slashName)) {
        rawEntries.push({ rawPath: slashName, isDir: false, skippedBin: true });
        continue;
      }

      if (uncompSize > maxSingle) {
        rawEntries.push({ rawPath: slashName, isDir: false, skippedBin: true });
        continue;
      }
      totalUncomp += uncompSize;
      if (totalUncomp > maxTotal) {
        throw new Error("ZIP total uncompressed size exceeds 256 MiB limit");
      }
      if (localOff + 30 > bytes.length || dv.getUint32(localOff, true) !== 0x04034b50) {
        throw new Error("Corrupted local file header for " + slashName);
      }
      var lfhNameLen = dv.getUint16(localOff + 26, true);
      var lfhExtraLen = dv.getUint16(localOff + 28, true);
      var dataStart = localOff + 30 + lfhNameLen + lfhExtraLen;
      if (dataStart + compSize > bytes.length) {
        throw new Error("Truncated file payload for " + slashName);
      }
      var compBytes = bytes.subarray(dataStart, dataStart + compSize);
      var outBytes;
      if (method === 0) {
        outBytes = compBytes.slice();
      } else if (method === 8) {
        var cap = Math.min(maxSingle, Math.max(uncompSize, 1024) + 1024);
        outBytes = await inflateRaw(compBytes, Math.min(cap, maxTotal));
      } else {
        throw new Error("Unsupported ZIP compression method (" + method + ") for " + slashName);
      }

      if (crc32(outBytes) !== expectedCrc) {
        throw new Error("CRC-32 mismatch for " + slashName);
      }
      rawEntries.push({ rawPath: slashName, isDir: false, bytes: outBytes });
    }

    return rawEntries;
  }

  function isIgnoredArchivePath(p) {
    var segs = String(p || "").replace(/\\/g, "/").split("/").filter(Boolean);
    if (!segs.length) return true;
    for (var i = 0; i < segs.length; i++) {
      var low = segs[i].toLowerCase();
      if (i < segs.length - 1 && SKIP_DIRS[low]) return true;
      if (i === segs.length - 1 && (SKIP_FILES[low] || SKIP_DIRS[low])) return true;
      if (segs[i].charAt(0) === "." && low !== ".") return true;
    }
    return false;
  }

  function maybeStripSingleRootFolder(rawEntries) {
    var files = rawEntries.filter(function (e) { return !e.isDir; });
    if (!files.length) return rawEntries;
    var top = null;
    for (var i = 0; i < files.length; i++) {
      var segs = files[i].rawPath.replace(/^\/+/, "").split("/").filter(Boolean);
      if (segs.length < 2) return rawEntries;
      if (top === null) top = segs[0];
      else if (segs[0].toLowerCase() !== top.toLowerCase()) return rawEntries;
    }
    if (!top) return rawEntries;
    var tl = top.toLowerCase();
    // Never unwrap actual project folders like resmod/ or src/
    if (tl === "resmod" || tl === "src" || tl === "include" || tl === "bin" || tl === "scripts") {
      return rawEntries;
    }
    var prefix = top + "/";
    return rawEntries.map(function (e) {
      var clean = e.rawPath.replace(/^\/+/, "");
      if (clean.toLowerCase() === tl) return null;
      if (clean.toLowerCase().indexOf(prefix.toLowerCase()) === 0) {
        return { rawPath: clean.slice(prefix.length), isDir: e.isDir, bytes: e.bytes, skippedBin: e.skippedBin };
      }
      return e;
    }).filter(function (e) { return e && e.rawPath; });
  }

  function slugFilename(name) {
    var s = String(name || "azforge-mod").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    return s || "azforge-mod";
  }

  function projectNameFromArchive(filename, files) {
    for (var i = 0; i < files.length; i++) {
      if (files[i].path === "mod.json" && files[i].kind === "text") {
        try {
          var doc = JSON.parse(files[i].content);
          if (doc && typeof doc.name === "string" && doc.name.trim()) {
            return doc.name.trim().slice(0, 64);
          }
        } catch (_) {}
      }
    }
    var base = String(filename || "Imported Mod").replace(/\.[^.]+$/, "").trim();
    return (base || "Imported Mod").slice(0, 64);
  }

  function triggerBlobDownload(bytes, mime, fileName) {
    var blob = new Blob([bytes], { type: mime || "application/octet-stream" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      try { document.body.removeChild(a); } catch (_) {}
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 1500);
  }

  function snapshotToZipEntries(snap) {
    var entries = [];
    var nonEmptyDirs = {};
    snap.files.forEach(function (f) {
      var parts = f.path.split("/");
      var acc = "";
      for (var i = 0; i < parts.length - 1; i++) {
        acc = acc ? (acc + "/" + parts[i]) : parts[i];
        nonEmptyDirs[acc] = true;
      }
    });
    snap.folders.forEach(function (d) {
      if (!nonEmptyDirs[d]) entries.push({ path: d + "/", isDir: true });
    });
    snap.files.forEach(function (f) {
      entries.push({ path: f.path, isDir: false, bytes: f.bytes });
    });
    return entries;
  }

  function hasAzlinkMagic(u8) {
    if (!u8 || u8.length < AZLINK_MAGIC.length) return false;
    for (var i = 0; i < AZLINK_MAGIC.length; i++) {
      if (u8[i] !== AZLINK_MAGIC[i]) return false;
    }
    return true;
  }

  /* ---------- Visual Studio .slnx / .vcxproj / .vcxproj.filters Generator ---------- */
  function xmlEsc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function sanitizeVsProjectName(name) {
    var parts = String(name || "")
      .replace(/[^A-Za-z0-9_]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    var out = parts.map(function (w) {
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join("");
    if (!out) out = "AzForgeMod";
    if (/^[0-9]/.test(out)) out = "Mod" + out;
    if (out.length > 48) out = out.slice(0, 48);
    return out;
  }

  function fnv1a32(str, seed) {
    var h = (seed === undefined ? 0x811c9dc5 : seed) >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i) & 0xFF;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function hex8(n) {
    return (n >>> 0).toString(16).padStart(8, "0");
  }

  /* Deterministic RFC-4122-shaped GUID so re-generating .slnx/.vcxproj never causes diff churn */
  function deterministicGuid(seed) {
    var s = String(seed || "azforge.mod");
    var a = fnv1a32("A:" + s, 0x811c9dc5);
    var b = fnv1a32("B:" + s, 0x9e3779b9);
    var c = fnv1a32("C:" + s, 0x85ebca6b);
    var d = fnv1a32("D:" + s, 0xc2b2ae35);
    // Set version 4 and RFC-4122 variant bits
    var bHi = (b >>> 16) & 0xFFFF;
    var bLo = ((b & 0x0FFF) | 0x4000) & 0xFFFF;
    var cHi = ((c >>> 16) & 0x3FFF) | 0x8000;
    var cLo = c & 0xFFFF;
    return hex8(a) + "-" +
      bHi.toString(16).padStart(4, "0") + "-" +
      bLo.toString(16).padStart(4, "0") + "-" +
      cHi.toString(16).padStart(4, "0") + "-" +
      cLo.toString(16).padStart(4, "0") + hex8(d);
  }

  function extractVcxprojGuid(text) {
    var m = /<ProjectGuid>\s*\{?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\}?\s*<\/ProjectGuid>/i.exec(String(text || ""));
    return m ? m[1].toLowerCase() : "";
  }

  function toWinPath(p) {
    return String(p || "").replace(/\//g, "\\");
  }

  function parseManifestFromSnap(snap) {
    for (var i = 0; i < snap.files.length; i++) {
      if (snap.files[i].path.toLowerCase() === "mod.json") {
        try {
          var txt = decUtf8.decode(snap.files[i].bytes);
          var obj = JSON.parse(txt);
          if (obj && typeof obj === "object") return obj;
        } catch (_) {}
      }
    }
    return null;
  }

  function detectLauncherCap(snap) {
    for (var i = 0; i < snap.files.length; i++) {
      var f = snap.files[i];
      if (!/\.(cpp|cc|cxx|c|h|hpp|hh|inl)$/i.test(f.path)) continue;
      var code = decUtf8.decode(f.bytes)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");
      if (/\bAmod::Launcher\b|\bLauncher::|\bAMOD_LAUNCHER_|\bAmod::Stage::TakeLoad\b|\bStage::TakeLoad\b|\bAMOD_STAGE_LOAD\b/.test(code)) {
        return true;
      }
    }
    return false;
  }

  function generateSlnxXml(projects) {
    var lines = [
      "<Solution>",
      "  <Configurations>",
      '    <Platform Name="x86" />',
      "  </Configurations>"
    ];
    projects.forEach(function (p) {
      lines.push('  <Project Path="' + xmlEsc(toWinPath(p.path)) + '" Id="' + xmlEsc(p.id.toLowerCase()) + '" />');
    });
    lines.push("</Solution>");
    return lines.join("\r\n") + "\r\n";
  }

  function generateVcxprojXml(meta, guid, sources, headers, extras) {
    var lines = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Project DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
      "  <!-- Generated by AzForge Web IDE. A mod loads into 32-bit game.exe, so Win32 (x86) is the only platform. -->",
      '  <ItemGroup Label="ProjectConfigurations">',
      '    <ProjectConfiguration Include="Debug|Win32">',
      "      <Configuration>Debug</Configuration>",
      "      <Platform>Win32</Platform>",
      "    </ProjectConfiguration>",
      '    <ProjectConfiguration Include="Release|Win32">',
      "      <Configuration>Release</Configuration>",
      "      <Platform>Win32</Platform>",
      "    </ProjectConfiguration>",
      "  </ItemGroup>",
      "",
      '  <PropertyGroup Label="Globals">',
      "    <VCProjectVersion>18.0</VCProjectVersion>",
      "    <Keyword>Win32Proj</Keyword>",
      "    <ProjectGuid>{" + xmlEsc(guid.toLowerCase()) + "}</ProjectGuid>",
      "    <RootNamespace>" + xmlEsc(meta.safeName) + "</RootNamespace>",
      "    <WindowsTargetPlatformVersion>10.0</WindowsTargetPlatformVersion>",
      "",
      "    <!-- mod.json is generated from these fields by AzForge.Mod.props on every Visual Studio build. -->",
      "    <AzForgeModId>" + xmlEsc(meta.id) + "</AzForgeModId>",
      "    <AzForgeModName>" + xmlEsc(meta.displayName) + "</AzForgeModName>",
      "    <AzForgeModVersion>" + xmlEsc(meta.version) + "</AzForgeModVersion>",
      "    <AzForgeModAuthor>" + xmlEsc(meta.author) + "</AzForgeModAuthor>",
      "    <AzForgeModDescription>" + xmlEsc(meta.description) + "</AzForgeModDescription>",
      "    <AzForgeModRequires>" + xmlEsc(meta.requires) + "</AzForgeModRequires>"
    ];
    if (meta.capabilities) {
      lines.push("    <AzForgeModCapabilities>" + xmlEsc(meta.capabilities) + "</AzForgeModCapabilities>");
    }
    if (meta.icon) {
      lines.push("    <AzForgeModIcon>" + xmlEsc(toWinPath(meta.icon)) + "</AzForgeModIcon>");
    }
    lines.push(
      "",
      "    <!-- Canonical AzForge layout: %USERPROFILE%\\.bazkamaz\\{sdk,bin,config.props} (no Windows Registry) -->",
      "    <_BazkamazHome Condition=\"'$(BAZKAMAZ_HOME)' != ''\">$([MSBuild]::EnsureTrailingSlash('$(BAZKAMAZ_HOME)'))</_BazkamazHome>",
      "    <_BazkamazHome Condition=\"'$(_BazkamazHome)' == '' And '$(UserProfile)' != ''\">$([MSBuild]::EnsureTrailingSlash('$(UserProfile)')).bazkamaz\\</_BazkamazHome>",
      "  </PropertyGroup>",
      "",
      "  <!-- Optional machine-local settings (e.g. <AzForgeGameDir>) written by the AzForge installer -->",
      '  <Import Project="$(_BazkamazHome)config.props" Condition="\'$(_BazkamazHome)\' != \'\' And Exists(\'$(_BazkamazHome)config.props\')" />',
      "",
      '  <PropertyGroup Label="AzForgePaths">',
      "    <_AzForgeRoot Condition=\"'$(AzForgeDir)' != ''\">$([MSBuild]::EnsureTrailingSlash('$(AzForgeDir)'))</_AzForgeRoot>",
      "    <_AzForgeRoot Condition=\"'$(_AzForgeRoot)' == '' And '$(AZFORGE_DIR)' != ''\">$([MSBuild]::EnsureTrailingSlash('$(AZFORGE_DIR)'))</_AzForgeRoot>",
      "    <_AzForgeRoot Condition=\"'$(_AzForgeRoot)' == '' And Exists('$(MSBuildProjectDirectory)\\..\\AzForge\\sdk\\include\\ForgeApi.h')\">$(MSBuildProjectDirectory)\\..\\AzForge\\</_AzForgeRoot>",
      "    <_AzForgeRoot Condition=\"'$(_AzForgeRoot)' == '' And Exists('$(MSBuildProjectDirectory)\\..\\..\\AzForge\\sdk\\include\\ForgeApi.h')\">$(MSBuildProjectDirectory)\\..\\..\\AzForge\\</_AzForgeRoot>",
      "",
      "    <!-- Primary: %USERPROFILE%\\.bazkamaz\\sdk and .bazkamaz\\bin; fallback: explicit /p:AzForgeDir or sibling repo -->",
      "    <_AzForgeSdkRaw Condition=\"'$(AzForgeSdkDir)' != ''\">$(AzForgeSdkDir)</_AzForgeSdkRaw>",
      "    <_AzForgeSdkRaw Condition=\"'$(_AzForgeSdkRaw)' == '' And '$(AzForgeDir)' != ''\">$(_AzForgeRoot)sdk\\</_AzForgeSdkRaw>",
      "    <_AzForgeSdkRaw Condition=\"'$(_AzForgeSdkRaw)' == '' And '$(_BazkamazHome)' != '' And Exists('$(_BazkamazHome)sdk\\include\\ForgeApi.h')\">$(_BazkamazHome)sdk\\</_AzForgeSdkRaw>",
      "    <_AzForgeSdkRaw Condition=\"'$(_AzForgeSdkRaw)' == '' And '$(_AzForgeRoot)' != ''\">$(_AzForgeRoot)sdk\\</_AzForgeSdkRaw>",
      "    <AzForgeSdkDir Condition=\"'$(AzForgeSdkDir)' == '' And '$(_AzForgeSdkRaw)' != ''\">$([MSBuild]::EnsureTrailingSlash('$(_AzForgeSdkRaw)'))</AzForgeSdkDir>",
      "    <_AzForgeSdkCheck Condition=\"'$(AzForgeSdkDir)' != ''\">$([MSBuild]::EnsureTrailingSlash('$(AzForgeSdkDir)'))</_AzForgeSdkCheck>",
      "",
      "    <AmodPackPath Condition=\"'$(AmodPackPath)' == '' And '$(AzForgeDir)' != '' And Exists('$(_AzForgeRoot)Release\\AmodPack.exe')\">$(_AzForgeRoot)Release\\AmodPack.exe</AmodPackPath>",
      "    <AmodPackPath Condition=\"'$(AmodPackPath)' == '' And '$(_BazkamazHome)' != '' And Exists('$(_BazkamazHome)bin\\AmodPack.exe')\">$(_BazkamazHome)bin\\AmodPack.exe</AmodPackPath>",
      "    <AmodPackPath Condition=\"'$(AmodPackPath)' == '' And '$(_AzForgeRoot)' != '' And Exists('$(_AzForgeRoot)Release\\AmodPack.exe')\">$(_AzForgeRoot)Release\\AmodPack.exe</AmodPackPath>",
      "    <AmodPackPath Condition=\"'$(AmodPackPath)' == '' And '$(_AzForgeRoot)' != '' And Exists('$(_AzForgeRoot)Debug\\AmodPack.exe')\">$(_AzForgeRoot)Debug\\AmodPack.exe</AmodPackPath>",
      "",
      "    <AzmPackPath Condition=\"'$(AzmPackPath)' == '' And '$(_BazkamazHome)' != '' And Exists('$(_BazkamazHome)bin\\AzmPack.exe')\">$(_BazkamazHome)bin\\AzmPack.exe</AzmPackPath>",
      "    <AzmPackPath Condition=\"'$(AzmPackPath)' == '' And '$(_AzForgeRoot)' != '' And Exists('$(_AzForgeRoot)Release\\AzmPack.exe')\">$(_AzForgeRoot)Release\\AzmPack.exe</AzmPackPath>",
      "",
      "    <AzForgePropsPath Condition=\"'$(AzForgePropsPath)' == '' And '$(AzForgeDir)' != '' And Exists('$(_AzForgeRoot)plugins\\vs2026\\AzForge.Mod.props')\">$(_AzForgeRoot)plugins\\vs2026\\AzForge.Mod.props</AzForgePropsPath>",
      "    <AzForgePropsPath Condition=\"'$(AzForgePropsPath)' == '' And '$(_BazkamazHome)' != '' And Exists('$(_BazkamazHome)AzForge.Mod.props')\">$(_BazkamazHome)AzForge.Mod.props</AzForgePropsPath>",
      "    <AzForgePropsPath Condition=\"'$(AzForgePropsPath)' == '' And '$(_BazkamazHome)' != '' And Exists('$(_BazkamazHome)sdk\\AzForge.Mod.props')\">$(_BazkamazHome)sdk\\AzForge.Mod.props</AzForgePropsPath>",
      "    <AzForgePropsPath Condition=\"'$(AzForgePropsPath)' == '' And '$(_BazkamazHome)' != '' And Exists('$(_BazkamazHome)bin\\AzForge.Mod.props')\">$(_BazkamazHome)bin\\AzForge.Mod.props</AzForgePropsPath>",
      "    <AzForgePropsPath Condition=\"'$(AzForgePropsPath)' == '' And '$(_BazkamazHome)' != '' And Exists('$(_BazkamazHome)props\\AzForge.Mod.props')\">$(_BazkamazHome)props\\AzForge.Mod.props</AzForgePropsPath>",
      "    <AzForgePropsPath Condition=\"'$(AzForgePropsPath)' == '' And '$(_AzForgeRoot)' != '' And Exists('$(_AzForgeRoot)plugins\\vs2026\\AzForge.Mod.props')\">$(_AzForgeRoot)plugins\\vs2026\\AzForge.Mod.props</AzForgePropsPath>",
      "",
      "    <AzForgeGameDir Condition=\"'$(AzForgeGameDir)' == '' And '$(AZFORGE_GAME_DIR)' != ''\">$(AZFORGE_GAME_DIR)</AzForgeGameDir>",
      "  </PropertyGroup>",
      "",
      '  <Import Project="$(VCTargetsPath)\\Microsoft.Cpp.Default.props" />',
      "",
      '  <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Debug|Win32\'" Label="Configuration">',
      "    <ConfigurationType>DynamicLibrary</ConfigurationType>",
      "    <UseDebugLibraries>true</UseDebugLibraries>",
      "    <PlatformToolset>$(DefaultPlatformToolset)</PlatformToolset>",
      "    <CharacterSet>Unicode</CharacterSet>",
      "  </PropertyGroup>",
      '  <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Release|Win32\'" Label="Configuration">',
      "    <ConfigurationType>DynamicLibrary</ConfigurationType>",
      "    <UseDebugLibraries>false</UseDebugLibraries>",
      "    <PlatformToolset>$(DefaultPlatformToolset)</PlatformToolset>",
      "    <CharacterSet>Unicode</CharacterSet>",
      "  </PropertyGroup>",
      "",
      '  <Import Project="$(VCTargetsPath)\\Microsoft.Cpp.props" />',
      "",
      "  <!-- Imports SDK include path, mod.json writer, .amod packer, optional deploy & game.exe debugger -->",
      '  <Import Project="$(AzForgePropsPath)" Condition="\'$(AzForgePropsPath)\' != \'\' And Exists(\'$(AzForgePropsPath)\')" />',
      "",
      '  <ImportGroup Label="PropertySheets">',
      '    <Import Project="$(UserRootDir)\\Microsoft.Cpp.$(Platform).user.props" Condition="exists(\'$(UserRootDir)\\Microsoft.Cpp.$(Platform).user.props\')" Label="LocalAppDataPlatform" />',
      "  </ImportGroup>",
      "",
      "  <ItemDefinitionGroup>",
      "    <ClCompile>",
      "      <WarningLevel>Level4</WarningLevel>",
      "      <SDLCheck>true</SDLCheck>",
      "      <ConformanceMode>true</ConformanceMode>",
      "      <LanguageStandard>stdcpp20</LanguageStandard>",
      "      <PrecompiledHeader>NotUsing</PrecompiledHeader>",
      '      <AdditionalIncludeDirectories Condition="\'$(AzForgePropsPath)\' == \'\' And \'$(AzForgeSdkDir)\' != \'\'">$(AzForgeSdkDir)include;%(AdditionalIncludeDirectories)</AdditionalIncludeDirectories>',
      '      <RuntimeLibrary Condition="\'$(AzForgePropsPath)\' == \'\' And \'$(Configuration)\' == \'Debug\'">MultiThreadedDebug</RuntimeLibrary>',
      '      <RuntimeLibrary Condition="\'$(AzForgePropsPath)\' == \'\' And \'$(Configuration)\' != \'Debug\'">MultiThreaded</RuntimeLibrary>',
      "    </ClCompile>",
      "    <Link>",
      "      <SubSystem>Windows</SubSystem>",
      "      <GenerateDebugInformation>true</GenerateDebugInformation>",
      "      <EnableUAC>false</EnableUAC>",
      "    </Link>",
      "  </ItemDefinitionGroup>"
    );

    if (sources.length) {
      lines.push("", "  <ItemGroup>");
      sources.forEach(function (p) {
        lines.push('    <ClCompile Include="' + xmlEsc(toWinPath(p)) + '" />');
      });
      lines.push("  </ItemGroup>");
    }
    if (headers.length) {
      lines.push("", "  <ItemGroup>");
      headers.forEach(function (p) {
        lines.push('    <ClInclude Include="' + xmlEsc(toWinPath(p)) + '" />');
      });
      lines.push("  </ItemGroup>");
    }
    if (extras.length) {
      lines.push("", "  <ItemGroup>");
      extras.forEach(function (p) {
        lines.push('    <None Include="' + xmlEsc(toWinPath(p)) + '" />');
      });
      lines.push("  </ItemGroup>");
    }

    lines.push(
      "",
      '  <Import Project="$(VCTargetsPath)\\Microsoft.Cpp.targets" />',
      "",
      '  <Target Name="AzForgeCheckLocation" BeforeTargets="PrepareForBuild" Condition="\'$(_AzForgeSdkCheck)\' == \'\' Or !Exists(\'$(_AzForgeSdkCheck)include\\ForgeApi.h\')">',
      '    <Error Text="AzForge SDK not found. Install SDK into %USERPROFILE%\\.bazkamaz\\sdk (tools in .bazkamaz\\bin, optional game dir in .bazkamaz\\config.props), or pass /p:AzForgeDir=C:\\path\\to\\AzForge." />',
      "  </Target>",
      "</Project>"
    );
    return lines.join("\r\n") + "\r\n";
  }

  function generateVcxprojFiltersXml(safeName, sources, headers, extras) {
    var filterSet = {};
    function addDirChain(relPath) {
      var sl = relPath.lastIndexOf("/");
      if (sl <= 0) return "";
      var segs = relPath.slice(0, sl).split("/");
      var acc = "";
      for (var i = 0; i < segs.length; i++) {
        acc = acc ? (acc + "\\" + segs[i]) : segs[i];
        filterSet[acc] = true;
      }
      return acc;
    }

    var srcItems = sources.map(function (p) { return { p: p, f: addDirChain(p) }; });
    var hdrItems = headers.map(function (p) { return { p: p, f: addDirChain(p) }; });
    var extItems = extras.map(function (p) { return { p: p, f: addDirChain(p) }; });
    var filterNames = Object.keys(filterSet).sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
    if (!filterNames.length) return "";

    var lines = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Project ToolsVersion="4.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">',
      "  <ItemGroup>"
    ];
    filterNames.forEach(function (fn) {
      var fid = deterministicGuid("filter:" + safeName + ":" + fn.toLowerCase());
      lines.push('    <Filter Include="' + xmlEsc(fn) + '">');
      lines.push("      <UniqueIdentifier>{" + fid + "}</UniqueIdentifier>");
      lines.push("    </Filter>");
    });
    lines.push("  </ItemGroup>");

    function emitGroup(tag, list) {
      if (!list.length) return;
      lines.push("  <ItemGroup>");
      list.forEach(function (it) {
        if (it.f) {
          lines.push('    <' + tag + ' Include="' + xmlEsc(toWinPath(it.p)) + '">');
          lines.push("      <Filter>" + xmlEsc(it.f) + "</Filter>");
          lines.push("    </" + tag + ">");
        } else {
          lines.push('    <' + tag + ' Include="' + xmlEsc(toWinPath(it.p)) + '" />');
        }
      });
      lines.push("  </ItemGroup>");
    }
    emitGroup("ClCompile", srcItems);
    emitGroup("ClInclude", hdrItems);
    emitGroup("None", extItems);
    lines.push("</Project>");
    return lines.join("\r\n") + "\r\n";
  }

  function generateVsSolutionFiles(snap, opts) {
    opts = opts || {};
    var overwrite = !!opts.overwrite;
    var existingByLow = {};
    var existingVcx = [];
    var existingSlnx = [];
    snap.files.forEach(function (f) {
      var low = f.path.toLowerCase();
      existingByLow[low] = f;
      if (low.endsWith(".vcxproj")) existingVcx.push(f);
      else if (low.endsWith(".slnx")) existingSlnx.push(f);
    });

    var manifest = parseManifestFromSnap(snap);
    var rawName = (snap.project && snap.project.name) || (manifest && manifest.name) || "AzForgeMod";
    var safeName = sanitizeVsProjectName(rawName);
    var modId = (manifest && typeof manifest.id === "string" && manifest.id.trim())
      ? manifest.id.trim()
      : ("azforge." + safeName.toLowerCase());
    var capsArr = (manifest && Array.isArray(manifest.capabilities)) ? manifest.capabilities.slice() : [];
    if (capsArr.indexOf("launcher") === -1 && detectLauncherCap(snap)) {
      capsArr.push("launcher");
    }
    var reqArr = (manifest && Array.isArray(manifest.requires)) ? manifest.requires : [];
    var meta = {
      safeName: safeName,
      id: modId,
      displayName: (manifest && typeof manifest.name === "string" && manifest.name.trim()) ? manifest.name.trim() : rawName,
      version: (manifest && typeof manifest.version === "string" && manifest.version.trim()) ? manifest.version.trim() : "1.0.0",
      author: (manifest && typeof manifest.author === "string") ? manifest.author.trim() : "",
      description: (manifest && typeof manifest.description === "string") ? manifest.description.trim() : "",
      requires: reqArr.join(";"),
      capabilities: capsArr.join(";"),
      icon: (manifest && typeof manifest.icon === "string") ? manifest.icon.trim() : ""
    };

    var generated = []; // [{ path, content }]
    var slnProjects = [];

    if (existingVcx.length > 0 && !overwrite) {
      // Preserve existing .vcxproj file(s) and reuse their exact <ProjectGuid> (e.g. Depth.vcxproj -> Depth.slnx)
      existingVcx.slice().sort(function (a, b) {
        return a.path.toLowerCase().localeCompare(b.path.toLowerCase());
      }).forEach(function (vf) {
        var vText = decUtf8.decode(vf.bytes);
        var gid = extractVcxprojGuid(vText) || deterministicGuid(modId + "|" + vf.path);
        slnProjects.push({ path: vf.path, id: gid });
      });
      if (existingVcx.length === 1 && existingVcx[0].path.indexOf("/") === -1) {
        safeName = existingVcx[0].path.slice(0, -8) || safeName;
      }
    } else {
      var vcxPath = safeName + ".vcxproj";
      var prevVcx = existingByLow[vcxPath.toLowerCase()];
      var guid = (prevVcx ? extractVcxprojGuid(decUtf8.decode(prevVcx.bytes)) : "") ||
        deterministicGuid(modId + "|" + safeName);

      var sources = [];
      var headers = [];
      var extras = [];
      snap.files.forEach(function (f) {
        var low = f.path.toLowerCase();
        if (low.endsWith(".slnx") || low.endsWith(".sln") || low.endsWith(".vcxproj") || low.endsWith(".vcxproj.filters") || low.endsWith(".vcxproj.user")) {
          return;
        }
        if (/\.(cpp|cc|cxx|c)$/i.test(f.path)) sources.push(f.path);
        else if (/\.(h|hpp|hh|inl)$/i.test(f.path)) headers.push(f.path);
        else if (extras.length < 200) extras.push(f.path);
      });
      sources.sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
      headers.sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
      extras.sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });

      generated.push({
        path: vcxPath,
        content: generateVcxprojXml(meta, guid, sources, headers, extras)
      });
      var filtersPath = safeName + ".vcxproj.filters";
      var filtersXml = generateVcxprojFiltersXml(safeName, sources, headers, extras);
      if (filtersXml && (overwrite || !existingByLow[filtersPath.toLowerCase()])) {
        generated.push({ path: filtersPath, content: filtersXml });
      }
      slnProjects.push({ path: vcxPath, id: guid });
    }

    var slnxPath = safeName + ".slnx";
    if (overwrite || existingSlnx.length === 0) {
      generated.unshift({
        path: slnxPath,
        content: generateSlnxXml(slnProjects)
      });
    } else {
      slnxPath = existingSlnx[0].path;
    }

    return {
      safeName: safeName,
      slnxPath: slnxPath,
      files: generated,
      hadExistingSlnx: existingSlnx.length > 0,
      hadExistingVcxproj: existingVcx.length > 0
    };
  }

  async function addVsSolutionToActiveProject(opts) {
    if (!FS() || !FS().getActiveProject()) throw new Error("No active project");
    var ap = FS().getActiveProject();
    var snap = FS().exportSnapshot();
    var res = generateVsSolutionFiles(snap, opts);
    for (var i = 0; i < res.files.length; i++) {
      await FS().writeFile(res.files[i].path, res.files[i].content, "text", ap.id);
    }
    return {
      slnxPath: res.slnxPath,
      created: res.files.map(function (f) { return f.path; }),
      safeName: res.safeName
    };
  }

  /* ---------- Public Feature 1: Export & Import .zip ---------- */
  async function exportActiveProjectZip(opts) {
    opts = opts || {};
    var includeVs = opts.includeVs !== false;
    if (!FS() || !FS().getActiveProject()) throw new Error("No active project to export");
    var snap = FS().exportSnapshot();
    var entries = snapshotToZipEntries(snap);
    var addedVs = [];
    if (includeVs) {
      var vs = generateVsSolutionFiles(snap, { overwrite: false });
      vs.files.forEach(function (vf) {
        entries.push({ path: vf.path, isDir: false, bytes: enc.encode(vf.content) });
        addedVs.push(vf.path);
      });
    }
    var zipBytes = await buildZipBytes(entries);
    var fileName = slugFilename(snap.project.name) + ".zip";
    triggerBlobDownload(zipBytes, "application/zip", fileName);
    return {
      fileName: fileName,
      fileCount: snap.files.length + addedVs.length,
      addedVs: addedVs,
      bytes: zipBytes.byteLength
    };
  }

  /* ---------- Public Feature 1b: Unlimited .azlink Share File ---------- */
  async function buildAzlinkBytes(snap) {
    var entries = snapshotToZipEntries(snap);
    var metaObj = { v: 1, name: snap.project.name || "Shared Mod" };
    entries.unshift({
      path: ".azlink_meta.json",
      isDir: false,
      bytes: enc.encode(JSON.stringify(metaObj))
    });
    var zipBytes = await buildZipBytes(entries);
    var out = new Uint8Array(AZLINK_MAGIC.length + zipBytes.byteLength);
    out.set(AZLINK_MAGIC, 0);
    out.set(zipBytes, AZLINK_MAGIC.length);
    return out;
  }

  async function exportActiveProjectAzlink() {
    if (!FS() || !FS().getActiveProject()) throw new Error("No active project to share");
    var snap = FS().exportSnapshot();
    var binCount = snap.files.filter(function (f) { return f.kind === "binary"; }).length;
    var linkBytes = await buildAzlinkBytes(snap);
    var fileName = slugFilename(snap.project.name) + ".azlink";
    triggerBlobDownload(linkBytes, "application/x-azforge-link", fileName);
    return { fileName: fileName, fileCount: snap.files.length, binaryCount: binCount, bytes: linkBytes.byteLength };
  }

  async function parseAzlinkBytes(buf, fallbackFilename) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (hasAzlinkMagic(u8)) {
      var zipSlice = u8.subarray(AZLINK_MAGIC.length);
      var raw = await parseZipBytes(zipSlice, { unlimited: true, keepAzlinkMeta: true });
      var metaName = "";
      raw = raw.filter(function (e) {
        if (!e.isDir && e.rawPath === ".azlink_meta.json" && e.bytes) {
          try {
            var m = JSON.parse(decUtf8.decode(e.bytes));
            if (m && typeof m.name === "string" && m.name.trim()) metaName = m.name.trim().slice(0, 64);
          } catch (_) {}
          return false;
        }
        return true;
      });
      var stripped = maybeStripSingleRootFolder(raw);
      var folders = [];
      var files = [];
      var skipped = 0;
      for (var i = 0; i < stripped.length; i++) {
        var it = stripped[i];
        if (it.skippedBin) { skipped++; continue; }
        var norm = FS().normalizePath(it.rawPath);
        if (!norm) { skipped++; continue; }
        if (it.isDir) { folders.push(norm); continue; }
        var kind = FS().classifyFileBytes ? FS().classifyFileBytes(norm, it.bytes) : (FS().isTextPath(norm) ? "text" : "binary");
        if (kind === "skip") { skipped++; continue; }
        if (kind === "text") {
          files.push({ path: norm, kind: "text", content: decUtf8.decode(it.bytes) });
        } else {
          var ab = it.bytes.buffer.slice(it.bytes.byteOffset, it.bytes.byteOffset + it.bytes.byteLength);
          files.push({ path: norm, kind: "binary", content: ab });
        }
      }
      if (!files.length) throw new Error(".azlink file contains no valid project files");
      var name = metaName || projectNameFromArchive(fallbackFilename || "Shared Mod", files);
      return { name: name, files: files, folders: folders, skipped: skipped };
    }
    // Fallback: accept text .azlink containing a #code=v1.<b64url> share link
    if (u8.byteLength <= 1024 * 1024) {
      var txt = decUtf8.decode(u8);
      var m = txt.match(/#code=v1\.[A-Za-z0-9_-]+/);
      if (m) {
        var parsed = await decodeShareHash(m[0]);
        if (parsed) return { name: parsed.name, files: parsed.files, folders: parsed.folders, skipped: 0 };
      }
    }
    throw new Error("Invalid or unrecognized .azlink file");
  }

  async function importAzlinkFile(file) {
    if (!FS()) throw new Error("IDE filesystem unavailable");
    if (!file) throw new Error("No .azlink file selected");
    var buf = await file.arrayBuffer();
    var parsed = await parseAzlinkBytes(buf, file.name);
    var proj = await FS().importProject({
      name: parsed.name,
      files: parsed.files,
      folders: parsed.folders,
      unlimitedSize: true
    });
    return { project: proj, fileCount: parsed.files.length, skipped: parsed.skipped || 0 };
  }

  async function importZipFile(file) {
    if (!FS()) throw new Error("IDE filesystem unavailable");
    if (!file) throw new Error("No file selected");
    if (file.size > MAX_TOTAL_BYTES) {
      throw new Error("Archive exceeds 256 MiB limit");
    }
    var buf = await file.arrayBuffer();
    var raw = await parseZipBytes(buf);
    var stripped = maybeStripSingleRootFolder(raw);

    var folders = [];
    var files = [];
    var skipped = 0;
    for (var i = 0; i < stripped.length; i++) {
      var it = stripped[i];
      if (it.skippedBin) { skipped++; continue; }
      var norm = FS().normalizePath(it.rawPath);
      if (!norm) { skipped++; continue; }
      if (it.isDir) {
        folders.push(norm);
        continue;
      }
      if (files.length >= MAX_IMPORT_FILES) {
        skipped++;
        continue;
      }
      var kind = FS().classifyFileBytes ? FS().classifyFileBytes(norm, it.bytes) : (FS().isTextPath(norm) ? "text" : "binary");
      if (kind === "skip") {
        skipped++;
        continue;
      }
      if (kind === "text") {
        files.push({ path: norm, kind: "text", content: decUtf8.decode(it.bytes) });
      } else {
        var ab = it.bytes.buffer.slice(it.bytes.byteOffset, it.bytes.byteOffset + it.bytes.byteLength);
        files.push({ path: norm, kind: "binary", content: ab });
      }
    }

    if (!files.length) {
      throw new Error("Archive contains no importable project files");
    }
    var name = projectNameFromArchive(file.name, files);
    var proj = await FS().importProject({ name: name, files: files, folders: folders });
    return { project: proj, fileCount: files.length, skipped: skipped };
  }

  /* ---------- Public Feature 2: Share URL (#code=v1.<deflate-raw base64url>) ---------- */
  async function encodeShareUrl() {
    if (!FS()) throw new Error("IDE filesystem unavailable");
    if (!hasDeflateRaw()) {
      throw new Error("CompressionStream('deflate-raw') is not supported in this browser");
    }
    var snap = FS().exportSnapshot();
    var textFiles = [];
    var skippedBinaries = 0;
    snap.files.forEach(function (f) {
      if (f.kind === "binary") {
        skippedBinaries++;
        return;
      }
      textFiles.push([f.path, f.content]);
    });
    if (!textFiles.length) {
      throw new Error("No text files to share (use Export .zip for binary assets)");
    }
    var payloadObj = {
      v: 1,
      n: snap.project.name,
      f: textFiles,
      d: snap.folders
    };
    var rawBytes = enc.encode(JSON.stringify(payloadObj));
    if (rawBytes.byteLength > MAX_SHARE_RAW_BYTES) {
      throw new Error("Project too large for URL (" + FS().formatBytes(rawBytes.byteLength) + " > 64 KB) — use Export .zip");
    }
    var compressed = await deflateRaw(rawBytes);
    if (!compressed) {
      throw new Error("Failed to compress project for sharing");
    }
    var hash = SHARE_PREFIX + bytesToBase64Url(compressed);
    if (hash.length > MAX_SHARE_HASH_CHARS) {
      throw new Error("Share link too long (" + hash.length + " chars) — use Export .zip");
    }
    var url = window.location.origin + window.location.pathname + hash;
    return {
      url: url,
      hash: hash,
      chars: url.length,
      rawBytes: rawBytes.byteLength,
      fileCount: textFiles.length,
      skippedBinaries: skippedBinaries
    };
  }

  async function decodeShareHash(hashStr) {
    var h = String(hashStr || "");
    if (h.indexOf(SHARE_PREFIX) !== 0) return null;
    if (h.length > MAX_SHARE_HASH_CHARS * 2) {
      throw new Error("Shared URL payload exceeds safety limit");
    }
    var b64 = h.slice(SHARE_PREFIX.length);
    var compBytes = base64UrlToBytes(b64);
    var rawBytes = await inflateRaw(compBytes, MAX_SHARE_RAW_BYTES * 2);
    var doc = JSON.parse(decUtf8.decode(rawBytes));
    if (!doc || doc.v !== 1 || !Array.isArray(doc.f)) {
      throw new Error("Unsupported share link format");
    }
    var files = [];
    for (var i = 0; i < doc.f.length && files.length < MAX_IMPORT_FILES; i++) {
      var pair = doc.f[i];
      if (!Array.isArray(pair) || pair.length < 2) continue;
      var norm = FS().normalizePath(pair[0]);
      if (!norm) continue;
      files.push({ path: norm, kind: "text", content: String(pair[1] == null ? "" : pair[1]) });
    }
    if (!files.length) throw new Error("Share link contains no valid files");
    var folders = Array.isArray(doc.d) ? doc.d.map(function (d) { return FS().normalizePath(d); }).filter(Boolean) : [];
    var name = String(doc.n || "Shared Mod").trim().slice(0, 54) || "Shared Mod";
    return { name: name, files: files, folders: folders };
  }

  async function tryImportFromLocationHash() {
    var h = window.location.hash || "";
    if (h.indexOf(SHARE_PREFIX) !== 0) return null;
    var parsed = await decodeShareHash(h);
    if (!parsed) return null;
    var displayName = /\(shared\)$/i.test(parsed.name) ? parsed.name : (parsed.name + " (shared)");
    var proj = await FS().importProject({
      name: displayName,
      files: parsed.files,
      folders: parsed.folders
    });
    try {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    } catch (_) {}
    return { project: proj, fileCount: parsed.files.length };
  }

  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return !!ok;
    } catch (_) {
      return false;
    }
  }

  /* ---------- Public Feature 3: File System Access API (Chrome/Edge) ---------- */
  function supportsLocalFolder() {
    return typeof window.showDirectoryPicker === "function";
  }

  function getLinkedFolder(projectId) {
    return (projectId && linkedFolders[projectId]) ? linkedFolders[projectId] : null;
  }

  function unlinkFolder(projectId) {
    if (projectId) delete linkedFolders[projectId];
  }

  async function readDirectoryRecursive(dirHandle, prefix, acc) {
    for await (var entry of dirHandle.values()) {
      var name = entry.name || "";
      if (!name || name.charAt(0) === ".") continue;
      var low = name.toLowerCase();
      var rel = prefix ? (prefix + "/" + name) : name;

      if (entry.kind === "directory") {
        if (SKIP_DIRS[low]) continue;
        var normDir = FS().normalizePath(rel);
        if (normDir) acc.folders.push(normDir);
        await readDirectoryRecursive(entry, rel, acc);
      } else if (entry.kind === "file") {
        if (SKIP_FILES[low]) continue;
        if (FS().isSkippedBinaryExt && FS().isSkippedBinaryExt(rel)) { acc.skipped++; continue; }
        if (acc.files.length >= MAX_IMPORT_FILES) { acc.skipped++; continue; }
        var norm = FS().normalizePath(rel);
        if (!norm) { acc.skipped++; continue; }
        var file = await entry.getFile();
        if (file.size > MAX_SINGLE_FILE_BYTES || acc.totalBytes + file.size > MAX_TOTAL_BYTES) {
          acc.skipped++;
          continue;
        }
        var ab = await file.arrayBuffer();
        var u8 = new Uint8Array(ab);
        var kind = FS().classifyFileBytes ? FS().classifyFileBytes(norm, u8) : (FS().isTextPath(norm) ? "text" : "binary");
        if (kind === "skip") {
          acc.skipped++;
          continue;
        }
        acc.totalBytes += file.size;
        if (kind === "text") {
          acc.files.push({ path: norm, kind: "text", content: decUtf8.decode(u8) });
        } else {
          acc.files.push({ path: norm, kind: "binary", content: ab });
        }
      }
    }
  }

  async function openLocalFolder() {
    if (!supportsLocalFolder()) {
      throw new Error("File System Access API is not supported in this browser");
    }
    var dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    var acc = { files: [], folders: [], totalBytes: 0, skipped: 0 };
    await readDirectoryRecursive(dirHandle, "", acc);
    if (!acc.files.length) {
      throw new Error("Selected folder contains no importable files");
    }
    var proj = await FS().importProject({
      name: (dirHandle.name || "Local Mod").slice(0, 64),
      files: acc.files,
      folders: acc.folders
    });
    linkedFolders[proj.id] = { handle: dirHandle, name: dirHandle.name || proj.name };
    return { project: proj, folderName: dirHandle.name, fileCount: acc.files.length, skipped: acc.skipped };
  }

  async function ensureSubdirHandle(rootHandle, relDir) {
    var parts = String(relDir || "").split("/").filter(Boolean);
    var cur = rootHandle;
    for (var i = 0; i < parts.length; i++) {
      cur = await cur.getDirectoryHandle(parts[i], { create: true });
    }
    return cur;
  }

  async function saveActiveToLinkedFolder() {
    if (!FS()) throw new Error("IDE filesystem unavailable");
    var snap = FS().exportSnapshot();
    var link = getLinkedFolder(snap.project.id);
    if (!link || !link.handle) {
      throw new Error("Active project is not linked to a local folder");
    }
    var root = link.handle;
    if (typeof root.queryPermission === "function") {
      var perm = await root.queryPermission({ mode: "readwrite" });
      if (perm !== "granted" && typeof root.requestPermission === "function") {
        perm = await root.requestPermission({ mode: "readwrite" });
      }
      if (perm !== "granted") {
        throw new Error("Write permission denied for folder " + link.name);
      }
    }
    for (var d = 0; d < snap.folders.length; d++) {
      await ensureSubdirHandle(root, snap.folders[d]);
    }
    var written = 0;
    for (var i = 0; i < snap.files.length; i++) {
      var f = snap.files[i];
      var slash = f.path.lastIndexOf("/");
      var dir = slash > 0 ? f.path.slice(0, slash) : "";
      var base = slash > 0 ? f.path.slice(slash + 1) : f.path;
      var parent = await ensureSubdirHandle(root, dir);
      var fh = await parent.getFileHandle(base, { create: true });
      var ws = await fh.createWritable();
      await ws.write(f.bytes);
      await ws.close();
      written++;
    }
    return { folderName: link.name, written: written };
  }

  window.AzIdeShare = {
    SHARE_PREFIX: SHARE_PREFIX,
    exportActiveProjectZip: exportActiveProjectZip,
    importZipFile: importZipFile,
    exportActiveProjectAzlink: exportActiveProjectAzlink,
    importAzlinkFile: importAzlinkFile,
    generateVsSolutionFiles: generateVsSolutionFiles,
    addVsSolutionToActiveProject: addVsSolutionToActiveProject,
    encodeShareUrl: encodeShareUrl,
    decodeShareHash: decodeShareHash,
    tryImportFromLocationHash: tryImportFromLocationHash,
    copyText: copyText,
    supportsLocalFolder: supportsLocalFolder,
    getLinkedFolder: getLinkedFolder,
    unlinkFolder: unlinkFolder,
    openLocalFolder: openLocalFolder,
    saveActiveToLinkedFolder: saveActiveToLinkedFolder,
    /* Exposed for automated unit verification */
    _zip: { buildZipBytes: buildZipBytes, parseZipBytes: parseZipBytes, buildAzlinkBytes: buildAzlinkBytes, parseAzlinkBytes: parseAzlinkBytes, crc32: crc32 }
  };
})();
