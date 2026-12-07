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

  /* ---------- Public Feature 1: Export & Import .zip ---------- */
  async function exportActiveProjectZip() {
    if (!FS() || !FS().getActiveProject()) throw new Error("No active project to export");
    var snap = FS().exportSnapshot();
    var zipBytes = await buildZipBytes(snapshotToZipEntries(snap));
    var fileName = slugFilename(snap.project.name) + ".zip";
    triggerBlobDownload(zipBytes, "application/zip", fileName);
    return { fileName: fileName, fileCount: snap.files.length, bytes: zipBytes.byteLength };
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
