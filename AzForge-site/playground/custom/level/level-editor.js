/* ==========================================================================
 * AzForge Studio — Level Editor & Room Workshop
 * (custom/level/level-editor.js)
 *
 * Registers three full-width custom editors in AzCustomEditors:
 *   - "level-editor"       : level_*.txt ($rooms + $maze) — Room / Atlas / Director
 *   - "room-source-editor" : room source .txt ($geometry + $row)
 *   - "room-binary-editor" : compiled binary .room (MR v5)
 * ========================================================================== */
(function (win) {
  "use strict";

  var RAD_TO_DEG = 57.29577951308232;

  function T(ru, en) {
    return (win.AF && typeof win.AF.t === "function") ? win.AF.t(ru, en) : en;
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normRel(p) {
    return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "").trim();
  }

  function baseName(p) {
    var s = normRel(p);
    var idx = s.lastIndexOf("/");
    return idx === -1 ? s : s.slice(idx + 1);
  }

  function stemOf(p) {
    var b = baseName(p);
    var d = b.lastIndexOf(".");
    return d > 0 ? b.slice(0, d) : b;
  }

  function dirName(p) {
    var s = normRel(p);
    var idx = s.lastIndexOf("/");
    return idx === -1 ? "" : s.slice(0, idx);
  }

  function replaceExt(p, ext) {
    var s = normRel(p);
    var slash = s.lastIndexOf("/");
    var dot = s.lastIndexOf(".");
    if (dot > slash) return s.slice(0, dot) + ext;
    return s + ext;
  }

  function strHash(s) {
    s = String(s || "");
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) + ":" + s.length;
  }

  function rgbToHex(r, g, b) {
    var c = function (v) {
      var n = Math.max(0, Math.min(255, Math.round((Number(v) || 0) * 255)));
      return (n < 16 ? "0" : "") + n.toString(16);
    };
    return "#" + c(r) + c(g) + c(b);
  }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return null;
    var n = parseInt(m[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  /* ---------- Palette Definitions (Exact Azangara Brushes & Templates) ---------- */
  var CELL_ITEMS = [
    { cell: "W", ru: "Стена", en: "Wall", icon: "textures/editor/brush_wall.tga", ctrl: "" },
    { cell: " ", ru: "Пусто", en: "Empty", icon: "", ctrl: "" },
    { cell: "1", ru: "Край", en: "Edge", icon: "", ctrl: "" },
    { cell: "-", ru: "Лестница", en: "Ladder", icon: "textures/editor/brush_ladder.PNG", ctrl: "ladder" },
    { cell: "C", ru: "Перила", en: "Railing", icon: "textures/editor/brush_ladder_cross.png", ctrl: "ladder" },
    { cell: "I", ru: "Цепь", en: "Chain", icon: "textures/editor/chain.png", ctrl: "chain" },
    { cell: "|", ru: "Труба", en: "Pipe", icon: "textures/editor/brush_pipe.png", ctrl: "pipe" },
    { cell: "Y", ru: "Воздух", en: "Airway", icon: "textures/editor/brush_airway.png", ctrl: "airway_down" },
    { cell: "F", ru: "Огонь", en: "Fire", icon: "textures/editor/brush_fire-.png", ctrl: "fire" },
    { cell: "E", ru: "Выход", en: "Exit", icon: "textures/editor/brush_exit.png", ctrl: "level_exit" },
    { cell: "A", ru: "Дверь (бел.)", en: "White Door", icon: "textures/ctrls/door_white.tga", ctrl: "door_a" },
    { cell: "B", ru: "Дверь (син.)", en: "Blue Door", icon: "textures/ctrls/door_blue.tga", ctrl: "door_b" },
    { cell: "C", ru: "Дверь (кр.)", en: "Red Door", icon: "textures/ctrls/door_red.tga", ctrl: "door_c" },
    { cell: "D", ru: "Дверь (зел.)", en: "Green Door", icon: "textures/ctrls/door_green.tga", ctrl: "door_d" },
    { cell: "E", ru: "Дверь (кор.)", en: "Brown Door", icon: "textures/ctrls/door_brown.tga", ctrl: "door_e" },
    { cell: "i", ru: "Тайная цепь", en: "Secret Chain", icon: "textures/editor/chain.png", ctrl: "chain" },
    { cell: "=", ru: "Тайная лестн.", en: "Secret Ladder", icon: "textures/editor/brush_ladder.PNG", ctrl: "ladder" }
  ];

  var CTRL_TEMPLATES = [
    {
      key: "lift", ru: "Лифт", en: "Lift", icon: "textures/ctrls/platforms.tga",
      body:
        '\t$origin\n\t{\n\t\t$cell_pos %C %R\n\t\t$length 6\n\t\t$horz 0\n\t\t$pos 0\n\t}\n\t$alight 0\n\t$wait_time 1\n\t$dir -1\n' +
        '\t$rail_item "models/ctrls/rail_tile.mmd"\n\t$rail_close "models/ctrls/rail_end.mmd"\n\t$rail_tex "textures/ctrls/rail.tga"\n' +
        '\t$model "models/ctrls/lift_plat_02.mmd"\n\t$texture "textures/ctrls/platforms.tga"\n\t$move_speed 0.17\n\t$stop_time 3.0\n' +
        '\t$sound_loop "sounds/lift_loop.wav"\n\t$sound_stop "sounds/lift_stop.wav"\n\t$sound_touch "sounds/lift_kick.wav"\n'
    },
    {
      key: "conveyer", ru: "Конвейер", en: "Conveyer", icon: "textures/ctrls/pipe_d.png",
      body:
        '\t$alight 0\n\t$origin\n\t{\n\t\t$cell_pos %C %R\n\t\t$length 3\n\t}\n\t$model "models/ctrls/conv.mmd"\n' +
        '\t$texture "textures/ctrls/pipe_d.png"\n\t$speed 0.5\n\t$sound "sounds/conv_loop.wav"\n'
    },
    {
      key: "disapp_plat", ru: "Исчез. платф.", en: "Disapp. Plat", icon: "textures/ctrls/pl_00000.tga",
      body:
        '\t$origin\n\t{\n\t\t$cell_pos %C %R\n\t\t$length 4\n\t}\n\t$frames\n\t{\n' +
        '\t\t$texture "textures/ctrls/pl_00000.tga"\n\t\t$texture "textures/ctrls/pl_00001.tga"\n\t\t$texture "textures/ctrls/pl_00002.tga"\n' +
        '\t\t$texture "textures/ctrls/pl_00003.tga"\n\t\t$texture "textures/ctrls/pl_00004.tga"\n\t\t$texture "textures/ctrls/pl_00005.tga"\n' +
        '\t\t$fps 20\n\t}\n\t$wait_time 1\n\t$tex_speed 0.5\n\t$show_time 5\n\t$hide_time 2\n\t$sound "sounds/disapp_plat_loop.wav"\n'
    },
    {
      key: "restore_plat", ru: "Падающ. платф.", en: "Restore Plat", icon: "textures/ctrls/restore_plat.tga",
      body:
        '\t$alight 0\n\t$origin\n\t{\n\t\t$cell_pos %C %R\n\t}\n\t$model "models/ctrls/restore_plat.mmd"\n' +
        '\t$texture "textures/ctrls/restore_plat.tga"\n\t$fall_speed 0.3\n\t$elevate_speed 0.5\n\t$fall_dist 6\n' +
        '\t$sound_down "sounds/res_plat_down.wav"\n\t$sound_down_stop "sounds/res_plat_down_stop.wav"\n' +
        '\t$sound_up "sounds/res_plat_up.wav"\n\t$sound_up_stop "sounds/res_plat_up_stop.wav"\n'
    },
    {
      key: "force_field", ru: "Силовое поле", en: "Force Field", icon: "textures/ctrls/flash01.png",
      body:
        '\t$origin\n\t{\n\t\t$cell_pos %C %R\n\t\t$length 6\n\t\t$horz 0\n\t}\n\t$frames\n\t{\n' +
        '\t\t$texture "textures/ctrls/flash01.png"\n\t\t$texture "textures/ctrls/flash02.png"\n\t\t$texture "textures/ctrls/flash03.png"\n' +
        '\t\t$texture "textures/ctrls/flash04.png"\n\t\t$texture "textures/ctrls/flash05.png"\n\t\t$texture "textures/ctrls/flash06.png"\n\t}\n' +
        '\t$wait_time 0.3\n\t$vis_time 3.0\n\t$invis_time 3.0\n\t$flash_time 0.5\n\t$flash_count 18\n\t$flash_width 0.2\n\t$flash_fps 15\n' +
        '\t$sound "sounds/ffield_loop.wav"\n'
    }
  ];

  function defaultCtrlBlock(key) {
    if (key === "chain") return '$chain\n{\n\t$model "models/ctrls/chain.mmd"\n\t$texture "textures/ctrls/chain.tga"\n\t$alight 0\n}\n';
    if (key === "ladder") return '$ladder\n{\n\t$model "models/ctrls/ladder.mmd"\n\t$texture "textures/ctrls/ladder.tga"\n\t$mdl_cross "models/ctrls/perila.mmd"\n\t$tex_cross "textures/ctrls/pipe.tga"\n\t$alight 0\n}\n';
    if (key === "pipe") return '$pipe\n{\n\t$model "models/ctrls/pipe.mmd"\n\t$texture "textures/ctrls/pipe.tga"\n\t$base_model "models/ctrls/pipe_base.mmd"\n\t$alight 0\n}\n';
    if (key === "airway_down") return '$airway_down\n{\n\t$tex_base "textures/ctrls/pipe.tga"\n\t$model_base "models/ctrls/pipe_base.mmd"\n\t$part_tex "textures/shock.jpg"\n\t$part_count 50\n\t$part_speed 0.5 1\n\t$part_size 0.05 0.1\n\t$part_disp 0.01\n\t$part_color1 1 1 1 1\n\t$part_color2 1 0 0 1\n}\n';
    if (key === "fire") return '$fire\n{\n\t$texture "textures/ctrls/fire4.tga"\n\t$color 1 1 1 1\n\t$part_speed 0.2\n\t$part_size 0.2\n\t$max_parts 7\n\t$disperse 0.025\n\t$sound "sounds/fire_work.wav"\n}\n';
    if (key === "level_exit") return '$level_exit\n{\n\t$alight 1\n\t$model "models/ctrls/exit.mmd"\n\t$texture "textures/ctrls/exit.tga"\n\t$part_tex "textures/exit_part.jpg"\n\t$part_size 0.07\n\t$max_parts 15\n\t$part_speed 0.1\n\t$spawn_rot 7\n\t$color_top 0.5 0.5 1 1\n\t$color_bottom 1 0.5 0.5 1\n\t$sound "sounds/exit_teleporter_loop.wav"\n}\n';
    if (key && key.length === 6 && key.indexOf("door_") === 0) {
      var names = ["door_white", "door_blue", "door_red", "door_green", "door_brown"];
      var idx = Math.max(0, Math.min(4, key.charCodeAt(5) - 97));
      return "$" + key + '\n{\n\t$model "models/ctrls/door.mmd"\n\t$texture "textures/ctrls/' + names[idx] +
        '.tga"\n\t$open_speed 10.0\n\t$crack_speed 0.5\n\t$sound "sounds/door_open.wav"\n\t$sound_crack "sounds/asylum_door.wav"\n\t$sound_close "sounds/close_door.wav"\n\t$alight 0\n}\n';
    }
    return "";
  }

  function cellSwatch(ch) {
    switch (ch) {
      case "W": return "#4b4759";
      case "I": case "i": return "#d4b46a";
      case "-": case "=": return "#b07a3f";
      case "C": return "#d9784f";
      case "|": case "t": case "Y": return "#93a6b8";
      case "F": return "#f08a3c";
      case "E": return "#7aa2ff";
      case "A": return "#e9e6dc";
      case "B": return "#4f8fe0";
      case "D": return "#5abe6e";
      case "1": return "#6a6479";
      default: return "#1d1f2b";
    }
  }

  function bonusColorCss(name) {
    if (!name) return "#b8e6ff";
    if (name.indexOf("key_") === 0) return "#4f8fe0";
    if (name === "quest" || name === "totem") return "#f2c14e";
    if (name === "knife" || name === "torch" || name === "fomka") return "#e6965a";
    if (name === "mega_bonus" || name === "sys" || name === "life") return "#b394ff";
    return "#b8e6ff";
  }

  function monsterIconRel(name) {
    return "textures/editor/monster_" + String(name || "").replace(/_/g, "") + ".png";
  }

  function bonusIconRel(name) {
    if (name === "key_a") return "textures/editor/brush_key_white.tga";
    if (name === "key_b") return "textures/editor/brush_key_blue.tga";
    if (name === "key_c") return "textures/editor/brush_key_red.tga";
    if (name === "key_d") return "textures/editor/brush_key_green.tga";
    if (name === "mega_bonus") return "textures/editor/brush_megabonus.tga";
    if (name === "sys") return "textures/editor/brush_system.tga";
    if (name === "fomka" || name === "torch" || name === "knife" || name === "totem" || name === "quest") {
      return "textures/editor/brush_" + name + ".tga";
    }
    return "textures/editor/brush_diamond.tga";
  }

  function pathKindOfKey(key) {
    var k = String(key || "").toLowerCase();
    if (k.indexOf("mdl") !== -1 || k.indexOf("model") !== -1 || k === "rail_item" || k === "rail_close") return "model";
    if (k.indexOf("tex") !== -1) return "texture";
    return "";
  }

  /* ---------- Crisp Inline SVG Icons ---------- */
  var ICONS = {
    undo:   '<path d="M4.5 7.5H10a3.5 3.5 0 1 1 0 7H7"/><polyline points="7 4.5 4 7.5 7 10.5"/>',
    redo:   '<path d="M11.5 7.5H6a3.5 3.5 0 1 0 0 7h3"/><polyline points="9 4.5 12 7.5 9 10.5"/>',
    save:   '<path d="M12.5 14h-9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h7l3 3v8a1 1 0 0 1-1 1z"/><polyline points="11 14 11 9.5 5 9.5 5 14"/><polyline points="5 2 5 5.5 10 5.5"/>',
    play:   '<polygon points="4.5 3 13 8 4.5 13 4.5 3" fill="currentColor" stroke="none"/>',
    pause:  '<rect x="4" y="3" width="3" height="10" rx="0.6" fill="currentColor" stroke="none"/><rect x="9" y="3" width="3" height="10" rx="0.6" fill="currentColor" stroke="none"/>',
    reset:  '<line x1="4" y1="3.5" x2="4" y2="12.5"/><polygon points="12.5 3.5 5.5 8 12.5 12.5 12.5 3.5" fill="currentColor" stroke="none"/>',
    sun:    '<circle cx="8" cy="8" r="3"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/>',
    cube:   '<path d="M8 2l5.2 3v6L8 14 2.8 11V5L8 2z"/><polyline points="2.8 5 8 8 13.2 5"/><line x1="8" y1="8" x2="8" y2="14"/>',
    fit:    '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
    cam2d:  '<rect x="2" y="3.5" width="12" height="9" rx="1.5"/><circle cx="8" cy="8" r="2"/><path d="M8 3.5V1.8M8 14.2v-1.7"/>',
    code:   '<polyline points="5.5 4.5 2 8 5.5 11.5"/><polyline points="10.5 4.5 14 8 10.5 11.5"/><line x1="9" y1="3" x2="7" y2="13"/>',
    railL:  '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="6" y1="2.5" x2="6" y2="13.5"/>',
    railR:  '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><line x1="10" y1="2.5" x2="10" y2="13.5"/>',
    brush:  '<path d="M11.5 2.5l2 2-6.5 6.5-2.5.5.5-2.5 6.5-6.5z"/>',
    rect:   '<rect x="3" y="3" width="10" height="10" rx="1" stroke-dasharray="2.5 1.5"/>',
    pick:   '<path d="M13.3 2.7a1.7 1.7 0 0 0-2.4 0L9.2 4.4l-.8-.8-.9.9.8.8-4.5 4.5-.8 3.2 3.2-.8 4.5-4.5.8.8.9-.9-.8-.8 1.7-1.7a1.7 1.7 0 0 0 0-2.4z"/><path d="M5.5 10.5l-1.8 1.8"/>'
  };

  function svgIc(name, sz) {
    var d = ICONS[name] || "";
    var s = sz || 13;
    return '<svg class="azce-svg" width="' + s + '" height="' + s + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  }

  /* ---------- Dual-Source Storage Adapter (AzIdeFs resmod/ + AzGameFs MEMFS) ---------- */
  function createStorage(ctx) {
    var isProject = ctx.source === "project";
    var rawPath = normRel(ctx.path || ctx.rel || "");
    var resmodPrefix = "";
    if (isProject) {
      var low = rawPath.toLowerCase();
      var idx = low.indexOf("resmod/");
      if (idx !== -1) resmodPrefix = rawPath.slice(0, idx + 7);
      else resmodPrefix = "resmod/";
    }

    function toGameRel(p) {
      var s = normRel(p);
      var low = s.toLowerCase();
      var idx = low.indexOf("resmod/");
      if (idx !== -1) return s.slice(idx + 7);
      return s;
    }

    function findProjectRec(rel) {
      if (!win.AzIdeFs || !win.AzIdeFs.getActiveProject || !win.AzIdeFs.getActiveProject()) return null;
      var clean = normRel(rel);
      if (!clean) return null;
      var low = clean.toLowerCase();
      var wantPref = (resmodPrefix + clean).toLowerCase();
      var files = win.AzIdeFs.listFiles();
      for (var i = 0; i < files.length; i++) {
        var fp = normRel(files[i].path);
        var fpLow = fp.toLowerCase();
        if (fpLow === wantPref || fpLow === low || fpLow === ("resmod/" + low) || toGameRel(fp).toLowerCase() === low) {
          return win.AzIdeFs.getFile(files[i].path);
        }
      }
      return null;
    }

    var memfsIndex = null;
    var memfsIndexCount = -1;

    function getMemfsIndex() {
      if (!win.AzGameFs || typeof win.AzGameFs.listFiles !== "function") return null;
      var list = win.AzGameFs.listFiles();
      if (memfsIndex && memfsIndexCount === list.length) return memfsIndex;
      var byRel = Object.create(null);
      for (var i = 0; i < list.length; i++) {
        var r = typeof list[i] === "string" ? list[i] : (list[i] && list[i].rel);
        if (!r) continue;
        var norm = normRel(r);
        byRel[norm.toLowerCase()] = norm;
      }
      memfsIndex = { byRel: byRel };
      memfsIndexCount = list.length;
      return memfsIndex;
    }

    function findMemfsRel(rel) {
      if (!win.AzGameFs) return "";
      var clean = normRel(rel);
      if (!clean) return "";
      if (win.AzGameFs.exists(clean)) return clean;
      var low = clean.toLowerCase();
      if (win.AzGameFs.exists(low)) return low;
      var idx = getMemfsIndex();
      if (!idx) return "";
      if (idx.byRel[low]) return idx.byRel[low];
      return "";
    }

    function readBytes(rel) {
      var clean = toGameRel(rel);
      if (!clean) return null;
      var pRec = findProjectRec(clean);
      if (pRec && pRec.content != null) {
        if (pRec.kind === "binary") return new Uint8Array(pRec.content);
        if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(String(pRec.content));
      }
      if (win.AzGameFs) {
        var mRel = findMemfsRel(clean);
        if (mRel) {
          var b = win.AzGameFs.readFileBytes(mRel);
          if (b && b.byteLength) return b;
        }
      }
      return null;
    }

    function readText(rel) {
      var clean = toGameRel(rel);
      if (!clean) return null;
      var pRec = findProjectRec(clean);
      if (pRec && pRec.kind === "text") return String(pRec.content || "");
      if (win.AzGameFs) {
        var mRel = findMemfsRel(clean);
        if (mRel) {
          var gRec = win.AzGameFs.readFile(mRel);
          if (gRec && gRec.kind === "text") return String(gRec.text || "");
        }
      }
      return null;
    }

    function exists(rel) {
      var clean = toGameRel(rel);
      if (!clean) return false;
      if (findProjectRec(clean)) return true;
      return !!findMemfsRel(clean);
    }

    function syncResmod() {
      if (win.AzIdeFs && win.Module && win.Module.FS) {
        try { win.AzIdeFs.mountResmodToMemfs(win.Module.FS, ""); } catch (_) {}
      }
    }

    function writeText(rel, text) {
      var clean = toGameRel(rel);
      if (!clean) return Promise.resolve(false);
      if (isProject && win.AzIdeFs && win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
        var target = (resmodPrefix || "resmod/") + clean;
        return win.AzIdeFs.writeFile(target, String(text == null ? "" : text), "text").then(function () {
          syncResmod();
          return true;
        });
      }
      if (win.AzGameFs) {
        var ok = win.AzGameFs.writeText(clean, String(text == null ? "" : text));
        if (ok && win.AzGameFs.refreshTree) win.AzGameFs.refreshTree();
        return Promise.resolve(!!ok);
      }
      return Promise.resolve(false);
    }

    function writeBytes(rel, u8) {
      var clean = toGameRel(rel);
      if (!clean || !u8) return Promise.resolve(false);
      if (isProject && win.AzIdeFs && win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
        var target = (resmodPrefix || "resmod/") + clean;
        return win.AzIdeFs.writeFile(target, u8, "binary").then(function () {
          syncResmod();
          return true;
        });
      }
      if (win.AzGameFs) {
        var ok = win.AzGameFs.writeBytes(clean, u8);
        if (ok && win.AzGameFs.refreshTree) win.AzGameFs.refreshTree();
        return Promise.resolve(!!ok);
      }
      return Promise.resolve(false);
    }

    function deleteRel(rel) {
      var clean = toGameRel(rel);
      if (!clean) return;
      if (isProject && win.AzIdeFs && win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
        var pRec = findProjectRec(clean);
        if (pRec && pRec.path) {
          win.AzIdeFs.deletePath(pRec.path).then(syncResmod);
        }
        return;
      }
      if (win.AzGameFs && win.AzGameFs.exists(clean)) {
        win.AzGameFs.deleteFile(clean);
      }
    }

    function listFilesByExt(exts, dirPrefix) {
      var set = Object.create(null);
      var out = [];
      var prefLow = dirPrefix ? normRel(dirPrefix).toLowerCase() : "";
      function consider(raw) {
        var rel = toGameRel(raw);
        if (!rel) return;
        var low = rel.toLowerCase();
        if (prefLow && low.indexOf(prefLow) !== 0) return;
        var dot = low.lastIndexOf(".");
        var ext = dot > low.lastIndexOf("/") ? low.slice(dot) : "";
        if (exts && exts.indexOf(ext) === -1) return;
        if (!set[low]) { set[low] = true; out.push(rel); }
      }
      if (win.AzIdeFs && win.AzIdeFs.listFiles && win.AzIdeFs.getActiveProject && win.AzIdeFs.getActiveProject()) {
        var pf = win.AzIdeFs.listFiles();
        for (var i = 0; i < pf.length; i++) consider(pf[i].path);
      }
      if (win.AzGameFs && win.AzGameFs.listFiles) {
        var gf = win.AzGameFs.listFiles();
        for (var j = 0; j < gf.length; j++) {
          var r = typeof gf[j] === "string" ? gf[j] : (gf[j] && gf[j].rel);
          if (r) consider(r);
        }
      }
      out.sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
      return out;
    }

    function findParentLevelForRoom(roomRel) {
      var LS = win.AzLevelScript;
      var wantRoom = replaceExt(toGameRel(roomRel), ".room").toLowerCase();
      var candidates = listFilesByExt([".txt"], "levels/").sort(function (a, b) {
        var al = /^levels\/level_/i.test(a) ? 0 : 1;
        var bl = /^levels\/level_/i.test(b) ? 0 : 1;
        return al !== bl ? (al - bl) : a.localeCompare(b);
      });
      for (var i = 0; i < candidates.length; i++) {
        var rel = candidates[i];
        var txt = readText(rel);
        if (!txt || txt.indexOf("$rooms") === -1 || txt.indexOf("$maze") === -1) continue;
        var info = LS.parseLevelInfo(LS.parse(txt));
        if (!info) continue;
        for (var j = 0; j < info.rooms.length; j++) {
          var e = info.rooms[j];
          if (normRel(e.roomFile).toLowerCase() === wantRoom) {
            return { levelRel: rel, entry: e, info: info };
          }
        }
      }
      return null;
    }

    return {
      isProject: isProject,
      resmodPrefix: resmodPrefix,
      toGameRel: toGameRel,
      readBytes: readBytes,
      readText: readText,
      exists: exists,
      writeText: writeText,
      writeBytes: writeBytes,
      deleteRel: deleteRel,
      syncResmod: syncResmod,
      listFilesByExt: listFilesByExt,
      findParentLevelForRoom: findParentLevelForRoom,
      baseName: baseName,
      stemOf: stemOf,
      dirName: dirName,
      replaceExt: replaceExt
    };
  }

  /* ---------- Main Editor Instance Factory ---------- */
  function mountLevelWorkshop(box, ctx, entryKind) {
    var LS = win.AzLevelScript;
    var RC = win.AzRoomCore;
    var GL = win.AzRoomGl;
    var Atlas = win.AzLevelAtlas;
    var Dir = win.AzLevelDirector;

    if (!LS || !RC || !GL) return false;

    var storage = createStorage(ctx);
    var isLevelMode = entryKind === "level";
    var isBinaryRoom = entryKind === "room_binary";
    var isSourceRoom = entryKind === "room_source";
    var hostRel = storage.toGameRel(ctx.path || ctx.rel || "");
    var disposed = false;
    var rafId = 0;
    var lastFrameTs = 0;
    var suppressHostTextUpdate = false;

    // Editor shared controller state
    var ed = {
      T: T,
      esc: esc,
      storage: storage,
      entryKind: entryKind,
      isLevelMode: isLevelMode,
      isBinaryRoom: isBinaryRoom,
      isSourceRoom: isSourceRoom,
      title: stemOf(hostRel),
      parentLevelRel: "",

      levelDoc: new LS.ScriptDoc(),
      levelHash: "",
      level: null,
      levelError: "",

      rooms: Object.create(null),
      room: null,
      renderer: null,
      monsterRes: Object.create(null),
      bonusRes: Object.create(null),
      staticModels: [],
      allTextures: [],
      allModels: [],

      mode: "room", // "room" | "atlas" | "director"
      tool: "objects", // "objects" | "cells" | "decor" | "lights"
      cellTool: "brush", // "brush" | "rect" | "pick"
      brush: "W",
      brushCtrl: "",
      painting: false,
      paintChar: " ",
      paintTxDocs: null,
      rectCol: 0,
      rectRow: 0,

      decorSel: -1,
      decorDrag: false,
      decorOffCol: 0,
      decorOffRow: 0,
      decorPlace: 0, // 0 none, 1 static, 2 light
      decorModel: "",

      placeKind: "", // "" | "ctrl" | "monster" | "bonus"
      placeName: "",
      selKind: "",
      selIndex: -1,
      selCluster: -1,
      dragging: false,
      dragOffCol: 0,
      dragOffRow: 0,
      dragCol: 0,
      dragRow: 0,
      hoverCol: -1,
      hoverRow: -1,
      hoverValid: false,
      mouseX: -1,
      mouseY: -1,

      leftOpen: true,
      rightOpen: true,
      paletteTab: "cells", // cells | objects | monsters | bonuses | decor | light

      camera: { view: "grid", zoom: 1.0, panX: 0, panY: 0, orbitYaw: 0, orbitPitch: 0 },
      layers: { shell: true, lightmap: true, statics: true, grid: true, edges: true, ctrls: true, monsters: true, bonuses: true, lights: false, dimInactive: false },
      atlas: { zoom: 1.0, panX: 0, panY: 0, selId: -1, builtHash: "", cellsCache: Object.create(null), edges: [], issues: [], quest: [], hoverId: -1, hoverSlot: null, lastLayout: null },
      dir: {
        time: 0, playing: false, speed: 1.0, duration: 15.0, demoCam: false,
        tagTaken: Object.create(null), noteIdx: -1, keyIdx: -1, keyView: false,
        dragKey: false, dragPlane: [0, 0, 0], dragNormal: [0, 0, -1],
        camEye: [0, 0, 3], camForward: [0, 0, -1], tlMeta: null,
        ctrlHeld: false, tlHoverHandle: "", tlDrag: null, tlLive: null,
        noteBoxes: [], noteDrag: null, noteLive: null
      },

      standaloneMeta: { floorTex: "", wallTex: "", dark: false },
      bakeJob: null,
      statusMessage: "",
      statusIsErr: false,
      binaryDirty: false,
      modalHost: null
    };

    function createEmptyRoomState(id) {
      return {
        id: id,
        room: RC.createEmptyRoom(),
        roomOk: false,
        roomError: "",
        ctrlDoc: new LS.ScriptDoc(),
        monsterDoc: new LS.ScriptDoc(),
        bonusDoc: new LS.ScriptDoc(),
        demoDoc: new LS.ScriptDoc(),
        sourceDoc: new LS.ScriptDoc(),
        demo: { loaded: false, hasStart: false, startNode: -1, startPos: [0, 0, 2.8], startView: [0, 0, 0], cam: [], view: [], camEnd: 0, viewEnd: 0, moveNodes: [] },
        demoHash: "",
        ctrls: [],
        monsters: [],
        bonuses: [],
        scene: { meshes: [], quads: [], ctrlClusters: Object.create(null) },
        source: RC.createEmptyRoomSource(),
        sourceHash: "",
        cells: new Array(RC.RoomGrid.kCols * RC.RoomGrid.kRows).fill(" "),
        statics: [],
        lights: [],
        geometryChanged: false,
        shellEdit: null,
        liveShell: null,
        sourceGeomInitSig: "",
        sourceUvInitSig: "",
        lightsInitSig: "",
        baseLights: null,
        baseAmbient: null,
        liveShellSig: "",
        liveLmSig: "",
        liveLmRgba: null,
        liveBakeGen: 0,
        edgeMeshSig: "",
        edgeMeshFront: null,
        edgeMeshSide: null,
        synthetic: false,
        baked: false,
        bakedSourceHash: "",
        undoOrder: [],
        redoOrder: []
      };
    }
    ed.createEmptyRoomState = createEmptyRoomState;

    function tryParseRoom(bytes, rel) {
      try {
        var rm = RC.parseRoomFile(bytes);
        rm.path = rel || "";
        return { ok: true, room: rm, error: "" };
      } catch (err) {
        return { ok: false, room: null, error: (err && err.message) ? err.message : String(err) };
      }
    }

    function buildSyntheticRoom(st, roomRel) {
      var src = RC.parseRoomSource(st.sourceDoc.text);
      if (!src) {
        st.roomError = T("Ошибка парсинга исходника комнаты", "Failed to parse room source");
        return false;
      }
      st.source = src;
      var shell = RC.buildRoomShell(st.source, false);
      st.cells = RC.sourceCells(st.source);
      RC.shellToRoom(shell, st.cells, st.room);
      st.room.ambient = st.source.ambient.slice();
      st.room.path = roomRel || "";
      st.roomOk = true;
      st.synthetic = true;
      st.roomError = "";
      return true;
    }
    ed.buildSyntheticRoom = buildSyntheticRoom;

    function loadResources() {
      ed.monsterRes = Object.create(null);
      ed.bonusRes = Object.create(null);
      var mTxt = storage.readText("scripts/monster_res.txt");
      if (mTxt) ed.monsterRes = LS.parseMonsterRes(mTxt);
      var bTxt = storage.readText("scripts/bonus_res.txt");
      if (bTxt) ed.bonusRes = LS.parseBonusRes(bTxt);
      ed.staticModels = storage.listFilesByExt([".mmd"], "models/statics/");
      ed.allModels = storage.listFilesByExt([".mmd"], "models/");
      ed.allTextures = storage.listFilesByExt([".tga", ".png", ".jpg", ".jpeg", ".bmp"], "textures/");
    }

    function setStatus(msg, isErr) {
      ed.statusMessage = msg || "";
      ed.statusIsErr = !!isErr;
      renderStatusBar();
    }
    ed.setStatus = setStatus;

    function notify(title, detail, kind) {
      if (typeof ctx.onNotify === "function") ctx.onNotify(title, detail, kind);
      else if (typeof ctx.notify === "function") ctx.notify(title, detail, kind);
    }

    function hasUnsaved() {
      if (ed.binaryDirty) return true;
      if (isLevelMode && ed.levelDoc.modified) return true;
      var ids = Object.keys(ed.rooms);
      for (var i = 0; i < ids.length; i++) {
        var id = parseInt(ids[i], 10);
        if (isLevelMode && ed.level && !ed.level.roomById(id)) continue;
        var r = ed.rooms[id];
        if (!r) continue;
        if (r.ctrlDoc.modified || r.monsterDoc.modified || r.bonusDoc.modified || r.sourceDoc.modified || r.demoDoc.modified) {
          return true;
        }
      }
      return false;
    }

    function countUnsaved() {
      var n = (isLevelMode && ed.levelDoc.modified ? 1 : 0) + (ed.binaryDirty ? 1 : 0);
      var ids = Object.keys(ed.rooms);
      for (var i = 0; i < ids.length; i++) {
        var id = parseInt(ids[i], 10);
        if (isLevelMode && ed.level && !ed.level.roomById(id)) continue;
        var r = ed.rooms[id];
        if (!r) continue;
        if (r.ctrlDoc.modified) n++;
        if (r.monsterDoc.modified) n++;
        if (r.bonusDoc.modified) n++;
        if (r.sourceDoc.modified) n++;
        if (r.demoDoc.modified) n++;
      }
      return n;
    }

    function markDirty() {
      var dirty = hasUnsaved();
      if (typeof ctx.onDirtyChange === "function") ctx.onDirtyChange(dirty);
      syncToolbarState();
      renderStatusBar();
      renderMazeMini();
    }
    ed.markDirty = markDirty;

    function syncLevelDocToHost() {
      if (isLevelMode && typeof ctx.setText === "function") {
        suppressHostTextUpdate = true;
        try { ctx.setText(ed.levelDoc.text); } finally { suppressHostTextUpdate = false; }
      }
    }
    ed.syncLevelDocToHost = syncLevelDocToHost;

    function syncSourceDocToHost() {
      if (isSourceRoom && ed.room && typeof ctx.setText === "function") {
        suppressHostTextUpdate = true;
        try { ctx.setText(ed.room.sourceDoc.text); } finally { suppressHostTextUpdate = false; }
      }
    }

    function reparseLevel() {
      if (!isLevelMode) return;
      var h = strHash(ed.levelDoc.text);
      if (h === ed.levelHash) return;
      ed.levelHash = h;
      ed.levelError = "";
      var parsed = LS.parseLevelInfo(ed.levelDoc.root);
      if (!parsed) {
        ed.levelError = T("Файл не содержит блоков $rooms и $maze", "File is missing $rooms and $maze blocks");
      } else {
        ed.level = parsed;
      }
    }
    ed.reparseLevel = reparseLevel;

    function currentRoomMeta() {
      if (ed.level && ed.room) {
        var e = ed.level.roomById(ed.room.id);
        if (e) return { floorTex: e.floorTex, wallTex: e.wallTex, dark: e.type === "dark", entry: e };
      }
      return { floorTex: ed.standaloneMeta.floorTex, wallTex: ed.standaloneMeta.wallTex, dark: ed.standaloneMeta.dark, entry: null };
    }

    function cloneLight(l) {
      return {
        pos: [l.pos[0], l.pos[1], l.pos[2]],
        range: l.range,
        color: [l.color[0], l.color[1], l.color[2], l.color[3] || 0]
      };
    }

    function lightKeyOf(l) {
      return l.pos[0].toFixed(3) + "," + l.pos[1].toFixed(3) + "," + l.pos[2].toFixed(3) + "," +
        l.range.toFixed(3) + "," + l.color[0].toFixed(3) + "," + l.color[1].toFixed(3) + "," + l.color[2].toFixed(3);
    }

    function diffLights(baseList, curList) {
      var counts = Object.create(null);
      var removed = [], added = [];
      var i, k;
      for (i = 0; i < baseList.length; i++) {
        k = lightKeyOf(baseList[i]);
        if (!counts[k]) counts[k] = [];
        counts[k].push(baseList[i]);
      }
      for (i = 0; i < curList.length; i++) {
        k = lightKeyOf(curList[i]);
        if (counts[k] && counts[k].length) counts[k].pop();
        else added.push(curList[i]);
      }
      var keys = Object.keys(counts);
      for (i = 0; i < keys.length; i++) {
        var rem = counts[keys[i]];
        for (var j = 0; j < rem.length; j++) removed.push(rem[j]);
      }
      return { removed: removed, added: added };
    }

    function sourceGeomSignature(src) {
      if (!src) return "";
      var def = src.deform ? src.deform.map(function (d) { return d[0] + ":" + d[1]; }).join(",") : "";
      return [
        src.backWall,
        src.ladderCut, src.ladderCross, src.chainCut, src.chainCross,
        src.deformX ? 1 : 0, def
      ].join("|");
    }

    function sourceUvSignature(src) {
      if (!src) return "";
      return src.texWallScale + "|" + src.texFloorScale;
    }

    function lightsSignature(src, lights) {
      var amb = (src && src.ambient) ? src.ambient.map(function (v) { return Number(v).toFixed(4); }).join(",") : "0,0,0";
      var ls = (lights || []).map(lightKeyOf).join(";");
      return amb + "|" + ls;
    }

    function resetLiveBaseline(r) {
      if (!r) return;
      r.sourceGeomInitSig = sourceGeomSignature(r.source);
      r.sourceUvInitSig = sourceUvSignature(r.source);
      r.lightsInitSig = lightsSignature(r.source, r.lights);
      r.baseLights = (r.lights || []).map(cloneLight);
      r.baseAmbient = r.source && r.source.ambient ? r.source.ambient.slice() : [0.3, 0.3, 0.3];
      r.liveShell = null;
      r.liveShellSig = "";
      r.liveLmRgba = null;
      r.liveLmSig = "";
      r.liveBakeGen = (r.liveBakeGen || 0) + 1;
    }

    function scheduleShadowedLiveBake(r, quads, lights, ambient, cacheKey) {
      var gen = ++r.liveBakeGen;
      var lightsCopy = lights.map(cloneLight);
      var ambCopy = ambient.slice();
      RC.bakeLightmapAsync(
        quads,
        lightsCopy,
        ambCopy,
        null,
        function () { return disposed || ed.room !== r || r.liveBakeGen !== gen; }
      ).then(function (rgba) {
        if (!rgba || disposed || ed.room !== r || r.liveBakeGen !== gen) return;
        r.liveLmRgba = rgba;
        r.liveLmSig = cacheKey;
        if (ed.renderer) {
          ed.renderer.setLiveLightmap(rgba);
          scheduleRender();
        }
      });
    }

    function updateLiveRoomPreview(forceLight) {
      var r = ed.room;
      if (!r || !r.sourceDoc.loaded || !ed.renderer) return;
      var geomSig = sourceGeomSignature(r.source);
      var uvSig = sourceUvSignature(r.source);
      var lmSig = lightsSignature(r.source, r.lights);
      if (!r.sourceGeomInitSig) {
        r.sourceGeomInitSig = geomSig;
        r.sourceUvInitSig = uvSig;
        r.lightsInitSig = lmSig;
        r.baseLights = (r.lights || []).map(cloneLight);
        r.baseAmbient = r.source.ambient.slice();
      }

      var geomDirty = (geomSig !== r.sourceGeomInitSig);
      var uvDirty = (uvSig !== r.sourceUvInitSig);
      var lightDirty = forceLight || (lmSig !== r.lightsInitSig);

      if (geomDirty) {
        var rowSig = r.cells ? r.cells.join("") : "";
        var fullShSig = geomSig + "|" + uvSig + "#" + rowSig;
        if (r.liveShellSig !== fullShSig || !r.liveShell) {
          r.liveShell = RC.buildRoomShell(r.source, true);
          r.liveShellSig = fullShSig;
          r.liveLmSig = "";
        }
        r.geometryChanged = true;
        ed.renderer.setLiveShell(r.liveShell);
        ed.renderer.setShellEdit(null);
        var needLmKey = fullShSig + "@" + lmSig;
        if (r.liveLmSig !== needLmKey) {
          r.liveLmSig = needLmKey;
          scheduleShadowedLiveBake(r, r.liveShell.quads, r.lights, r.source.ambient, needLmKey);
        } else if (r.liveLmRgba) {
          ed.renderer.setLiveLightmap(r.liveLmRgba);
        }
        return;
      }

      if (uvDirty) {
        var uvRowSig = "uv|" + uvSig + "#" + (r.cells ? r.cells.join("") : "");
        if (r.liveShellSig !== uvRowSig || !r.liveShell) {
          var uvShell = RC.buildRoomShell(r.source, false);
          // Reuse existing packed lightmapMesh when wall cells haven't changed so original shadows stay intact
          if (r.roomOk && r.room && !RC.isMeshEmpty(r.room.lightmapMesh)) {
            uvShell.lightmapMesh = r.room.lightmapMesh;
          }
          r.liveShell = uvShell;
          r.liveShellSig = uvRowSig;
        }
        r.geometryChanged = true;
        ed.renderer.setLiveShell(r.liveShell);
        ed.renderer.setShellEdit(null);
      } else if (r.liveShell) {
        r.liveShell = null;
        r.liveShellSig = "";
        ed.renderer.setLiveShell(null);
      }

      if (lightDirty) {
        var lKey = "lm@" + lmSig;
        if (r.liveLmSig === lKey && r.liveLmRgba) {
          ed.renderer.setLiveLightmap(r.liveLmRgba);
          return;
        }
        var hasBaseLm = !!(r.roomOk && r.room && r.room.lightmap && r.room.lightmap.length === RC.LIGHTMAP_SIZE * RC.LIGHTMAP_SIZE * 4 && !RC.isMeshEmpty(r.room.lightmapMesh));
        if (hasBaseLm && r.baseLights && typeof RC.applyLightmapDelta === "function") {
          var diff = diffLights(r.baseLights, r.lights);
          if (diff.removed.length + diff.added.length <= 6) {
            r.liveBakeGen++;
            var nextRgba = RC.applyLightmapDelta(
              r.room.lightmapMesh,
              r.room.lightmap,
              diff.removed,
              diff.added,
              r.baseAmbient || r.source.ambient,
              r.source.ambient
            );
            if (nextRgba) {
              r.liveLmRgba = nextRgba;
              r.liveLmSig = lKey;
              ed.renderer.setLiveLightmap(nextRgba);
              return;
            }
          }
          r.liveLmSig = lKey;
          scheduleShadowedLiveBake(r, RC.quadsFromLightmapMesh(r.room.lightmapMesh), r.lights, r.source.ambient, lKey);
        } else {
          var synShell = RC.buildRoomShell(r.source, true);
          if (r.synthetic) RC.shellToRoom(synShell, r.cells, r.room);
          r.liveLmSig = lKey;
          scheduleShadowedLiveBake(r, synShell.quads, r.lights, r.source.ambient, lKey);
        }
      } else if (r.liveLmRgba) {
        r.liveBakeGen++;
        r.liveLmRgba = null;
        r.liveLmSig = "";
        ed.renderer.setLiveLightmap(null);
      }
    }

    function refreshRendererRoom() {
      if (!ed.renderer || !ed.room) return;
      var meta = currentRoomMeta();
      ed.renderer.setRoom(ed.room.roomOk ? ed.room.room : null, meta.floorTex, meta.wallTex, meta.dark);
      ed.renderer.setDecor(ed.room.sourceDoc.loaded ? ed.room.statics : null, ed.room.sourceDoc.loaded ? ed.room.lights : null);
      if (ed.room.sourceDoc.loaded) {
        updateWallPreview();
        updateLiveRoomPreview(false);
      } else {
        ed.renderer.setShellEdit(null);
        ed.renderer.setLiveShell(null);
        ed.renderer.setLiveLightmap(null);
      }
    }
    ed.refreshRendererRoom = refreshRendererRoom;

    function updateWallPreview() {
      var r = ed.room;
      if (!r || !r.sourceDoc.loaded) return;
      if (r.synthetic && !r.baked) {
        var shell = RC.buildRoomShell(r.source, true);
        RC.shellToRoom(shell, r.cells, r.room);
        r.geometryChanged = false;
        r.shellEdit = null;
        if (ed.renderer) ed.renderer.setShellEdit(null);
        return;
      }
      r.geometryChanged = false;
      if (r.roomOk && r.room.cells) {
        for (var i = 0; i < r.cells.length; i++) {
          if ((r.cells[i] === "W") !== (r.room.cells[i] === "W")) {
            r.geometryChanged = true;
            break;
          }
        }
      }
      if (r.sourceGeomInitSig &&
          (sourceGeomSignature(r.source) !== r.sourceGeomInitSig || sourceUvSignature(r.source) !== r.sourceUvInitSig)) {
        r.geometryChanged = true;
      }
      r.shellEdit = (r.geometryChanged && !r.liveShell) ? RC.buildShellEdit(r.room, r.cells) : null;
      if (ed.renderer) ed.renderer.setShellEdit(r.shellEdit);
    }

    function rebuildDecor(liveLight) {
      var r = ed.room;
      if (!r) return;
      var dec = RC.toRoomDecor(r.source);
      r.statics = dec.statics;
      r.lights = dec.lights;
      if (ed.renderer && r.sourceDoc.loaded) {
        ed.renderer.setDecor(r.statics, r.lights);
        if (liveLight) updateLiveRoomPreview(true);
      }
    }

    function syncSource() {
      var r = ed.room;
      if (!r || !r.sourceDoc.loaded) return;
      var h = strHash(r.sourceDoc.text);
      if (h === r.sourceHash) return;
      r.sourceHash = h;
      var src = RC.parseRoomSource(r.sourceDoc.text);
      if (src) {
        r.source = src;
        r.cells = RC.sourceCells(r.source);
        rebuildDecor(false);
        updateWallPreview();
        updateLiveRoomPreview(false);
        if (ed.decorSel >= r.source.items.length) ed.decorSel = -1;
      }
    }

    function syncDemo() {
      var r = ed.room;
      if (!r) return;
      if (!r.demoDoc.loaded) {
        r.demo = { loaded: false, hasStart: false, startNode: -1, startPos: [0, 0, 2.8], startView: [0, 0, 0], cam: [], view: [], camEnd: 0, viewEnd: 0, moveNodes: [] };
        r.demoHash = "";
        return;
      }
      var h = strHash(r.demoDoc.text);
      if (h === r.demoHash) return;
      r.demoHash = h;
      r.demo = LS.parseDemoInfo(r.demoDoc.root);
      var keys = ed.dir.keyView ? r.demo.view : r.demo.cam;
      if (ed.dir.keyIdx >= keys.length) ed.dir.keyIdx = -1;
    }

    function reparseRoomDocs() {
      var r = ed.room;
      if (!r) return;
      r.ctrls = r.ctrlDoc.loaded ? LS.parseCtrls(r.ctrlDoc.root) : [];
      r.monsters = r.monsterDoc.loaded ? LS.parseMonsters(r.monsterDoc.root) : [];
      r.bonuses = r.bonusDoc.loaded ? LS.parseBonuses(r.bonusDoc.root) : [];
      syncSource();
      syncDemo();
      if (r.roomOk) {
        var grid = r.sourceDoc.loaded ? r.cells : r.room.cells;
        var t = ed.mode === "director" ? ed.dir.time : -1;
        r.scene = RC.buildRoomScene(grid, r.ctrlDoc.root, r.ctrls, t);
      }
      var valid = function (len) { return ed.selIndex >= 0 && ed.selIndex < len; };
      if ((ed.selKind === "ctrl" && !valid(r.ctrls.length)) ||
          (ed.selKind === "monster" && !valid(r.monsters.length)) ||
          (ed.selKind === "bonus" && !valid(r.bonuses.length))) {
        ed.selKind = "";
        ed.selIndex = -1;
        ed.selCluster = -1;
      } else if (ed.selKind === "ctrl" && ed.selCluster >= 0) {
        var cls = r.scene && r.scene.ctrlClusters && r.scene.ctrlClusters[ed.selIndex];
        if (cls && ed.selCluster >= cls.length) ed.selCluster = -1;
      }
      if (isSourceRoom) syncSourceDocToHost();
    }
    ed.reparseRoomDocs = reparseRoomDocs;

    function loadScriptDoc(doc, rel) {
      if (!rel) return;
      var txt = storage.readText(rel);
      if (txt !== null) doc.initText(rel, txt);
    }

    function openRoom(id) {
      ed.statusMessage = "";
      ed.statusIsErr = false;
      ed.selKind = "";
      ed.selIndex = -1;
      ed.selCluster = -1;
      ed.dragging = false;
      ed.decorSel = -1;
      ed.decorDrag = false;
      ed.painting = false;
      ed.dir.noteIdx = -1;
      ed.dir.keyIdx = -1;
      ed.dir.time = 0;
      ed.dir.tagTaken = Object.create(null);

      var st = ed.rooms[id];
      if (!st) {
        st = createEmptyRoomState(id);
        var e = ed.level ? ed.level.roomById(id) : null;
        if (e) {
          var bytes = e.roomFile ? storage.readBytes(e.roomFile) : null;
          if (bytes) {
            var rf = tryParseRoom(bytes, e.roomFile);
            if (rf.ok) {
              st.room = rf.room;
              st.roomOk = true;
            } else {
              st.roomError = rf.error;
            }
          } else {
            st.roomError = T("Файл комнаты не найден: ", "Room file not found: ") + (e.roomFile || "(empty)");
          }
          loadScriptDoc(st.ctrlDoc, e.activeItems);
          loadScriptDoc(st.monsterDoc, e.monsters);
          loadScriptDoc(st.bonusDoc, e.bonuses);
          loadScriptDoc(st.demoDoc, e.demo);

          if (e.roomFile) {
            var srcRel = replaceExt(e.roomFile, ".txt");
            var srcTxt = storage.readText(srcRel);
            var validSrc = srcTxt !== null && RC.parseRoomSource(srcTxt) !== null;
            if (st.roomOk) {
              if (validSrc) {
                st.sourceDoc.initText(srcRel, srcTxt);
              } else {
                st.source = RC.importFromRoom(st.room);
                st.sourceDoc.initText(srcRel, RC.writeRoomSource(st.source));
              }
            } else if (validSrc) {
              st.sourceDoc.initText(srcRel, srcTxt);
              buildSyntheticRoom(st, e.roomFile);
            }
          }
        } else {
          st.roomError = T("Комната не описана в $rooms", "Room is missing from $rooms");
        }
        ed.rooms[id] = st;
      }

      ed.room = st;
      reparseRoomDocs();
      refreshRendererRoom();
      if (ed.mode === "director") {
        ed.dir.duration = Math.max(15.0, (st.demo.camEnd || 0) + 2.0, (st.demo.viewEnd || 0) + 2.0);
        ed.dir.playing = false;
      }
      renderPanels();
      renderMazeMini();
      renderPalette();
      syncToolbarState();
      scheduleRender();
    }
    ed.openRoom = openRoom;

    function openStandaloneRoom() {
      var st = createEmptyRoomState(0);
      var roomRel = replaceExt(hostRel, ".room");
      var srcRel = replaceExt(hostRel, ".txt");
      var basePrefix = replaceExt(hostRel, "");

      var parent = storage.findParentLevelForRoom(roomRel);
      if (parent) {
        ed.parentLevelRel = parent.levelRel;
        ed.standaloneMeta.floorTex = parent.entry.floorTex || "";
        ed.standaloneMeta.wallTex = parent.entry.wallTex || "";
        ed.standaloneMeta.dark = parent.entry.type === "dark";
        loadScriptDoc(st.ctrlDoc, parent.entry.activeItems);
        loadScriptDoc(st.monsterDoc, parent.entry.monsters);
        loadScriptDoc(st.bonusDoc, parent.entry.bonuses);
        loadScriptDoc(st.demoDoc, parent.entry.demo);
      } else {
        loadScriptDoc(st.ctrlDoc, basePrefix + "_ctrl.txt");
        loadScriptDoc(st.monsterDoc, basePrefix + "_monster.txt");
        loadScriptDoc(st.bonusDoc, basePrefix + "_bonus.txt");
        loadScriptDoc(st.demoDoc, basePrefix + "_demo.txt");
        // Pick sensible fallback floor/wall textures if available in MEMFS
        var walls = ed.allTextures.filter(function (t) { return /wall|stone|brick|castle/i.test(t); });
        var floors = ed.allTextures.filter(function (t) { return /floor|ground|tile|brick/i.test(t); });
        ed.standaloneMeta.wallTex = walls[0] || ed.allTextures[0] || "";
        ed.standaloneMeta.floorTex = floors[0] || walls[0] || ed.allTextures[0] || "";
      }

      if (isBinaryRoom) {
        var rf = tryParseRoom(ctx.bytes, roomRel);
        if (rf.ok) {
          st.room = rf.room;
          st.roomOk = true;
          var existingSrc = storage.readText(srcRel);
          if (existingSrc !== null && RC.parseRoomSource(existingSrc) !== null) {
            st.sourceDoc.initText(srcRel, existingSrc);
          } else {
            st.source = RC.importFromRoom(st.room);
            st.sourceDoc.initText(srcRel, RC.writeRoomSource(st.source));
          }
        } else {
          st.roomError = rf.error || T("Ошибка чтения .room", "Failed to read .room");
        }
      } else {
        // Room source .txt
        var txt = typeof ctx.getText === "function" ? ctx.getText() : String(ctx.text || "");
        st.sourceDoc.initText(srcRel, txt);
        var binBytes = storage.readBytes(roomRel);
        if (binBytes) {
          var rf2 = tryParseRoom(binBytes, roomRel);
          if (rf2.ok) {
            st.room = rf2.room;
            st.roomOk = true;
          }
        }
        if (!st.roomOk) buildSyntheticRoom(st, roomRel);
      }

      ed.rooms[0] = st;
      ed.room = st;
      reparseRoomDocs();
      refreshRendererRoom();
    }

    /* ---------- Document Editing, Undo/Redo, Save ---------- */
    function docForPick(kind) {
      if (!ed.room) return null;
      if (kind === "ctrl") return ed.room.ctrlDoc;
      if (kind === "monster") return ed.room.monsterDoc;
      if (kind === "bonus") return ed.room.bonusDoc;
      return null;
    }

    function commitDoc(doc, node, props) {
      if (!doc || !node) return;
      if (!doc.editBlock(node, props)) return;
      ed.room.undoOrder.push(doc);
      ed.room.redoOrder.length = 0;
      reparseRoomDocs();
      markDirty();
      renderPanels();
      scheduleRender();
    }
    ed.commitDoc = commitDoc;

    function commitPick(kind, nodeIdx, props) {
      var doc = docForPick(kind);
      if (!doc || !doc.root || nodeIdx < 0 || nodeIdx >= doc.root.children.length) return;
      commitDoc(doc, doc.root.children[nodeIdx], props);
    }

    function posValuePreserveTail(kind, nodeIdx, key, col, row) {
      var val = LS.formatNum(col) + " " + LS.formatNum(row);
      var doc = docForPick(kind);
      if (!doc || !doc.root || nodeIdx >= doc.root.children.length) return val;
      var n = doc.root.children[nodeIdx];
      var sl = key.indexOf("/");
      if (sl !== -1) {
        n = n.find(key.slice(0, sl));
        if (!n) return val;
      }
      var p = n.find(sl === -1 ? key : key.slice(sl + 1));
      if (p && p.values.length > 2) {
        for (var i = 2; i < p.values.length; i++) val += " " + p.values[i];
      }
      return val;
    }

    function commitSource(undoGroup) {
      var r = ed.room;
      if (!r) return false;
      var changed = false;
      var text = RC.writeRoomSource(r.source);
      if (text !== r.sourceDoc.text) {
        r.sourceDoc.setText(text, true);
        changed = true;
        if (Array.isArray(undoGroup)) {
          undoGroup.push(r.sourceDoc);
        } else {
          r.undoOrder.push(r.sourceDoc);
          r.redoOrder.length = 0;
        }
      }
      r.sourceHash = "";
      delete ed.atlas.cellsCache[r.id];
      ed.atlas.builtHash = "";
      reparseRoomDocs();
      markDirty();
      renderPanels();
      scheduleRender();
      return changed;
    }

    function ensureCtrlBlock(key, undoGroup) {
      if (!key || !ed.room) return false;
      for (var i = 0; i < ed.room.ctrls.length; i++) {
        if (ed.room.ctrls[i].key === key) return false;
      }
      var e = ed.level ? ed.level.roomById(ed.room.id) : null;
      if (!ed.room.ctrlDoc.loaded) {
        var rel = (e && e.activeItems) ? e.activeItems : (replaceExt(hostRel, "") + "_ctrl.txt");
        if (!rel) {
          setStatus(T("У комнаты не задан файл $active_items", "Room has no $active_items file"), true);
          return false;
        }
        ed.room.ctrlDoc.createEmpty(rel);
      }
      var block = defaultCtrlBlock(key);
      if (!block) return false;
      ed.room.ctrlDoc.appendBlock(null, block);
      if (Array.isArray(undoGroup)) {
        undoGroup.push(ed.room.ctrlDoc);
      } else {
        ed.room.undoOrder.push(ed.room.ctrlDoc);
        ed.room.redoOrder.length = 0;
      }
      reparseRoomDocs();
      markDirty();
      renderPanels();
      scheduleRender();
      return true;
    }

    function placeEntityAt(col, row) {
      var doc = docForPick(ed.placeKind);
      var e = ed.level ? ed.level.roomById(ed.room.id) : null;
      if (!doc) return;
      if (!doc.loaded) {
        var rel = "";
        if (e) rel = ed.placeKind === "ctrl" ? e.activeItems : (ed.placeKind === "monster" ? e.monsters : e.bonuses);
        else rel = replaceExt(hostRel, "") + (ed.placeKind === "ctrl" ? "_ctrl.txt" : (ed.placeKind === "monster" ? "_monster.txt" : "_bonus.txt"));
        if (!rel) {
          setStatus(T("В описании комнаты нет пути к файлу", "Room entry has no target file path"), true);
          return;
        }
        doc.createEmpty(rel);
      }
      var cStr = LS.formatNum(col), rStr = LS.formatNum(row);
      var block = "";
      if (ed.placeKind === "monster") {
        var monPos = cStr + " " + rStr;
        if (ed.placeName === "bat") {
          monPos = cStr + " " + rStr + " " + LS.formatNum(Math.min(RC.RoomGrid.kCols - 2, col + 4)) + " " + rStr;
        } else if (ed.placeName === "skull" || ed.placeName === "j_skull") {
          monPos = cStr + " " + rStr + " 3 3";
        }
        block = "$monster\n{\n\t$name " + LS.quote(ed.placeName) + "\n\t$pos " + monPos + "\n\t$dir -1\n\t$level 0\n}\n";
      } else if (ed.placeKind === "bonus") {
        block = "$bonus\n{\n\t$name " + LS.quote(ed.placeName) + "\n\t$pos " + cStr + " " + rStr + "\n}\n";
      } else {
        for (var i = 0; i < CTRL_TEMPLATES.length; i++) {
          if (CTRL_TEMPLATES[i].key === ed.placeName) {
            block = "$" + CTRL_TEMPLATES[i].key + "\n{\n" +
              CTRL_TEMPLATES[i].body.replace(/%C/g, cStr).replace(/%R/g, rStr) + "}\n";
            break;
          }
        }
      }
      if (!block) return;
      doc.appendBlock(null, block);
      ed.room.undoOrder.push(doc);
      ed.room.redoOrder.length = 0;
      var placed = ed.placeKind;
      reparseRoomDocs();
      ed.selKind = placed;
      ed.selIndex = (placed === "ctrl" ? ed.room.ctrls.length : (placed === "monster" ? ed.room.monsters.length : ed.room.bonuses.length)) - 1;
      ed.selCluster = -1;
      markDirty();
      renderPanels();
      scheduleRender();
    }

    function removeSelected() {
      var doc = docForPick(ed.selKind);
      if (!doc || ed.selIndex < 0) return;

      // When a single disconnected instance of a cell-based control (e.g. one of two fires/doors/ladders)
      // is selected in the viewport, remove only that instance's cells (and remove the $ctrl block too if it was the last one).
      if (ed.selKind === "ctrl" && ed.selCluster >= 0 && ed.room && ed.room.sourceDoc && ed.room.sourceDoc.loaded) {
        var cClusters = ed.room.scene && ed.room.scene.ctrlClusters && ed.room.scene.ctrlClusters[ed.selIndex];
        if (cClusters && ed.selCluster < cClusters.length && cClusters[ed.selCluster] && cClusters[ed.selCluster].length) {
          var grpCells = cClusters[ed.selCluster];
          for (var gi = 0; gi < grpCells.length; gi++) {
            setCellChar(grpCells[gi][0], grpCells[gi][1], " ");
          }
          if (cClusters.length > 1) {
            ed.selKind = "";
            ed.selIndex = -1;
            ed.selCluster = -1;
            commitSource();
            return;
          }
          var lastCtrl = ed.room.ctrls[ed.selIndex];
          var tx = [];
          commitSource(tx);
          if (lastCtrl && lastCtrl.node >= 0 && lastCtrl.node < doc.root.children.length) {
            doc.removeBlock(doc.root.children[lastCtrl.node]);
            tx.push(doc);
          }
          if (tx.length) {
            ed.room.undoOrder.push(tx.length === 1 ? tx[0] : tx);
            ed.room.redoOrder.length = 0;
          }
          ed.selKind = "";
          ed.selIndex = -1;
          ed.selCluster = -1;
          reparseRoomDocs();
          markDirty();
          renderPanels();
          scheduleRender();
          return;
        }
      }

      var nodeIdx = -1;
      if (ed.selKind === "ctrl" && ed.room.ctrls[ed.selIndex]) nodeIdx = ed.room.ctrls[ed.selIndex].node;
      else if (ed.selKind === "monster" && ed.room.monsters[ed.selIndex]) nodeIdx = ed.room.monsters[ed.selIndex].node;
      else if (ed.selKind === "bonus" && ed.room.bonuses[ed.selIndex]) nodeIdx = ed.room.bonuses[ed.selIndex].node;
      if (nodeIdx < 0 || nodeIdx >= doc.root.children.length) return;
      doc.removeBlock(doc.root.children[nodeIdx]);
      ed.room.undoOrder.push(doc);
      ed.room.redoOrder.length = 0;
      ed.selKind = "";
      ed.selIndex = -1;
      ed.selCluster = -1;
      reparseRoomDocs();
      markDirty();
      renderPanels();
      scheduleRender();
    }

    function removeDecor() {
      if (!ed.room || ed.decorSel < 0 || ed.decorSel >= ed.room.source.items.length) return;
      ed.room.source.items.splice(ed.decorSel, 1);
      ed.decorSel = -1;
      commitSource();
    }

    function cancelPalettePick() {
      ed.placeKind = "";
      ed.decorPlace = 0;
      if (ed.tool === "cells") {
        ed.tool = "objects";
        ed.painting = false;
      }
      renderPalette();
      renderPanels();
      syncToolbarState();
      scheduleRender();
    }

    function syncAtlasAfterUndoRedo() {
      ed.levelHash = "";
      ed.atlas.builtHash = "";
      ed.atlas.cellsCache = Object.create(null);
      reparseLevel();
      if (ed.level) {
        var ids = Object.keys(ed.rooms);
        for (var i = 0; i < ids.length; i++) {
          var rid = parseInt(ids[i], 10);
          if (!ed.level.roomById(rid)) delete ed.rooms[rid];
        }
        if (ed.atlas.selId >= 0 && !ed.level.roomById(ed.atlas.selId)) {
          ed.atlas.selId = -1;
        }
        if (ed.room && !ed.level.roomById(ed.room.id)) {
          ed.room = null;
          var nextId = ed.level.maze.at(ed.level.startRoomX, ed.level.startRoomY);
          if (nextId < 0 && ed.level.rooms.length) nextId = ed.level.rooms[0].id;
          if (nextId >= 0) openRoom(nextId);
        }
      }
      syncLevelDocToHost();
      markDirty();
      renderMazeMini();
      renderPanels();
      scheduleRender();
    }

    function undo() {
      if (ed.mode === "atlas" && isLevelMode) {
        if (ed.levelDoc.undo()) syncAtlasAfterUndoRedo();
        return;
      }
      if (!ed.room || !ed.room.undoOrder.length) return;
      var entry = ed.room.undoOrder.pop();
      var docs = Array.isArray(entry) ? entry : [entry];
      var undone = [];
      for (var i = docs.length - 1; i >= 0; i--) {
        if (docs[i] && docs[i].undo()) undone.unshift(docs[i]);
      }
      if (undone.length) {
        ed.room.redoOrder.push(undone.length === 1 ? undone[0] : undone);
      }
      ed.room.sourceHash = "";
      delete ed.atlas.cellsCache[ed.room.id];
      ed.atlas.builtHash = "";
      reparseRoomDocs();
      markDirty();
      renderPanels();
      scheduleRender();
    }

    function redo() {
      if (ed.mode === "atlas" && isLevelMode) {
        if (ed.levelDoc.redo()) syncAtlasAfterUndoRedo();
        return;
      }
      if (!ed.room || !ed.room.redoOrder.length) return;
      var entry = ed.room.redoOrder.pop();
      var docs = Array.isArray(entry) ? entry : [entry];
      var redone = [];
      for (var i = 0; i < docs.length; i++) {
        if (docs[i] && docs[i].redo()) redone.push(docs[i]);
      }
      if (redone.length) {
        ed.room.undoOrder.push(redone.length === 1 ? redone[0] : redone);
      }
      ed.room.sourceHash = "";
      delete ed.atlas.cellsCache[ed.room.id];
      ed.atlas.builtHash = "";
      reparseRoomDocs();
      markDirty();
      renderPanels();
      scheduleRender();
    }

    function saveAll() {
      var ops = [];
      var savedCount = 0;

      if (isLevelMode && ed.levelDoc.modified) {
        syncLevelDocToHost();
        if (typeof ctx.saveText === "function") {
          ops.push(Promise.resolve(ctx.saveText()).then(function () { ed.levelDoc.markSaved(); savedCount++; }));
        } else {
          ops.push(storage.writeText(ed.levelDoc.path, ed.levelDoc.text).then(function () { ed.levelDoc.markSaved(); savedCount++; }));
        }
      }

      if (isBinaryRoom && ed.binaryDirty && ed.room && ed.room.roomOk) {
        var bin = RC.writeRoomFile(ed.room.room);
        if (typeof ctx.onSaveBytes === "function") {
          ops.push(Promise.resolve(ctx.onSaveBytes(bin)).then(function () { ed.binaryDirty = false; savedCount++; }));
        } else {
          ops.push(storage.writeBytes(hostRel, bin).then(function () { ed.binaryDirty = false; savedCount++; }));
        }
      }

      var ids = Object.keys(ed.rooms);
      for (var i = 0; i < ids.length; i++) {
        var id = parseInt(ids[i], 10);
        if (isLevelMode && ed.level && !ed.level.roomById(id)) continue;
        var r = ed.rooms[id];
        if (!r) continue;
        var docs = [r.ctrlDoc, r.monsterDoc, r.bonusDoc, r.sourceDoc, r.demoDoc];
        for (var j = 0; j < docs.length; j++) {
          (function (d, isSrc) {
            if (!d.modified || !d.path) return;
            if (isSourceRoom && isSrc && typeof ctx.saveText === "function") {
              syncSourceDocToHost();
              ops.push(Promise.resolve(ctx.saveText()).then(function () { d.markSaved(); savedCount++; }));
            } else {
              ops.push(storage.writeText(d.path, d.text).then(function () { d.markSaved(); savedCount++; }));
            }
          })(docs[j], j === 3);
        }
      }

      return Promise.all(ops).then(function () {
        storage.syncResmod();
        markDirty();
        if (savedCount > 0) {
          notify(T("Сохранено", "Saved"), savedCount + " " + T("файл(ов)", "file(s)"), "ok");
          setStatus(T("Сохранено файлов: ", "Saved files: ") + savedCount, false);
        }
      });
    }

    /* ---------- Build .room, Bake Lightmap, Run in Game ---------- */
    function cancelBake() {
      if (ed.bakeJob) {
        ed.bakeJob.cancelled = true;
        ed.bakeJob = null;
        syncToolbarState();
      }
    }
    ed.cancelBake = cancelBake;

    function startBake() {
      var r = ed.room;
      if (!r || !r.sourceDoc.loaded || ed.bakeJob) return;
      syncSource();
      var job = {
        roomId: r.id,
        sourceHash: strHash(r.sourceDoc.text),
        progress: 0,
        cancelled: false
      };
      ed.bakeJob = job;
      syncToolbarState();

      var shell = RC.buildRoomShell(r.source, true);
      var cellsCopy = RC.sourceCells(r.source);
      var lightsCopy = r.lights.slice();
      var ambientCopy = r.source.ambient.slice();

      RC.bakeLightmapAsync(
        shell.quads,
        lightsCopy,
        ambientCopy,
        function (p) {
          if (job.cancelled || disposed) return;
          job.progress = p;
          updateBakeBar(p);
        },
        function () { return job.cancelled || disposed; }
      ).then(function (rgba) {
        if (ed.bakeJob === job) ed.bakeJob = null;
        if (!rgba || job.cancelled || disposed) {
          syncToolbarState();
          return;
        }
        var target = ed.rooms[job.roomId];
        if (!target) { syncToolbarState(); return; }
        RC.shellToRoom(shell, cellsCopy, target.room);
        target.room.lightmap = rgba;
        target.room.ambient = ambientCopy.slice();
        target.room.statics = target.statics.slice();
        target.room.lights = target.lights.slice();
        target.roomOk = true;
        target.baked = true;
        target.bakedSourceHash = job.sourceHash;
        resetLiveBaseline(target);
        if (isBinaryRoom) ed.binaryDirty = true;

        if (ed.room === target) {
          ed.renderer.setLiveShell(null);
          ed.renderer.setLiveLightmap(null);
          refreshRendererRoom();
          ed.renderer.invalidateRoom();
          reparseRoomDocs();
        }
        markDirty();
        syncToolbarState();
        scheduleRender();
        setStatus(T("Lightmap запечён (256×256)", "Lightmap baked (256×256)"), false);
      });
    }

    function buildRoomBinary(useWasmEngine) {
      var r = ed.room;
      if (!r || !r.sourceDoc.loaded) {
        setStatus(T("Нет исходника комнаты (.txt)", "Room source (.txt) not loaded"), true);
        return;
      }
      syncSource();
      var e = ed.level ? ed.level.roomById(r.id) : null;
      var roomRel = (e && e.roomFile) ? e.roomFile : (r.room.path || replaceExt(r.sourceDoc.path, ".room"));

      saveAll().then(function () {
        if (useWasmEngine && typeof win.AzExecConsole === "function") {
          var cmd = "room_build " + storage.toGameRel(r.sourceDoc.path);
          win.AzExecConsole(cmd);
          setStatus(T("Выполнено в движке: ", "Engine command sent: ") + cmd, false);
          notify("room_build", cmd, "info");
          setTimeout(function () {
            var built = storage.readBytes(roomRel);
            if (built) {
              var parsed = tryParseRoom(built, roomRel);
              if (parsed.ok) {
                r.room = parsed.room;
                r.roomOk = true;
                r.synthetic = false;
                r.baked = false;
                r.geometryChanged = false;
                refreshRendererRoom();
                ed.renderer.invalidateRoom();
                scheduleRender();
                renderStatusBar();
              }
            }
          }, 500);
          return;
        }

        // Instant JS build -> write complete v5 .room binary (preserving baked lightmap if fresh!)
        var freshBake = r.baked && r.room.lightmap && r.bakedSourceHash === strHash(r.sourceDoc.text);
        if (!freshBake) {
          var shell = RC.buildRoomShell(r.source, true);
          var lm = RC.bakeLightmapSync(shell.quads, r.lights, r.source.ambient);
          RC.shellToRoom(shell, r.cells, r.room);
          r.room.lightmap = lm;
          r.baked = true;
          r.bakedSourceHash = strHash(r.sourceDoc.text);
        }
        r.room.ambient = r.source.ambient.slice();
        r.room.statics = r.statics.slice();
        r.room.lights = r.lights.slice();
        r.room.path = roomRel;
        var outBytes = RC.writeRoomFile(r.room);

        var writePromise = (isBinaryRoom && typeof ctx.onSaveBytes === "function")
          ? Promise.resolve(ctx.onSaveBytes(outBytes))
          : storage.writeBytes(roomRel, outBytes);

        writePromise.then(function () {
          r.roomOk = true;
          r.synthetic = false;
          r.geometryChanged = false;
          resetLiveBaseline(r);
          ed.binaryDirty = false;
          ed.renderer.setLiveShell(null);
          ed.renderer.setLiveLightmap(null);
          refreshRendererRoom();
          ed.renderer.invalidateRoom();
          markDirty();
          renderPanels();
          scheduleRender();
          notify(T(".room собран", ".room built"), roomRel + " (" + outBytes.byteLength + " B)", "ok");
          setStatus(T("Собрано: ", "Built: ") + roomRel + " (" + outBytes.byteLength + " B)", false);
        });
      });
    }

    function runLevelInGame() {
      var targetLevel = isLevelMode ? hostRel : ed.parentLevelRel;
      if (!targetLevel) {
        setStatus(T("Для запуска нужен файл уровня (level_*.txt)", "A level_*.txt file is required to run in game"), true);
        return;
      }
      saveAll().then(function () {
        if (typeof win.AzExecConsole !== "function") {
          setStatus(T("Консоль WASM-движка недоступна", "WASM engine console is not available"), true);
          return;
        }
        var ok = win.AzExecConsole("level " + targetLevel);
        if (ok) {
          notify(T("Запуск уровня", "Running level"), "level " + targetLevel, "ok");
          setStatus(T("Отправлено в игру: ", "Sent to game: ") + "level " + targetLevel, false);
        } else {
          setStatus(T("Дождись загрузки WASM-игры", "Wait for the WASM game engine to boot"), true);
        }
      });
    }

    /* ---------- Camera & Coordinate Helpers ---------- */
    function updateCamera(cam, aspect) {
      var RCg = RC.RoomGrid;
      var halfH = Math.max(RCg.kRows * RCg.kCell * 0.5, (RCg.kCols * RCg.kCell * 0.5) / Math.max(0.1, aspect)) * 1.04;
      if (ed.camera.view === "grid" && ed.mode !== "director") {
        cam.ortho = true;
        cam.orthoH = halfH * 2.0 / ed.camera.zoom;
        cam.eye = [ed.camera.panX, ed.camera.panY, 10.0];
        cam.look = [ed.camera.panX, ed.camera.panY, 0.0];
      } else {
        cam.ortho = false;
        cam.fovY = Math.PI / 4;
        var dist = halfH / Math.tan(cam.fovY * 0.5) / ed.camera.zoom;
        var d = RC.FRONT_Z + dist;
        var cy = Math.cos(ed.camera.orbitPitch);
        cam.look = [ed.camera.panX, ed.camera.panY, 0.0];
        cam.eye = [
          ed.camera.panX + d * Math.sin(ed.camera.orbitYaw) * cy,
          ed.camera.panY + d * Math.sin(ed.camera.orbitPitch),
          d * Math.cos(ed.camera.orbitYaw) * cy
        ];
      }
    }
    ed.updateCamera = updateCamera;

    function getFreeCameraEyeLook() {
      var aspect = (vpWrap && vpWrap.clientHeight > 0) ? (vpWrap.clientWidth / vpWrap.clientHeight) : 1.333;
      var cam = { ortho: false, fovY: Math.PI / 4, orthoH: 3.0, eye: [0, 0, 3], look: [0, 0, 0] };
      var saved = ed.camera.view;
      ed.camera.view = "game";
      updateCamera(cam, aspect);
      ed.camera.view = saved;
      return { eye: cam.eye, look: cam.look };
    }
    ed.getFreeCameraEyeLook = getFreeCameraEyeLook;

    var GRID_Z = RC.FRONT_Z * 0.5;
    var GL_QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3]);

    function cellToScreen(col, row) {
      if (!ed.renderer) return null;
      return ed.renderer.project([RC.RoomGrid.colToX(col), RC.RoomGrid.rowToY(row), GRID_Z]);
    }

    function mouseToCell(mx, my) {
      if (!ed.renderer) return null;
      var w = ed.renderer.unprojectToZ(mx, my, GRID_Z);
      if (!w) return null;
      return [RC.RoomGrid.xToCol(w[0]), RC.RoomGrid.yToRow(w[1])];
    }

    function wide2StartCol(colFloat) {
      return Math.max(0, Math.min(RC.RoomGrid.kCols - 2, Math.round(colFloat) - 1));
    }

    function decorScreenPos(it, isLight) {
      if (!ed.renderer) return null;
      var p = [it.pos[0], it.pos[1], it.pos[2]];
      if (isLight) {
        p[0] += it.light.offs[0];
        p[1] += it.light.offs[1];
        p[2] += it.light.offs[2];
      }
      return ed.renderer.project(RC.itemPosToWorld(p));
    }

    function decorScreenRect(idx) {
      var it = ed.room && ed.room.source.items[idx];
      if (!it || !it.model || !ed.renderer) return null;
      var mdl = ed.renderer.getModel(it.model);
      var b = mdl && mdl.ok ? ed.renderer.screenBounds(mdl, RC.itemMatrix(it)) : null;
      if (!b) return null;
      return [b[0] - 2, b[1] - 2, b[2] + 2, b[3] + 2];
    }

    function objectScreenRects(kind, index, clusterFilter) {
      if (!ed.room || !ed.renderer) return [];
      var drag = ed.dragging && kind === ed.selKind && index === ed.selIndex;

      if (kind === "monster" && index >= 0 && index < ed.room.monsters.length) {
        var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        var m = ed.room.monsters[index];
        var mp = RC.SceneWorld.monsterPos(drag ? ed.dragCol : m.col, drag ? ed.dragRow : m.row);
        var mr = ed.monsterRes[m.name];
        if (mr) {
          var mw = RC.RMat4.mul(RC.RMat4.rotationY(RC.SceneWorld.monsterYaw(m.name)), RC.RMat4.translation(mp[0], mp[1], RC.SceneWorld.kMonsterZ));
          var bm = ed.renderer.getModel(mr.modelRel);
          var bb = bm && bm.ok ? ed.renderer.screenBounds(bm, mw) : null;
          if (bb) { x0 = bb[0]; y0 = bb[1]; x1 = bb[2]; y1 = bb[3]; }
        }
        if (x1 < x0) {
          var pm = ed.renderer.project([mp[0], mp[1], RC.FRONT_Z]);
          if (pm) { x0 = pm[0] - 10; y0 = pm[1] - 10; x1 = pm[0] + 10; y1 = pm[1] + 10; }
        }
        return x1 >= x0 ? [{ rect: [x0 - 2, y0 - 2, x1 + 2, y1 + 2], cluster: 0 }] : [];
      }

      if (kind === "bonus" && index >= 0 && index < ed.room.bonuses.length) {
        var bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
        var bo = ed.room.bonuses[index];
        var bp = RC.SceneWorld.bonusPos(drag ? ed.dragCol : bo.col, drag ? ed.dragRow : bo.row);
        var br = ed.bonusRes[bo.name];
        if (br) {
          var bmdl = ed.renderer.getModel(br.modelRel);
          var bbb = bmdl && bmdl.ok ? ed.renderer.screenBounds(bmdl, RC.RMat4.translation(bp[0], bp[1], RC.SceneWorld.kBonusZ)) : null;
          if (bbb) { bx0 = bbb[0]; by0 = bbb[1]; bx1 = bbb[2]; by1 = bbb[3]; }
        }
        if (bx1 < bx0) {
          var pb = ed.renderer.project([bp[0], bp[1], RC.FRONT_Z]);
          if (pb) { bx0 = pb[0] - 7; by0 = pb[1] - 7; bx1 = pb[0] + 7; by1 = pb[1] + 7; }
        }
        return bx1 >= bx0 ? [{ rect: [bx0 - 2, by0 - 2, bx1 + 2, by1 + 2], cluster: 0 }] : [];
      }

      if (kind === "ctrl" && index >= 0 && index < ed.room.ctrls.length) {
        var sc = ed.room.scene;
        var buckets = Object.create(null);
        var bucketOrder = [];
        var ensureBucket = function (cid) {
          if (!buckets[cid]) {
            buckets[cid] = [1e9, 1e9, -1e9, -1e9];
            bucketOrder.push(cid);
          }
          return buckets[cid];
        };
        var addBoxTo = function (cid, b) {
          if (!b) return;
          var r = ensureBucket(cid);
          if (b[0] < r[0]) r[0] = b[0]; if (b[1] < r[1]) r[1] = b[1];
          if (b[2] > r[2]) r[2] = b[2]; if (b[3] > r[3]) r[3] = b[3];
        };
        var addPtTo = function (cid, px, py) {
          var r = ensureBucket(cid);
          if (px < r[0]) r[0] = px; if (py < r[1]) r[1] = py;
          if (px > r[2]) r[2] = px; if (py > r[3]) r[3] = py;
        };
        var filterOn = typeof clusterFilter === "number" && clusterFilter >= 0;

        for (var i = 0; i < sc.meshes.length; i++) {
          var sm = sc.meshes[i];
          if (sm.ctrl !== index) continue;
          var mcid = sm.cluster || 0;
          if (filterOn && mcid !== clusterFilter) continue;
          var mdl = ed.renderer.getModel(sm.model);
          if (mdl && mdl.ok) addBoxTo(mcid, ed.renderer.screenBounds(mdl, sm.world));
        }
        for (var j = 0; j < sc.quads.length; j++) {
          var sq = sc.quads[j];
          if (sq.ctrl !== index) continue;
          var qcid = sq.cluster || 0;
          if (filterOn && qcid !== clusterFilter) continue;
          var qv = sq.vertices;
          for (var vi = 0; vi < 4; vi++) {
            var pq = ed.renderer.project([qv[vi * 8], qv[vi * 8 + 1], qv[vi * 8 + 2]]);
            if (pq) addPtTo(qcid, pq[0], pq[1]);
          }
        }

        var c = ed.room.ctrls[index];
        if (!bucketOrder.length && c.hasOrigin && (!filterOn || clusterFilter === 0)) {
          var len = Math.max(1, c.length);
          var p0 = cellToScreen(c.col, c.row);
          var p1 = cellToScreen(c.horz ? (c.col + len) : (c.col + 1), c.horz ? (c.row + 1) : (c.row + len));
          if (p0 && p1) { addPtTo(0, p0[0], p0[1]); addPtTo(0, p1[0], p1[1]); }
        }

        var dx = 0, dy = 0;
        if (drag && c.hasOrigin && bucketOrder.length) {
          var from = cellToScreen(c.col, c.row);
          var to = cellToScreen(ed.dragCol, ed.dragRow);
          if (from && to) { dx = to[0] - from[0]; dy = to[1] - from[1]; }
        }

        var out = [];
        for (var k = 0; k < bucketOrder.length; k++) {
          var cid = bucketOrder[k];
          var br2 = buckets[cid];
          if (br2[2] < br2[0]) continue;
          out.push({
            cluster: cid,
            rect: [br2[0] + dx - 2, br2[1] + dy - 2, br2[2] + dx + 2, br2[3] + dy + 2]
          });
        }
        return out;
      }
      return [];
    }

    function hitTestObjects(mx, my) {
      if (!ed.room) return null;
      var best = 1e18;
      var hit = null;
      var consider = function (kind, i) {
        var rects = objectScreenRects(kind, i, -1);
        for (var k = 0; k < rects.length; k++) {
          var r = rects[k].rect;
          if (mx < r[0] || mx > r[2] || my < r[1] || my > r[3]) continue;
          var area = (r[2] - r[0]) * (r[3] - r[1]);
          if (area < best) { best = area; hit = { kind: kind, index: i, cluster: rects[k].cluster }; }
        }
      };
      var i;
      if (ed.layers.monsters) for (i = 0; i < ed.room.monsters.length; i++) consider("monster", i);
      if (ed.layers.bonuses) for (i = 0; i < ed.room.bonuses.length; i++) consider("bonus", i);
      if (ed.layers.ctrls) {
        for (i = 0; i < ed.room.ctrls.length; i++) {
          if (ed.room.ctrls[i].kind !== "note") consider("ctrl", i);
        }
      }
      return hit;
    }

    /* ---------- WebGL Frame & 2D Overlay Rendering ---------- */
    function ensureEdgeCubeMeshes(r) {
      if (!r || !r.cells) return;
      var kCols = RC.RoomGrid.kCols, kRows = RC.RoomGrid.kRows;
      var sig = "";
      for (var i = 0; i < r.cells.length; i++) {
        if (r.cells[i] === "1") sig += i + ",";
      }
      if (r.edgeMeshSig === sig) return;
      r.edgeMeshSig = sig;
      if (!sig) {
        r.edgeMeshFront = null;
        r.edgeMeshSide = null;
        return;
      }
      var fV = [], fI = [], sV = [], sI = [];
      var pushFace = function (vArr, iArr, p0, p1, p2, p3, nx, ny, nz) {
        var base = (vArr.length / 8) | 0;
        if (base + 4 > 65535) return;
        vArr.push(
          p0[0], p0[1], p0[2], nx, ny, nz, 0, 0,
          p1[0], p1[1], p1[2], nx, ny, nz, 1, 0,
          p2[0], p2[1], p2[2], nx, ny, nz, 1, 1,
          p3[0], p3[1], p3[2], nx, ny, nz, 0, 1
        );
        iArr.push(base, base + 1, base + 2, base, base + 2, base + 3);
      };
      var isEdge = function (c, row) {
        if (c < 0 || row < 0 || c >= kCols || row >= kRows) return false;
        return r.cells[row * kCols + c] === "1";
      };
      var z0 = 0.0, z1 = RC.FRONT_Z;
      for (var row = 0; row < kRows; row++) {
        for (var c = 0; c < kCols; c++) {
          if (!isEdge(c, row)) continue;
          var x0 = RC.RoomGrid.colToX(c), x1 = RC.RoomGrid.colToX(c + 1);
          var y0 = RC.RoomGrid.rowToY(row), y1 = RC.RoomGrid.rowToY(row + 1);
          // Front face (facing camera +Z)
          pushFace(fV, fI, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1);
          // Exterior sides/top/bottom (skip shared internal faces between adjacent '1' cells)
          if (!isEdge(c - 1, row)) pushFace(sV, sI, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0);
          if (!isEdge(c + 1, row)) pushFace(sV, sI, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0);
          if (!isEdge(c, row - 1)) pushFace(sV, sI, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, 1, 0);
          if (!isEdge(c, row + 1)) pushFace(sV, sI, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], 0, -1, 0);
        }
      }
      r.edgeMeshFront = fI.length ? { vertices: new Float32Array(fV), indices: new Uint16Array(fI) } : null;
      r.edgeMeshSide = sI.length ? { vertices: new Float32Array(sV), indices: new Uint16Array(sI) } : null;
    }

    function queueBonusGlow(pos, half, ang, texRel, col, right, up) {
      if (!texRel || !col) return;
      var ca = Math.cos(ang), sa = Math.sin(ang);
      var rx = (right[0] * ca - up[0] * sa) * half;
      var ry = (right[1] * ca - up[1] * sa) * half;
      var rz = (right[2] * ca - up[2] * sa) * half;
      var ux = (right[0] * sa + up[0] * ca) * half;
      var uy = (right[1] * sa + up[1] * ca) * half;
      var uz = (right[2] * sa + up[2] * ca) * half;
      var x = pos[0], y = pos[1], z = pos[2];
      var verts = new Float32Array([
        x - rx - ux, y - ry - uy, z - rz - uz, 0, 0, 1, 0, 1,
        x + rx - ux, y + ry - uy, z + rz - uz, 0, 0, 1, 1, 1,
        x + rx + ux, y + ry + uy, z + rz + uz, 0, 0, 1, 1, 0,
        x - rx + ux, y - ry + uy, z - rz + uz, 0, 0, 1, 0, 0
      ]);
      var a = col[3] != null ? col[3] : 1;
      ed.renderer.queueRaw(verts, GL_QUAD_INDICES, texRel, null, [col[0], col[1], col[2], a], "add_alpha", "entities");
    }

    function queueEntities(cam) {
      var r = ed.room;
      if (!r || !ed.renderer) return;
      var white = [1, 1, 1, 1];
      if (ed.mode === "room" && ed.layers.edges) {
        ensureEdgeCubeMeshes(r);
        var eDim = (ed.layers.dimInactive && ed.tool !== "cells") ? 0.42 : 1.0;
        if (r.edgeMeshSide) {
          ed.renderer.queueRaw(r.edgeMeshSide.vertices, r.edgeMeshSide.indices, "", null, [0.36 * eDim, 0.42 * eDim, 0.88 * eDim, 0.46], "alpha", "ctrls");
        }
        if (r.edgeMeshFront) {
          ed.renderer.queueRaw(r.edgeMeshFront.vertices, r.edgeMeshFront.indices, "", null, [0.52 * eDim, 0.58 * eDim, 0.98 * eDim, 0.34], "alpha", "ctrls");
        }
      }
      if (ed.layers.monsters) {
        for (var i = 0; i < r.monsters.length; i++) {
          var m = r.monsters[i];
          var mr = ed.monsterRes[m.name];
          if (!mr) continue;
          var drag = ed.dragging && ed.selKind === "monster" && ed.selIndex === i;
          var p = RC.SceneWorld.monsterPos(drag ? ed.dragCol : m.col, drag ? ed.dragRow : m.row);
          var tint = ed.renderer.staticTint(p[0], p[1], RC.SceneWorld.kMonsterZ);
          var world = RC.RMat4.mul(RC.RMat4.rotationY(RC.SceneWorld.monsterYaw(m.name)), RC.RMat4.translation(p[0], p[1], RC.SceneWorld.kMonsterZ));
          var tex = (m.level >= 2 && mr.texHard) ? mr.texHard : mr.texEasy;
          ed.renderer.queue(ed.renderer.getModel(mr.modelRel), tex, world, tint, "solid", "entities");
        }
      }
      if (ed.layers.bonuses) {
        var fx = ed.bonusRes && ed.bonusRes._fx;
        var camRight = [1, 0, 0], camUp = [0, 1, 0];
        if (cam && cam.eye && cam.look) {
          var fwd = [cam.look[0] - cam.eye[0], cam.look[1] - cam.eye[1], cam.look[2] - cam.eye[2]];
          RC.RMat4.normalize(fwd);
          var rt = RC.RMat4.cross(fwd, [0, 1, 0]);
          if (Math.hypot(rt[0], rt[1], rt[2]) > 1e-4) {
            RC.RMat4.normalize(rt);
            camRight = rt;
            camUp = RC.RMat4.cross(rt, fwd);
            RC.RMat4.normalize(camUp);
          }
        }
        var glowHalf = (fx && fx.size ? fx.size : 0.34) * 0.5;
        var glowSpeed = (fx && fx.rotSpeed != null) ? fx.rotSpeed : 1.0;
        for (var j = 0; j < r.bonuses.length; j++) {
          var b = r.bonuses[j];
          var br = ed.bonusRes[b.name];
          if (!br || !br.modelRel) continue;
          var bMdl = ed.renderer.getModel(br.modelRel);
          if (!bMdl || !bMdl.ok) continue;
          var bDrag = ed.dragging && ed.selKind === "bonus" && ed.selIndex === j;
          var bp = RC.SceneWorld.bonusPos(bDrag ? ed.dragCol : b.col, bDrag ? ed.dragRow : b.row);
          if (fx && (br.glowColor || br.glowColor2)) {
            var ang = ed.mode === "director" ? (ed.dir.time * glowSpeed + j * 0.35) : (j * 0.65);
            var gPos = [bp[0], bp[1], RC.SceneWorld.kBonusZ - 0.014];
            if (br.glowColor) queueBonusGlow(gPos, glowHalf, ang, fx.texture, br.glowColor, camRight, camUp);
            if (br.glowColor2) queueBonusGlow(gPos, glowHalf * 0.92, -ang + 0.4, fx.texture2 || fx.texture, br.glowColor2, camRight, camUp);
          }
          ed.renderer.queue(bMdl, br.textureRel, RC.RMat4.translation(bp[0], bp[1], RC.SceneWorld.kBonusZ), white, "solid", "entities");
        }
      }
    }

    function drawRoomOverlay(w, h) {
      var ctx2 = ovCanvas.getContext("2d");
      var dpr = Math.min(win.devicePixelRatio || 1, 2);
      var bw = Math.round(w * dpr), bh = Math.round(h * dpr);
      if (ovCanvas.width !== bw || ovCanvas.height !== bh) {
        ovCanvas.width = bw;
        ovCanvas.height = bh;
      }
      ctx2.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2.clearRect(0, 0, w, h);

      var r = ed.room;
      if (!r || !r.roomOk) return;

      if (ed.mode === "director") {
        if (Dir) Dir.drawDirectorOverlay(ctx2, w, h, ed);
        return;
      }

      var kCols = RC.RoomGrid.kCols, kRows = RC.RoomGrid.kRows;
      var quad = function (c0, r0, c1, r1, fill, stroke, lw) {
        var p0 = cellToScreen(c0, r0), p1 = cellToScreen(c1, r0);
        var p2 = cellToScreen(c1, r1), p3 = cellToScreen(c0, r1);
        if (!p0 || !p1 || !p2 || !p3) return;
        ctx2.beginPath();
        ctx2.moveTo(p0[0], p0[1]);
        ctx2.lineTo(p1[0], p1[1]);
        ctx2.lineTo(p2[0], p2[1]);
        ctx2.lineTo(p3[0], p3[1]);
        ctx2.closePath();
        if (fill) { ctx2.fillStyle = fill; ctx2.fill(); }
        if (stroke) { ctx2.strokeStyle = stroke; ctx2.lineWidth = lw || 1; ctx2.stroke(); }
      };

      if (ed.layers.grid) {
        ctx2.lineWidth = 1;
        for (var c = 0; c <= kCols; c++) {
          var ca = cellToScreen(c, 0), cb = cellToScreen(c, kRows);
          if (!ca || !cb) continue;
          ctx2.strokeStyle = (c % 5 === 0) ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.065)";
          ctx2.beginPath(); ctx2.moveTo(ca[0], ca[1]); ctx2.lineTo(cb[0], cb[1]); ctx2.stroke();
        }
        for (var row = 0; row <= kRows; row++) {
          var ra = cellToScreen(0, row), rb = cellToScreen(kCols, row);
          if (!ra || !rb) continue;
          ctx2.strokeStyle = (row % 5 === 0) ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.065)";
          ctx2.beginPath(); ctx2.moveTo(ra[0], ra[1]); ctx2.lineTo(rb[0], rb[1]); ctx2.stroke();
        }
      }

      var pa = cellToScreen(0, 0), pb = cellToScreen(1, 0);
      var cellPx = (pa && pb) ? Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) : 12;

      // Subtle '1' glyph on front face of 3D Edge cubes
      if (ed.layers.edges && r.cells && cellPx >= 11) {
        var edgeAlpha = (ed.layers.dimInactive && ed.tool !== "cells") ? 0.35 : 0.9;
        ctx2.save();
        ctx2.globalAlpha = edgeAlpha;
        ctx2.font = "600 " + Math.max(9, Math.min(13, Math.round(cellPx * 0.5))) + "px 'JetBrains Mono', monospace";
        ctx2.textAlign = "center";
        ctx2.textBaseline = "middle";
        ctx2.fillStyle = "rgba(224, 231, 255, 0.92)";
        for (var er = 0; er < kRows; er++) {
          for (var ec = 0; ec < kCols; ec++) {
            if (r.cells[er * kCols + ec] !== "1") continue;
            var ep = ed.renderer.project([RC.RoomGrid.colToX(ec + 0.5), RC.RoomGrid.rowToY(er + 0.5), RC.FRONT_Z]);
            if (ep) ctx2.fillText("1", ep[0], ep[1] + 0.5);
          }
        }
        ctx2.restore();
      }

      if (ed.layers.lights) {
        for (var li = 0; li < r.lights.length; li++) {
          var l = r.lights[li];
          var lp = cellToScreen(RC.RoomGrid.xToCol(l.pos[0]), RC.RoomGrid.yToRow(l.pos[1]));
          if (!lp) continue;
          var mx = Math.max(l.color[0], l.color[1], l.color[2], 0.001);
          ctx2.fillStyle = "rgba(" + Math.round(255 * l.color[0] / mx) + "," + Math.round(255 * l.color[1] / mx) + "," + Math.round(255 * l.color[2] / mx) + ",0.92)";
          ctx2.beginPath(); ctx2.arc(lp[0], lp[1], 3.8, 0, Math.PI * 2); ctx2.fill();
        }
      }

      // Fallback entity icons when no model entry exists
      if (ed.layers.bonuses) {
        for (var bi = 0; bi < r.bonuses.length; bi++) {
          var b = r.bonuses[bi];
          if (ed.bonusRes[b.name]) continue;
          var bSel = ed.selKind === "bonus" && ed.selIndex === bi;
          var bp = cellToScreen((bSel && ed.dragging) ? ed.dragCol : b.col, (bSel && ed.dragging) ? ed.dragRow : b.row);
          if (!bp) continue;
          var sz = Math.max(4, cellPx * 0.32);
          ctx2.fillStyle = bonusColorCss(b.name);
          ctx2.beginPath();
          ctx2.moveTo(bp[0], bp[1] - sz); ctx2.lineTo(bp[0] + sz, bp[1]);
          ctx2.lineTo(bp[0], bp[1] + sz); ctx2.lineTo(bp[0] - sz, bp[1]);
          ctx2.closePath(); ctx2.fill();
        }
      }
      if (ed.layers.monsters) {
        for (var mi = 0; mi < r.monsters.length; mi++) {
          var m = r.monsters[mi];
          if (ed.monsterRes[m.name]) continue;
          var mSel = ed.selKind === "monster" && ed.selIndex === mi;
          var mp = cellToScreen(((mSel && ed.dragging) ? ed.dragCol : m.col) + 0.5, ((mSel && ed.dragging) ? ed.dragRow : m.row) + 0.5);
          if (!mp) continue;
          ctx2.fillStyle = "rgba(192, 57, 43, 0.8)";
          ctx2.beginPath(); ctx2.arc(mp[0], mp[1], Math.max(5, cellPx * 0.7), 0, Math.PI * 2); ctx2.fill();
        }
      }

      // Selection & hover AABB in Objects tool
      if (ed.tool === "objects") {
        if (ed.hoverValid && !ed.dragging && !ed.placeKind) {
          var hHit = hitTestObjects(ed.mouseX, ed.mouseY);
          var sameAsSel = hHit && hHit.kind === ed.selKind && hHit.index === ed.selIndex &&
            (hHit.kind !== "ctrl" || ed.selCluster < 0 || hHit.cluster === ed.selCluster);
          if (hHit && !sameAsSel) {
            var hRects = objectScreenRects(hHit.kind, hHit.index, hHit.kind === "ctrl" ? hHit.cluster : -1);
            ctx2.strokeStyle = "rgba(255,255,255,0.4)";
            ctx2.lineWidth = 1.2;
            for (var hi = 0; hi < hRects.length; hi++) {
              var hr = hRects[hi].rect;
              ctx2.strokeRect(hr[0], hr[1], hr[2] - hr[0], hr[3] - hr[1]);
            }
          }
        }
        if (ed.selKind) {
          var sRects = objectScreenRects(ed.selKind, ed.selIndex, ed.selKind === "ctrl" ? ed.selCluster : -1);
          ctx2.strokeStyle = "#4ade80";
          ctx2.lineWidth = 2;
          for (var si = 0; si < sRects.length; si++) {
            var sr = sRects[si].rect;
            ctx2.strokeRect(sr[0], sr[1], sr[2] - sr[0], sr[3] - sr[1]);
          }
        }
      }

      // Player start marker
      if (ed.level) {
        var pos = ed.level.maze.find(r.id);
        if (pos && pos.x === ed.level.startRoomX && pos.y === ed.level.startRoomY) {
          var sp = cellToScreen(ed.level.startCol, ed.level.startRow);
          if (sp) {
            var ph = Math.max(12, cellPx * 2.0);
            var pw = ph * 0.6;
            ctx2.fillStyle = "rgba(74, 222, 128, 0.72)";
            ctx2.beginPath();
            if (ctx2.roundRect) ctx2.roundRect(sp[0] - pw * 0.5, sp[1] - ph, pw, ph, pw * 0.45);
            else ctx2.rect(sp[0] - pw * 0.5, sp[1] - ph, pw, ph);
            ctx2.fill();
          }
        }
      }

      // Decor overlay (models only — lights live in dedicated Lights mode)
      if (ed.tool === "decor") {
        var items = r.source.items;
        for (var di = 0; di < items.length; di++) {
          var it = items[di];
          if (!it.model) continue;
          var dSel = di === ed.decorSel;
          var dr = decorScreenRect(di);
          if (dr) {
            var dHov = ed.hoverValid && ed.mouseX >= dr[0] && ed.mouseX <= dr[2] && ed.mouseY >= dr[1] && ed.mouseY <= dr[3];
            if (dSel || dHov) {
              ctx2.strokeStyle = dSel ? "#4ade80" : "rgba(255,255,255,0.45)";
              ctx2.lineWidth = dSel ? 2 : 1.2;
              ctx2.strokeRect(dr[0], dr[1], dr[2] - dr[0], dr[3] - dr[1]);
            }
          }
        }
      }

      // Dedicated Lights mode overlay (light dots + clear radius ring on selected/hovered light)
      if (ed.tool === "lights") {
        var lItems = r.source.items;
        var hovLightIdx = -1, hovDist = 11;
        if (ed.hoverValid) {
          for (var hli = 0; hli < lItems.length; hli++) {
            if (!lItems[hli].hasLight) continue;
            var hlp = decorScreenPos(lItems[hli], true);
            if (!hlp) continue;
            var hd = Math.hypot(hlp[0] - ed.mouseX, hlp[1] - ed.mouseY);
            if (hd < hovDist) { hovDist = hd; hovLightIdx = hli; }
          }
        }
        for (var li2 = 0; li2 < lItems.length; li2++) {
          var lit = lItems[li2];
          if (!lit.hasLight) continue;
          var dp = decorScreenPos(lit, true);
          if (!dp) continue;
          var lSel = li2 === ed.decorSel;
          var lHov = li2 === hovLightIdx;
          var lmx = Math.max(lit.light.color[0], lit.light.color[1], lit.light.color[2], 0.001);
          var cr = Math.round(255 * lit.light.color[0] / lmx);
          var cg = Math.round(255 * lit.light.color[1] / lmx);
          var cb = Math.round(255 * lit.light.color[2] / lmx);
          var rad = Math.max(4, (lit.light.range / RC.RoomGrid.kCell) * cellPx);
          if (lSel || lHov) {
            ctx2.strokeStyle = lSel ? "#4ade80" : ("rgba(" + cr + "," + cg + "," + cb + ",0.65)");
            ctx2.lineWidth = lSel ? 1.8 : 1.2;
            ctx2.beginPath(); ctx2.arc(dp[0], dp[1], rad, 0, Math.PI * 2); ctx2.stroke();
          } else {
            ctx2.strokeStyle = "rgba(" + cr + "," + cg + "," + cb + ",0.10)";
            ctx2.lineWidth = 1;
            ctx2.beginPath(); ctx2.arc(dp[0], dp[1], rad, 0, Math.PI * 2); ctx2.stroke();
          }
          ctx2.fillStyle = "rgb(" + cr + "," + cg + "," + cb + ")";
          ctx2.strokeStyle = lSel ? "#4ade80" : "rgba(10,12,18,0.85)";
          ctx2.lineWidth = lSel ? 2 : 1.2;
          ctx2.beginPath(); ctx2.arc(dp[0], dp[1], lSel ? 5.6 : (lHov ? 4.8 : 3.8), 0, Math.PI * 2); ctx2.fill(); ctx2.stroke();
        }
      }

      // Cell Rect brush preview
      if (ed.tool === "cells" && ed.painting && ed.cellTool === "rect" && ed.hoverValid) {
        var rc0 = Math.floor(Math.min(ed.rectCol, ed.hoverCol));
        var rr0 = Math.floor(Math.min(ed.rectRow, ed.hoverRow));
        var rc1 = Math.floor(Math.max(ed.rectCol, ed.hoverCol)) + 1;
        var rr1 = Math.floor(Math.max(ed.rectRow, ed.hoverRow)) + 1;
        quad(rc0, rr0, rc1, rr1, "rgba(179,148,255,0.14)", "rgba(179,148,255,0.88)", 1.5);
      }

      // Hovered cell cursor (matches exact multi-cell brush footprint when painting ladders/doors/exits)
      if (ed.hoverValid) {
        var hc = Math.floor(ed.hoverCol), hr2 = Math.floor(ed.hoverRow);
        if (hc >= 0 && hr2 >= 0 && hc < kCols && hr2 < kRows) {
          if (ed.tool === "cells" && ed.cellTool === "brush") {
            var hovWide2 = ed.brushCtrl === "ladder" && (ed.brush === "-" || ed.brush === "=" || ed.brush === "C");
            var hovDoor = ed.brush !== " " && ed.brushCtrl.indexOf("door_") === 0;
            var hovExit = ed.brush !== " " && ed.brushCtrl === "level_exit";
            if (hovWide2) {
              var wc0 = wide2StartCol(ed.hoverCol);
              quad(wc0, hr2, wc0 + 2, hr2 + 1, "rgba(179,148,255,0.12)", "rgba(255,255,255,0.65)", 1.3);
            } else if (hovDoor) {
              quad(hc, Math.max(0, hr2 - 4), hc + 1, hr2 + 1, "rgba(179,148,255,0.12)", "rgba(255,255,255,0.65)", 1.3);
            } else if (hovExit) {
              var ec0 = wide2StartCol(ed.hoverCol);
              quad(ec0, Math.max(0, hr2 - 2), ec0 + 2, hr2 + 1, "rgba(179,148,255,0.12)", "rgba(255,255,255,0.65)", 1.3);
            } else {
              quad(hc, hr2, hc + 1, hr2 + 1, null, "rgba(255,255,255,0.48)", 1.2);
            }
          } else {
            quad(hc, hr2, hc + 1, hr2 + 1, null, "rgba(255,255,255,0.48)", 1.2);
          }
        }
      }
    }

    function renderFrame(ts) {
      rafId = 0;
      if (disposed) return;

      var dt = lastFrameTs ? Math.min(0.1, (ts - lastFrameTs) / 1000) : 0;
      lastFrameTs = ts;

      if (ed.mode === "atlas") {
        if (Atlas && atlasCanvas) Atlas.drawAtlasCanvas(atlasCanvas, ed);
        return;
      }

      if (ed.mode === "director" && ed.dir.playing) {
        ed.dir.time += dt * ed.dir.speed;
        if (ed.dir.time > ed.dir.duration) ed.dir.time = 0;
        syncDirectorBar();
      }

      if (!vpWrap || !ed.room) return;
      var w = Math.max(32, vpWrap.clientWidth);
      var h = Math.max(32, vpWrap.clientHeight);

      if (!ed.room.roomOk) {
        if (vpErrorEl) {
          vpErrorEl.textContent = ed.room.roomError || T("Комната не загружена", "Room failed to load");
          vpErrorEl.classList.remove("hidden");
        }
        return;
      }
      if (vpErrorEl) vpErrorEl.classList.add("hidden");

      if (ed.mode === "director") {
        var grid = ed.room.sourceDoc.loaded ? ed.room.cells : ed.room.room.cells;
        ed.room.scene = RC.buildRoomScene(grid, ed.room.ctrlDoc.root, ed.room.ctrls, ed.dir.time);
      }

      var cam = { ortho: true, fovY: Math.PI / 4, orthoH: 3.0, eye: [0, 0, 10], look: [0, 0, 0] };
      if (ed.mode === "director" && ed.dir.demoCam && ed.room.demo && ed.room.demo.loaded) {
        cam.ortho = false;
        cam.eye = LS.evalDemoChannel(ed.room.demo, false, ed.dir.time);
        cam.look = LS.evalDemoChannel(ed.room.demo, true, ed.dir.time);
      } else {
        updateCamera(cam, w / h);
      }
      if (ed.mode === "director") {
        ed.dir.camEye = cam.eye.slice();
        ed.dir.camForward = [cam.look[0] - cam.eye[0], cam.look[1] - cam.eye[1], cam.look[2] - cam.eye[2]];
        RC.RMat4.normalize(ed.dir.camForward);
      }

      ed.renderer.layers.shell = ed.layers.shell;
      ed.renderer.layers.lightmap = ed.layers.lightmap;
      ed.renderer.layers.statics = ed.layers.statics;
      if (ed.mode === "room" && ed.layers.dimInactive) {
        if (ed.tool === "objects") ed.renderer.setLayerDim({ shell: 0.40, statics: 0.36, ctrls: 1.0, entities: 1.0 });
        else if (ed.tool === "cells") ed.renderer.setLayerDim({ shell: 1.0, statics: 0.36, ctrls: 0.72, entities: 0.36 });
        else if (ed.tool === "decor") ed.renderer.setLayerDim({ shell: 0.40, statics: 1.0, ctrls: 0.36, entities: 0.36 });
        else if (ed.tool === "lights") ed.renderer.setLayerDim({ shell: 0.90, statics: 0.42, ctrls: 0.40, entities: 0.40 });
      } else {
        ed.renderer.setLayerDim({ shell: 1.0, statics: 1.0, ctrls: 1.0, entities: 1.0 });
      }
      if (ed.layers.ctrls || ed.mode === "director") ed.renderer.queueScene(ed.room.scene);
      queueEntities(cam);
      ed.renderer.render(w, h, cam);
      drawRoomOverlay(w, h);

      if (ed.mode === "director" && Dir && dirTlCanvas) {
        Dir.drawTimelineCanvas(dirTlCanvas, ed);
      }

      if (ed.mode === "director" && ed.dir.playing) {
        scheduleRender();
      }
    }

    function scheduleRender() {
      if (disposed || rafId) return;
      rafId = requestAnimationFrame(renderFrame);
    }
    ed.scheduleRender = scheduleRender;

    /* ---------- DOM Shell Construction ---------- */
    box.innerHTML = "";
    var root = document.createElement("div");
    root.className = "azce-root azle-root";

    root.innerHTML =
      '<div class="azce-head azle-head">' +
        '<div class="azle-head-left">' +
          '<div class="azle-seg azle-mode-seg" id="azleModeSeg">' +
            '<button type="button" class="azle-seg-btn is-active" data-mode="room">' + esc(T("Комната", "Room")) + "</button>" +
            (isLevelMode ? '<button type="button" class="azle-seg-btn" data-mode="atlas">' + esc(T("Атлас", "Atlas")) + "</button>" : "") +
            '<button type="button" class="azle-seg-btn" data-mode="director">' + esc(T("Режиссёр", "Director")) + "</button>" +
          "</div>" +
          '<span class="azle-title-badge" id="azleTitleBadge"></span>' +
          '<div class="azle-seg azle-room-only" id="azleViewSeg">' +
            '<button type="button" class="azle-seg-btn is-active" data-view="grid">' + esc(T("Сетка", "Grid")) + "</button>" +
            '<button type="button" class="azle-seg-btn" data-view="game">3D</button>' +
          "</div>" +
          '<button type="button" class="azce-btn is-icon azle-room-only" id="azleBtnResetCam" title="' + esc(T("Сбросить камеру во фронтальный 2D-вид", "Reset camera to frontal 2D view")) + '">' + svgIc("cam2d") + "</button>" +
          '<div class="azle-seg azle-room-only" id="azleToolSeg">' +
            '<button type="button" class="azle-seg-btn is-active" data-tool="objects">' + esc(T("Объекты", "Objects")) + "</button>" +
            '<button type="button" class="azle-seg-btn" data-tool="cells">' + esc(T("Клетки", "Cells")) + "</button>" +
            '<button type="button" class="azle-seg-btn" data-tool="decor">' + esc(T("Декор", "Decor")) + "</button>" +
            '<button type="button" class="azle-seg-btn" data-tool="lights">' + esc(T("Свет", "Lights")) + "</button>" +
          "</div>" +
        "</div>" +
        '<div class="azce-head-actions azle-head-actions">' +
          '<button type="button" class="azce-btn is-icon" id="azleBtnUndo" title="Undo (Ctrl+Z)">' + svgIc("undo") + "</button>" +
          '<button type="button" class="azce-btn is-icon" id="azleBtnRedo" title="Redo (Ctrl+Y)">' + svgIc("redo") + "</button>" +
          '<button type="button" class="azce-btn is-primary" id="azleBtnSave" title="Save (Ctrl+S)">' + svgIc("save") + "<span>" + esc(T("Сохранить", "Save")) + "</span></button>" +
          '<button type="button" class="azce-btn azle-room-only" id="azleBtnBake" title="' + esc(T("Запечь lightmap 256×256", "Bake 256×256 lightmap")) + '">' + svgIc("sun") + "<span>" + esc(T("Запечь", "Bake")) + "</span></button>" +
          '<div class="azle-bake-box hidden" id="azleBakeBox"><div class="azle-bake-track"><div class="azle-bake-fill" id="azleBakeFill"></div></div><span id="azleBakePct">0%</span><button type="button" class="azce-btn is-icon" id="azleBakeCancel">×</button></div>' +
          '<button type="button" class="azce-btn azle-room-only" id="azleBtnBuild" title="' + esc(T("Собрать .room (Shift — через WASM room_build)", "Build .room (Shift = WASM room_build)")) + '">' + svgIc("cube") + "<span>" + esc(T("Собрать .room", "Build .room")) + "</span></button>" +
          '<button type="button" class="azce-btn azle-run-btn" id="azleBtnRun" title="' + esc(T("Запустить уровень в WASM-игре", "Run level live in WASM game")) + '">' + svgIc("play") + "<span>" + esc(T("В игру", "Run")) + "</span></button>" +
          '<button type="button" class="azce-btn hidden" id="azleBtnOpenParent">' + esc(T("Открыть уровень", "Open Level")) + "</button>" +
          '<span class="azle-zoom-lbl" id="azleZoomLbl">100%</span>' +
          '<button type="button" class="azce-btn is-icon" id="azleBtnFit" title="' + esc(T("Вписать", "Fit view")) + '">' + svgIc("fit") + "</button>" +
          '<button type="button" class="azce-btn is-icon" id="azleTogLeft" title="' + esc(T("Левая панель", "Toggle left rail")) + '">' + svgIc("railL") + "</button>" +
          '<button type="button" class="azce-btn is-icon" id="azleTogRight" title="' + esc(T("Инспектор", "Toggle inspector")) + '">' + svgIc("railR") + "</button>" +
          (typeof ctx.onSwitchToCode === "function" ? ('<button type="button" class="azce-btn" id="azleBtnCode">' + svgIc("code") + "<span>" + esc(T("Код", "Code")) + "</span></button>") : "") +
        "</div>" +
      "</div>" +

      '<div class="azle-main">' +
        '<aside class="azle-rail azle-left" id="azleLeftRail"></aside>' +
        '<div class="azle-center">' +
          '<div class="azle-vp-wrap" id="azleVpWrap">' +
            '<canvas class="azle-gl-canvas" id="azleGlCanvas"></canvas>' +
            '<canvas class="azle-ov-canvas" id="azleOvCanvas"></canvas>' +
            '<div class="azle-vp-err hidden" id="azleVpErr"></div>' +
          "</div>" +
          '<div class="azle-atlas-wrap hidden" id="azleAtlasWrap">' +
            '<canvas class="azle-atlas-canvas" id="azleAtlasCanvas"></canvas>' +
            '<div class="azle-ctx-menu hidden" id="azleAtlasMenu"></div>' +
          "</div>" +
        "</div>" +
        '<aside class="azle-rail azle-right" id="azleRightRail"></aside>' +
      "</div>" +

      '<div class="azle-bottom" id="azleBottomRoom">' +
        (isLevelMode ? '<div class="azle-maze-pane" id="azleMazePane"></div>' : "") +
        '<div class="azle-palette-pane" id="azlePalettePane"></div>' +
      "</div>" +

      '<div class="azle-timeline hidden" id="azleBottomDir">' +
        '<div class="azle-dir-bar" id="azleDirBar">' +
          '<button type="button" class="azce-btn is-icon" id="azleDirPlay">' + svgIc("play") + "</button>" +
          '<button type="button" class="azce-btn is-icon" id="azleDirReset">' + svgIc("reset") + "</button>" +
          '<label class="azle-dir-num"><span>t</span><input type="number" id="azleDirTime" step="0.05" min="0" value="0"><span>s</span></label>' +
          '<label class="azle-dir-num"><span>×</span><input type="number" id="azleDirSpeed" step="0.1" min="0.1" max="4" value="1"></label>' +
          '<label class="azle-dir-num"><span>' + esc(T("до", "dur")) + '</span><input type="number" id="azleDirDur" step="1" min="2" max="300" value="15"><span>s</span></label>' +
          '<label class="azle-dir-chk"><input type="checkbox" id="azleDirDemoCam"><span>' + esc(T("Демо-камера", "Demo Camera")) + "</span></label>" +
          '<span class="azle-muted azle-dir-tip">' + esc(T("Пробел — пауза · ПКМ по таймлайну — добавить ключ · Ctrl+ЛКМ — двигать/тянуть блок", "Space = play/pause · Right-click timeline = add key · Ctrl+drag = move/resize bar")) + "</span>" +
        "</div>" +
        '<div class="azle-tl-wrap"><canvas class="azle-tl-canvas" id="azleDirTlCanvas"></canvas></div>' +
        '<div class="azle-ctx-menu hidden" id="azleDirTlMenu"></div>' +
      "</div>" +

      '<div class="azle-status" id="azleStatusBar"></div>' +
      '<div class="azle-modal-host hidden" id="azleModalHost"></div>' +
      '<datalist id="azleTexList"></datalist>' +
      '<datalist id="azleModelList"></datalist>' +
      '<datalist id="azleBonusList"></datalist>';

    box.appendChild(root);

    var leftRail = root.querySelector("#azleLeftRail");
    var rightRail = root.querySelector("#azleRightRail");
    var vpWrap = root.querySelector("#azleVpWrap");
    var glCanvas = root.querySelector("#azleGlCanvas");
    var ovCanvas = root.querySelector("#azleOvCanvas");
    var vpErrorEl = root.querySelector("#azleVpErr");
    var atlasWrap = root.querySelector("#azleAtlasWrap");
    var atlasCanvas = root.querySelector("#azleAtlasCanvas");
    var atlasMenu = root.querySelector("#azleAtlasMenu");
    var bottomRoom = root.querySelector("#azleBottomRoom");
    var mazePane = root.querySelector("#azleMazePane");
    var palettePane = root.querySelector("#azlePalettePane");
    var bottomDir = root.querySelector("#azleBottomDir");
    var dirTlCanvas = root.querySelector("#azleDirTlCanvas");
    var dirTlMenu = root.querySelector("#azleDirTlMenu");
    var statusBar = root.querySelector("#azleStatusBar");
    ed.modalHost = root.querySelector("#azleModalHost");

    // Initialize WebGL renderer
    var paletteRefreshPending = false;
    ed.renderer = GL.create(glCanvas, {
      resolveBytes: storage.readBytes,
      onAssetReady: function () {
        scheduleRender();
        if (!paletteRefreshPending && ed.mode === "room") {
          paletteRefreshPending = true;
          setTimeout(function () {
            paletteRefreshPending = false;
            if (!disposed) refreshPaletteIcons();
          }, 120);
        }
      }
    });

    function populateDatalists() {
      var fill = function (id, items) {
        var dl = root.querySelector(id);
        if (!dl) return;
        dl.innerHTML = items.map(function (v) { return '<option value="' + esc(v) + '"></option>'; }).join("");
      };
      fill("#azleTexList", ed.allTextures);
      fill("#azleModelList", ed.allModels);
      fill("#azleBonusList", Object.keys(ed.bonusRes).sort());
    }

    function updateBakeBar(p) {
      var fill = root.querySelector("#azleBakeFill");
      var pct = root.querySelector("#azleBakePct");
      var n = Math.max(0, Math.min(100, Math.round(p * 100)));
      if (fill) fill.style.width = n + "%";
      if (pct) pct.textContent = n + "%";
    }

    function syncDirectorBar() {
      var btnP = root.querySelector("#azleDirPlay");
      if (btnP) {
        var wantIcon = ed.dir.playing ? "pause" : "play";
        if (btnP.getAttribute("data-icon") !== wantIcon) {
          btnP.setAttribute("data-icon", wantIcon);
          btnP.innerHTML = svgIc(wantIcon);
        }
      }
      var tIn = root.querySelector("#azleDirTime");
      if (tIn && document.activeElement !== tIn) {
        var tStr = ed.dir.time.toFixed(2);
        if (tIn.value !== tStr) tIn.value = tStr;
      }
      var sIn = root.querySelector("#azleDirSpeed");
      if (sIn && document.activeElement !== sIn) {
        var sStr = ed.dir.speed.toFixed(2);
        if (sIn.value !== sStr) sIn.value = sStr;
      }
      var dIn = root.querySelector("#azleDirDur");
      if (dIn && document.activeElement !== dIn) {
        var dStr = String(Math.round(ed.dir.duration));
        if (dIn.value !== dStr) dIn.value = dStr;
      }
      var dc = root.querySelector("#azleDirDemoCam");
      if (dc) {
        var dis = !(ed.room && ed.room.demo && ed.room.demo.loaded);
        var chk = !!ed.dir.demoCam && !dis;
        if (dc.disabled !== dis) dc.disabled = dis;
        if (dc.checked !== chk) dc.checked = chk;
      }
    }
    ed.syncDirectorBar = syncDirectorBar;

    function syncToolbarState() {
      // Mode buttons
      root.querySelectorAll("[data-mode]").forEach(function (b) {
        b.classList.toggle("is-active", b.getAttribute("data-mode") === ed.mode);
      });
      root.querySelectorAll("[data-view]").forEach(function (b) {
        b.classList.toggle("is-active", b.getAttribute("data-view") === ed.camera.view);
      });
      root.querySelectorAll("[data-tool]").forEach(function (b) {
        b.classList.toggle("is-active", b.getAttribute("data-tool") === ed.tool);
      });

      root.querySelectorAll(".azle-room-only").forEach(function (el) {
        el.classList.toggle("hidden", ed.mode !== "room");
      });

      var isAtlas = ed.mode === "atlas";
      var isDir = ed.mode === "director";
      if (vpWrap) vpWrap.classList.toggle("hidden", isAtlas);
      if (atlasWrap) atlasWrap.classList.toggle("hidden", !isAtlas);
      if (leftRail) leftRail.classList.toggle("hidden", isAtlas || !ed.leftOpen);
      if (rightRail) rightRail.classList.toggle("hidden", !ed.rightOpen);
      if (bottomRoom) bottomRoom.classList.toggle("hidden", ed.mode !== "room");
      if (bottomDir) bottomDir.classList.toggle("hidden", !isDir);

      var bL = root.querySelector("#azleTogLeft");
      var bR = root.querySelector("#azleTogRight");
      if (bL) { bL.classList.toggle("is-primary", ed.leftOpen && !isAtlas); bL.disabled = isAtlas; }
      if (bR) bR.classList.toggle("is-primary", ed.rightOpen);

      // Title badge
      var tb = root.querySelector("#azleTitleBadge");
      if (tb) {
        if (isLevelMode) {
          var re = (ed.level && ed.room) ? ed.level.roomById(ed.room.id) : null;
          tb.textContent = ed.title + " / " + (re ? ("#" + re.id + " " + re.type) : "—");
        } else {
          tb.textContent = baseName(hostRel) + (ed.parentLevelRel ? (" · " + stemOf(ed.parentLevelRel)) : "");
        }
      }

      // Undo/Redo/Save/Bake/Build/Run/Parent buttons
      var canUndo = isAtlas ? ed.levelDoc.canUndo() : !!(ed.room && ed.room.undoOrder.length);
      var canRedo = isAtlas ? ed.levelDoc.canRedo() : !!(ed.room && ed.room.redoOrder.length);
      var bU = root.querySelector("#azleBtnUndo"), bRd = root.querySelector("#azleBtnRedo");
      if (bU) bU.disabled = !canUndo;
      if (bRd) bRd.disabled = !canRedo;

      var bSave = root.querySelector("#azleBtnSave");
      var dirty = hasUnsaved();
      if (bSave) {
        bSave.disabled = !dirty;
        bSave.querySelector("span").textContent = dirty ? T("Сохранить *", "Save *") : T("Сохранить", "Save");
      }

      var bBake = root.querySelector("#azleBtnBake");
      var bakeBox = root.querySelector("#azleBakeBox");
      var hasSrc = !!(ed.room && ed.room.sourceDoc.loaded);
      if (bBake) {
        bBake.classList.toggle("hidden", ed.mode !== "room" || !!ed.bakeJob);
        bBake.disabled = !hasSrc;
      }
      if (bakeBox) bakeBox.classList.toggle("hidden", ed.mode !== "room" || !ed.bakeJob);

      var bBuild = root.querySelector("#azleBtnBuild");
      if (bBuild) bBuild.disabled = !hasSrc;

      var bRun = root.querySelector("#azleBtnRun");
      if (bRun) bRun.classList.toggle("hidden", !(isLevelMode || ed.parentLevelRel));

      var bParent = root.querySelector("#azleBtnOpenParent");
      if (bParent) bParent.classList.toggle("hidden", isLevelMode || !ed.parentLevelRel);

      var zl = root.querySelector("#azleZoomLbl");
      if (zl) {
        var z = isAtlas ? ed.atlas.zoom : ed.camera.zoom;
        zl.textContent = Math.round(z * 100) + "%";
      }

      if (isDir) syncDirectorBar();
    }

    function setMode(nextMode) {
      if (nextMode === "atlas" && !isLevelMode) return;
      if (ed.mode === nextMode) return;
      if (ed.mode === "director") {
        ed.dir.playing = false;
        reparseRoomDocs();
      }
      ed.mode = nextMode;
      if (nextMode === "atlas") {
        ed.atlas.selId = ed.room ? ed.room.id : -1;
        ed.atlas.cellsCache = Object.create(null);
        ed.atlas.builtHash = "";
      } else if (nextMode === "director" && ed.room) {
        ed.dir.duration = Math.max(15.0, (ed.room.demo.camEnd || 0) + 2.0, (ed.room.demo.viewEnd || 0) + 2.0);
        ed.dir.playing = false;
      }
      syncToolbarState();
      renderPanels();
      if (nextMode === "room") renderMazeMini();
      renderStatusBar();
      scheduleRender();
    }
    ed.setMode = setMode;

    /* ---------- Left & Right Rails Rendering ---------- */
    function renderLeftRoom() {
      var r = ed.room;
      var html = [];
      html.push('<div class="azle-sec-title">' + esc(T("Слои", "Layers")) + "</div>");
      var defs = [
        ["shell", T("Стены", "Walls"), null],
        ["lightmap", "Lightmap", null],
        ["statics", T("Декор", "Decor"), r ? r.statics.length : 0],
        ["grid", T("Сетка", "Grid"), null],
        ["edges", T("Края ('1')", "Edges ('1')"), null],
        ["ctrls", T("Объекты", "Objects"), r ? r.ctrls.length : 0],
        ["monsters", T("Монстры", "Monsters"), r ? r.monsters.length : 0],
        ["bonuses", T("Бонусы", "Bonuses"), r ? r.bonuses.length : 0],
        ["lights", T("Свет", "Lights"), r ? r.lights.length : 0]
      ];
      html.push('<div class="azle-layers">');
      for (var i = 0; i < defs.length; i++) {
        var k = defs[i][0], lbl = defs[i][1], cnt = defs[i][2];
        html.push(
          '<label class="azle-layer-row">' +
            '<input type="checkbox" data-layer="' + k + '"' + (ed.layers[k] ? " checked" : "") + ">" +
            "<span>" + esc(lbl) + "</span>" +
            (cnt !== null ? ('<span class="azle-count">' + cnt + "</span>") : "") +
          "</label>"
        );
      }
      html.push(
        '<label class="azle-layer-row azle-layer-dim">' +
          '<input type="checkbox" data-layer="dimInactive"' + (ed.layers.dimInactive ? " checked" : "") + ">" +
          "<span>" + esc(T("Приглушать неактивные", "Dim inactive")) + "</span>" +
        "</label>"
      );
      html.push("</div>");

      if (ed.tool === "cells") {
        html.push('<div class="azle-divider"></div>');
        html.push('<div class="azle-sec-title">' + esc(T("Кисть клеток", "Cell Brush")) + "</div>");
        html.push('<div class="azle-muted">' + esc(T("ЛКМ — рисовать, Empty — стереть, ПКМ в 3D — орбита", "Left-drag = paint, Empty = erase, Right-drag in 3D = orbit")) + "</div>");
        html.push('<div class="azle-brush-info">' + esc(T("Символ: ", "Glyph: ")) + "<code>" + esc(ed.brush === " " ? "SPACE" : ed.brush) + "</code>" + (ed.brushCtrl ? (" · <code>$" + esc(ed.brushCtrl) + "</code>") : "") + "</div>");
      } else if (ed.tool === "decor") {
        if (ed.decorPlace === 1) {
          html.push('<div class="azle-place-hint">' + esc(T("Кликни в комнате для размещения декора", "Click inside room to place decor")) + "</div>");
        }
        html.push('<div class="azle-divider"></div>');
        html.push('<div class="azle-sec-title">' + esc(T("Декор", "Decor")) + "</div>");
        html.push('<div class="azle-list">');
        var decCount = 0;
        if (r && r.source.items.length) {
          for (var di = 0; di < r.source.items.length; di++) {
            var it = r.source.items[di];
            if (!it.model) continue;
            decCount++;
            var dlbl = stemOf(it.model);
            if (it.hasLight) dlbl += " ☀";
            html.push('<button type="button" class="azle-list-item' + (ed.decorSel === di ? " is-sel" : "") + '" data-decor-sel="' + di + '">' + esc(dlbl) + "</button>");
          }
        }
        if (!decCount) {
          html.push('<div class="azle-muted">' + esc(T("Нет декора", "No decor items")) + "</div>");
        }
        html.push("</div>");
      } else if (ed.tool === "lights") {
        if (ed.decorPlace === 2) {
          html.push('<div class="azle-place-hint">' + esc(T("Кликни в комнате для размещения света", "Click inside room to place light")) + "</div>");
        }
        html.push('<div class="azle-divider"></div>');
        html.push('<div class="azle-sec-title">' + esc(T("Источники света", "Lights")) + "</div>");
        html.push('<div class="azle-list">');
        var lCount = 0;
        if (r && r.source.items.length) {
          for (var ldi = 0; ldi < r.source.items.length; ldi++) {
            var lit = r.source.items[ldi];
            if (!lit.hasLight) continue;
            lCount++;
            var llbl = lit.model ? (stemOf(lit.model) + " ☀") : (T("Свет #", "Light #") + lCount);
            var lhex = rgbToHex(lit.light.color[0], lit.light.color[1], lit.light.color[2]);
            html.push(
              '<button type="button" class="azle-list-item' + (ed.decorSel === ldi ? " is-sel" : "") + '" data-decor-sel="' + ldi + '">' +
                '<i class="azle-light-swatch" style="background:' + lhex + ';"></i>' + esc(llbl) +
              "</button>"
            );
          }
        }
        if (!lCount) {
          html.push('<div class="azle-muted">' + esc(T("Нет источников света", "No lights")) + "</div>");
        }
        html.push("</div>");
      } else {
        if (ed.placeKind) {
          html.push('<div class="azle-place-hint">' + esc(T("Размещение: ", "Placing: ")) + "<strong>" + esc(ed.placeName) + "</strong></div>");
        }
        html.push('<div class="azle-divider"></div>');
        html.push('<div class="azle-sec-title">' + esc(T("Объекты комнаты", "Room Entities")) + "</div>");
        if (r) {
          var addGroup = function (title, kind, items, labelFn, openByDef) {
            if (!items.length) return;
            html.push('<details class="azle-tree-grp"' + (openByDef ? " open" : "") + "><summary>" + esc(title) + ' <span class="azle-count">' + items.length + "</span></summary><div class=\"azle-list\">");
            for (var j = 0; j < items.length; j++) {
              var sel = ed.selKind === kind && ed.selIndex === j;
              html.push('<button type="button" class="azle-list-item' + (sel ? " is-sel" : "") + '" data-ent-k="' + kind + '" data-ent-i="' + j + '">' + esc(labelFn(items[j])) + "</button>");
            }
            html.push("</div></details>");
          };
          addGroup(T("Контролы", "Controls"), "ctrl", r.ctrls, function (c) { return c.key + (c.tag && c.kind !== "door" ? (" · " + c.tag) : ""); }, true);
          addGroup(T("Монстры", "Monsters"), "monster", r.monsters, function (m) { return m.name + (m.tag ? (" · " + m.tag) : ""); }, true);
          addGroup(T("Бонусы", "Bonuses"), "bonus", r.bonuses, function (b) { return b.name + (b.tag ? (" · " + b.tag) : ""); }, false);
        }
      }

      leftRail.innerHTML = html.join("");
      leftRail.querySelectorAll("[data-layer]").forEach(function (chk) {
        chk.addEventListener("change", function () {
          ed.layers[chk.getAttribute("data-layer")] = chk.checked;
          scheduleRender();
        });
      });
      leftRail.querySelectorAll("[data-decor-sel]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          ed.decorSel = parseInt(btn.getAttribute("data-decor-sel"), 10);
          renderPanels();
          scheduleRender();
        });
      });
      leftRail.querySelectorAll("[data-ent-k]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          ed.selKind = btn.getAttribute("data-ent-k");
          ed.selIndex = parseInt(btn.getAttribute("data-ent-i"), 10);
          ed.selCluster = -1;
          renderPanels();
          scheduleRender();
        });
      });
    }

    function renderRoomSourceInspector() {
      var r = ed.room;
      var html = [];
      if (!r || !r.sourceDoc.loaded) {
        rightRail.innerHTML = '<div class="azle-warn-txt">' + esc(T("Нет исходника комнаты", "No room source loaded")) + "</div>";
        return;
      }
      var src = r.source;
      html.push('<div class="azle-sec-title">' + esc(T("Исходник комнаты", "Room Source")) + "</div>");
      html.push('<div class="azle-muted" style="margin-bottom:6px;">' + esc(baseName(r.sourceDoc.path || "room.txt")) + "</div>");

      if (!isLevelMode && !ed.parentLevelRel) {
        html.push('<label class="azle-field"><span>floor_tex</span><input type="text" class="azle-inp" id="azleSaFloor" value="' + esc(ed.standaloneMeta.floorTex) + '" list="azleTexList" spellcheck="false"></label>');
        html.push('<label class="azle-field"><span>wall_tex</span><input type="text" class="azle-inp" id="azleSaWall" value="' + esc(ed.standaloneMeta.wallTex) + '" list="azleTexList" spellcheck="false"></label>');
        html.push('<label class="azle-field"><span>dark</span><input type="checkbox" id="azleSaDark"' + (ed.standaloneMeta.dark ? " checked" : "") + "></label>");
        html.push('<div class="azle-divider"></div>');
      }

      html.push(
        '<div class="azle-field"><span>ambient</span><div class="azle-color-row">' +
          '<input type="color" id="azleSrcAmbCol" value="' + rgbToHex(src.ambient[0], src.ambient[1], src.ambient[2]) + '">' +
          '<input type="number" class="azle-inp" data-amb="0" step="0.02" min="0" max="2" value="' + LS.formatNum(src.ambient[0]) + '">' +
          '<input type="number" class="azle-inp" data-amb="1" step="0.02" min="0" max="2" value="' + LS.formatNum(src.ambient[1]) + '">' +
          '<input type="number" class="azle-inp" data-amb="2" step="0.02" min="0" max="2" value="' + LS.formatNum(src.ambient[2]) + '">' +
        "</div></div>"
      );
      html.push('<label class="azle-field"><span>back_wall</span><input type="checkbox" id="azleSrcBack"' + (src.backWall ? " checked" : "") + "></label>");
      html.push('<label class="azle-field"><span>tex_wall_scale</span><input type="number" class="azle-inp" id="azleSrcWScale" step="0.01" min="0.001" max="20" value="' + LS.formatNum(src.texWallScale) + '"></label>');
      html.push('<label class="azle-field"><span>tex_floor_scale</span><input type="number" class="azle-inp" id="azleSrcFScale" step="0.01" min="0.001" max="20" value="' + LS.formatNum(src.texFloorScale) + '"></label>');
      html.push('<label class="azle-field"><span>ladder_cut</span><input type="number" class="azle-inp" id="azleSrcLCut" step="0.05" min="0" max="2.5" value="' + LS.formatNum(src.ladderCut) + '"></label>');
      html.push('<label class="azle-field"><span>ladder_cross</span><input type="number" class="azle-inp" id="azleSrcLCross" step="0.05" min="0" max="1" value="' + LS.formatNum(src.ladderCross) + '"></label>');
      html.push('<label class="azle-field"><span>chain_cut</span><input type="number" class="azle-inp" id="azleSrcCCut" step="0.05" min="0" max="2.5" value="' + LS.formatNum(src.chainCut) + '"></label>');
      html.push('<label class="azle-field"><span>chain_cross</span><input type="number" class="azle-inp" id="azleSrcCCross" step="0.05" min="0" max="1" value="' + LS.formatNum(src.chainCross) + '"></label>');

      html.push('<div class="azle-divider"></div>');
      html.push('<div class="azle-sec-title">' + esc(T("Деформация задней стены", "Back Wall Deform")) + "</div>");
      html.push(
        '<label class="azle-field"><span>' + esc(T("Ось", "Axis")) + '</span><select class="azle-inp" id="azleSrcDefAxis">' +
          '<option value="y"' + (!src.deformX ? " selected" : "") + ">$y_deform</option>" +
          '<option value="x"' + (src.deformX ? " selected" : "") + ">$x_deform</option>" +
        "</select></label>"
      );
      for (var i = 0; i < src.deform.length; i++) {
        html.push(
          '<div class="azle-def-row" data-def-i="' + i + '">' +
            '<input type="number" class="azle-inp azle-def-a" step="0.5" value="' + LS.formatNum(src.deform[i][0]) + '" title="' + esc(src.deformX ? "col" : "row") + '">' +
            '<input type="number" class="azle-inp azle-def-b" step="0.1" value="' + LS.formatNum(src.deform[i][1]) + '" title="depth">' +
            '<button type="button" class="azce-btn is-icon azle-def-del">×</button>' +
          "</div>"
        );
      }
      html.push('<button type="button" class="azce-btn azle-full-btn" id="azleSrcAddDef">+ ' + esc(T("Точка деформации", "Deform point")) + "</button>");
      html.push('<div class="azle-muted" style="margin-top:6px;">' + esc(T("Предпросмотр обновляется сразу; для записи .room нажми «Собрать .room».", "Live preview updates immediately; use Build .room to write .room.")) + "</div>");

      rightRail.innerHTML = html.join("");

      var saF = rightRail.querySelector("#azleSaFloor");
      if (saF) saF.addEventListener("change", function () { ed.standaloneMeta.floorTex = saF.value.trim(); refreshRendererRoom(); scheduleRender(); });
      var saW = rightRail.querySelector("#azleSaWall");
      if (saW) saW.addEventListener("change", function () { ed.standaloneMeta.wallTex = saW.value.trim(); refreshRendererRoom(); scheduleRender(); });
      var saD = rightRail.querySelector("#azleSaDark");
      if (saD) saD.addEventListener("change", function () { ed.standaloneMeta.dark = saD.checked; refreshRendererRoom(); scheduleRender(); });

      var ambCol = rightRail.querySelector("#azleSrcAmbCol");
      if (ambCol) {
        ambCol.addEventListener("input", function () {
          var rgb = hexToRgb(ambCol.value);
          if (rgb) { src.ambient = rgb; updateLiveRoomPreview(true); scheduleRender(); }
        });
        ambCol.addEventListener("change", function () {
          var rgb = hexToRgb(ambCol.value);
          if (rgb) { src.ambient = rgb; commitSource(); }
        });
      }
      rightRail.querySelectorAll("[data-amb]").forEach(function (inp) {
        inp.addEventListener("change", function () {
          src.ambient[parseInt(inp.getAttribute("data-amb"), 10)] = Math.max(0, parseFloat(inp.value) || 0);
          commitSource();
        });
      });
      var bindChk = function (id, fn) {
        var el = rightRail.querySelector(id);
        if (el) el.addEventListener("change", function () { fn(el.checked); commitSource(); });
      };
      var bindNum = function (id, lo, hi, fn) {
        var el = rightRail.querySelector(id);
        if (el) el.addEventListener("change", function () {
          var v = parseFloat(el.value);
          if (!isFinite(v)) v = lo;
          v = Math.max(lo, Math.min(hi, v));
          fn(v);
          commitSource();
        });
      };
      bindChk("#azleSrcBack", function (v) { src.backWall = v ? 1 : 0; });
      bindNum("#azleSrcLCut", 0, 2.5, function (v) { src.ladderCut = v; });
      bindNum("#azleSrcLCross", 0, 1.0, function (v) { src.ladderCross = v; });
      bindNum("#azleSrcCCut", 0, 2.5, function (v) { src.chainCut = v; });
      bindNum("#azleSrcCCross", 0, 1.0, function (v) { src.chainCross = v; });

      var ws = rightRail.querySelector("#azleSrcWScale");
      if (ws) ws.addEventListener("change", function () { src.texWallScale = Math.max(0.001, parseFloat(ws.value) || 1); commitSource(); });
      var fs = rightRail.querySelector("#azleSrcFScale");
      if (fs) fs.addEventListener("change", function () { src.texFloorScale = Math.max(0.001, parseFloat(fs.value) || 1); commitSource(); });

      var ax = rightRail.querySelector("#azleSrcDefAxis");
      if (ax) ax.addEventListener("change", function () { src.deformX = ax.value === "x"; commitSource(); });
      rightRail.querySelectorAll("[data-def-i]").forEach(function (row) {
        var idx = parseInt(row.getAttribute("data-def-i"), 10);
        row.querySelector(".azle-def-a").addEventListener("change", function (ev) { src.deform[idx][0] = parseFloat(ev.target.value) || 0; commitSource(); });
        row.querySelector(".azle-def-b").addEventListener("change", function (ev) { src.deform[idx][1] = parseFloat(ev.target.value) || 0; commitSource(); });
        row.querySelector(".azle-def-del").onclick = function () { src.deform.splice(idx, 1); commitSource(); };
      });
      var addD = rightRail.querySelector("#azleSrcAddDef");
      if (addD) addD.onclick = function () { src.deform.push([src.deformX ? 20 : 14, -0.5]); commitSource(); };
    }

    function renderDecorInspector() {
      var r = ed.room;
      var it = r && r.source.items[ed.decorSel];
      if (!it) { renderRoomSourceInspector(); return; }
      var html = [];
      html.push('<div class="azle-sec-title">' + esc(it.model ? baseName(it.model) : T("Источник света", "Light Source")) + "</div>");

      var vec3 = function (name, arr, step) {
        return '<div class="azle-field"><span>' + esc(name) + '</span><div class="azle-vec">' +
          '<input type="number" class="azle-inp" data-dv="' + name + '" data-i="0" step="' + step + '" value="' + LS.formatNum(arr[0]) + '">' +
          '<input type="number" class="azle-inp" data-dv="' + name + '" data-i="1" step="' + step + '" value="' + LS.formatNum(arr[1]) + '">' +
          '<input type="number" class="azle-inp" data-dv="' + name + '" data-i="2" step="' + step + '" value="' + LS.formatNum(arr[2]) + '">' +
        "</div></div>";
      };

      if (it.model) {
        html.push('<label class="azle-field"><span>model</span><input type="text" class="azle-inp" id="azleDecMdl" value="' + esc(it.model) + '" list="azleModelList" spellcheck="false"></label>');
        html.push('<label class="azle-field"><span>texture</span><input type="text" class="azle-inp" id="azleDecTex" value="' + esc(it.texture) + '" list="azleTexList" spellcheck="false"></label>');
      }
      html.push(vec3("pos", it.pos, "0.1"));
      if (it.model) {
        html.push(vec3("scale", it.scale, "0.05"));
        html.push(vec3("rot", [it.rotate[0] * RAD_TO_DEG, it.rotate[1] * RAD_TO_DEG, it.rotate[2] * RAD_TO_DEG], "5"));
        html.push('<label class="azle-field"><span>alight</span><input type="checkbox" id="azleDecAlight"' + (it.alight ? " checked" : "") + "></label>");
        html.push(
          '<label class="azle-field"><span>alpha</span><select class="azle-inp" id="azleDecAlpha">' +
            '<option value="0"' + (it.alpha === 0 ? " selected" : "") + ">" + esc(T("Непрозрачный", "Opaque")) + "</option>" +
            '<option value="1"' + (it.alpha === 1 ? " selected" : "") + ">" + esc(T("Сложение (Add)", "Additive")) + "</option>" +
            '<option value="2"' + (it.alpha === 2 ? " selected" : "") + ">" + esc(T("Умножение (Mul)", "Multiply")) + "</option>" +
          "</select></label>"
        );
        html.push('<label class="azle-field"><span>fps</span><input type="number" class="azle-inp" id="azleDecFps" step="0.5" min="0" max="60" value="' + LS.formatNum(it.fps) + '"></label>');
        html.push('<label class="azle-field"><span>' + esc(T("Свет", "Has Light")) + '</span><input type="checkbox" id="azleDecHasL"' + (it.hasLight ? " checked" : "") + "></label>");
      }
      if (it.hasLight) {
        html.push(vec3("offs", it.light.offs, "0.1"));
        html.push('<label class="azle-field"><span>range</span><input type="number" class="azle-inp" id="azleDecRange" step="0.05" min="0.01" max="5" value="' + LS.formatNum(it.light.range) + '"></label>');
        html.push(
          '<div class="azle-field"><span>color</span><div class="azle-color-row">' +
            '<input type="color" id="azleDecCol" value="' + rgbToHex(it.light.color[0], it.light.color[1], it.light.color[2]) + '">' +
            '<input type="number" class="azle-inp" data-lc="0" step="0.05" min="0" max="4" value="' + LS.formatNum(it.light.color[0]) + '">' +
            '<input type="number" class="azle-inp" data-lc="1" step="0.05" min="0" max="4" value="' + LS.formatNum(it.light.color[1]) + '">' +
            '<input type="number" class="azle-inp" data-lc="2" step="0.05" min="0" max="4" value="' + LS.formatNum(it.light.color[2]) + '">' +
          "</div></div>"
        );
      }
      html.push('<button type="button" class="azce-btn is-danger azle-full-btn" id="azleDecDel" style="margin-top:8px;">' + esc(T("Удалить элемент", "Delete Item")) + "</button>");

      rightRail.innerHTML = html.join("");

      var mdl = rightRail.querySelector("#azleDecMdl");
      if (mdl) mdl.addEventListener("change", function () { it.model = mdl.value.trim(); commitSource(); });
      var tex = rightRail.querySelector("#azleDecTex");
      if (tex) tex.addEventListener("change", function () { it.texture = tex.value.trim(); commitSource(); });
      rightRail.querySelectorAll("[data-dv]").forEach(function (inp) {
        inp.addEventListener("change", function () {
          var k = inp.getAttribute("data-dv");
          var idx = parseInt(inp.getAttribute("data-i"), 10);
          var v = parseFloat(inp.value) || 0;
          if (k === "pos") it.pos[idx] = v;
          else if (k === "scale") it.scale[idx] = v;
          else if (k === "rot") it.rotate[idx] = v / RAD_TO_DEG;
          else if (k === "offs") it.light.offs[idx] = v;
          commitSource();
        });
      });
      var al = rightRail.querySelector("#azleDecAlight");
      if (al) al.addEventListener("change", function () { it.alight = al.checked; commitSource(); });
      var alp = rightRail.querySelector("#azleDecAlpha");
      if (alp) alp.addEventListener("change", function () { it.alpha = parseInt(alp.value, 10) || 0; commitSource(); });
      var fps = rightRail.querySelector("#azleDecFps");
      if (fps) fps.addEventListener("change", function () { it.fps = Math.max(0, parseFloat(fps.value) || 0); commitSource(); });
      var hl = rightRail.querySelector("#azleDecHasL");
      if (hl) hl.addEventListener("change", function () { it.hasLight = hl.checked; commitSource(); });
      var rng = rightRail.querySelector("#azleDecRange");
      if (rng) {
        rng.addEventListener("input", function () {
          it.light.range = Math.max(0.01, parseFloat(rng.value) || 0.4);
          rebuildDecor(true);
          scheduleRender();
        });
        rng.addEventListener("change", function () { it.light.range = Math.max(0.01, parseFloat(rng.value) || 0.4); commitSource(); });
      }
      var col = rightRail.querySelector("#azleDecCol");
      if (col) {
        col.addEventListener("input", function () {
          var rgb = hexToRgb(col.value);
          if (rgb) {
            it.light.color[0] = rgb[0]; it.light.color[1] = rgb[1]; it.light.color[2] = rgb[2];
            rebuildDecor(true);
            scheduleRender();
          }
        });
        col.addEventListener("change", function () {
          var rgb = hexToRgb(col.value);
          if (rgb) { it.light.color[0] = rgb[0]; it.light.color[1] = rgb[1]; it.light.color[2] = rgb[2]; commitSource(); }
        });
      }
      rightRail.querySelectorAll("[data-lc]").forEach(function (inp) {
        inp.addEventListener("change", function () {
          it.light.color[parseInt(inp.getAttribute("data-lc"), 10)] = Math.max(0, parseFloat(inp.value) || 0);
          commitSource();
        });
      });
      var del = rightRail.querySelector("#azleDecDel");
      if (del) del.onclick = removeDecor;
    }

    function renderRightRoom() {
      var r = ed.room;
      if (!r) { rightRail.innerHTML = ""; return; }
      if (ed.tool !== "objects") {
        if ((ed.tool === "decor" || ed.tool === "lights") && ed.decorSel >= 0) renderDecorInspector();
        else renderRoomSourceInspector();
        return;
      }

      var html = [];
      if (ed.selKind === "monster" && ed.selIndex >= 0 && ed.selIndex < r.monsters.length) {
        var m = r.monsters[ed.selIndex];
        var mNames = ["skull", "j_skull", "snake", "spider", "bat"];
        Object.keys(ed.monsterRes).forEach(function (k) { if (mNames.indexOf(k) === -1) mNames.push(k); });
        var posCount = (m.name === "bat" || m.name === "j_skull" || m.name === "skull" || (m.posVals && m.posVals.length >= 4))
          ? 4 : ((m.posVals && m.posVals.length === 3) ? 3 : 2);
        var p3 = (m.posVals && m.posVals.length > 2) ? m.posVals[2] : (m.name === "bat" ? (m.col + 4) : 3);
        var p4 = (m.posVals && m.posVals.length > 3) ? m.posVals[3] : (m.name === "bat" ? m.row : 3);
        html.push('<div class="azle-sec-title">' + esc(T("Монстр: ", "Monster: ") + m.name) + "</div>");
        html.push('<label class="azle-field"><span>name</span><select class="azle-inp" id="azleMonName">' +
          mNames.map(function (n) { return '<option value="' + esc(n) + '"' + (m.name === n ? " selected" : "") + ">" + esc(n) + "</option>"; }).join("") +
        "</select></label>");
        html.push('<div class="azle-field"><span>' + (posCount > 2 ? "pos1 / pos2" : "pos") + '</span><div class="azle-vec">' +
          '<input type="number" class="azle-inp" id="azleMonCol" step="0.5" title="pos1 (X)" value="' + LS.formatNum(m.col) + '">' +
          '<input type="number" class="azle-inp" id="azleMonRow" step="0.5" title="pos2 (Y)" value="' + LS.formatNum(m.row) + '">' +
        "</div></div>");
        if (posCount >= 3) {
          var lbl34 = m.name === "bat" ? "pos3 / pos4" : (posCount === 4 ? "pos3 / pos4" : "pos3");
          var tip3 = m.name === "bat" ? "pos3 (X2)" : "pos3";
          var tip4 = m.name === "bat" ? "pos4 (Y2)" : "pos4";
          html.push('<div class="azle-field"><span>' + lbl34 + '</span><div class="azle-vec">' +
            '<input type="number" class="azle-inp" id="azleMonPos3" step="0.5" title="' + tip3 + '" value="' + LS.formatNum(p3) + '">' +
            (posCount >= 4 ? ('<input type="number" class="azle-inp" id="azleMonPos4" step="0.5" title="' + tip4 + '" value="' + LS.formatNum(p4) + '">') : "") +
          "</div></div>");
        }
        html.push(
          '<label class="azle-field"><span>dir</span><select class="azle-inp" id="azleMonDir">' +
            '<option value="-1"' + (m.dir < 0 ? " selected" : "") + ">" + esc(T("← Влево (-1)", "← Left (-1)")) + "</option>" +
            '<option value="1"' + (m.dir >= 0 ? " selected" : "") + ">" + esc(T("→ Вправо (1)", "→ Right (1)")) + "</option>" +
          "</select></label>"
        );
        html.push('<label class="azle-field"><span>level</span><input type="number" class="azle-inp" id="azleMonLvl" min="0" max="3" step="1" value="' + m.level + '"></label>');
        html.push('<label class="azle-field"><span>tag</span><input type="text" class="azle-inp" id="azleMonTag" value="' + esc(m.tag) + '" spellcheck="false"></label>');
        html.push('<label class="azle-field"><span>decor</span><input type="checkbox" id="azleMonDec"' + (m.decor ? " checked" : "") + "></label>");
        html.push('<button type="button" class="azce-btn is-danger azle-full-btn" id="azleEntDel" style="margin-top:8px;">' + esc(T("Удалить", "Delete")) + "</button>");
        rightRail.innerHTML = html.join("");

        rightRail.querySelector("#azleMonName").addEventListener("change", function (ev) { commitPick("monster", m.node, [["name", LS.quote(ev.target.value)]]); });
        var commitMPos = function () {
          var c = parseFloat(rightRail.querySelector("#azleMonCol").value) || 0;
          var rw = parseFloat(rightRail.querySelector("#azleMonRow").value) || 0;
          var el3 = rightRail.querySelector("#azleMonPos3");
          var el4 = rightRail.querySelector("#azleMonPos4");
          if (el3) {
            var v3 = parseFloat(el3.value) || 0;
            var posStr = LS.formatNum(c) + " " + LS.formatNum(rw) + " " + LS.formatNum(v3);
            if (el4) posStr += " " + LS.formatNum(parseFloat(el4.value) || 0);
            commitPick("monster", m.node, [["pos", posStr]]);
          } else {
            commitPick("monster", m.node, [["pos", posValuePreserveTail("monster", m.node, "pos", c, rw)]]);
          }
        };
        rightRail.querySelector("#azleMonCol").addEventListener("change", commitMPos);
        rightRail.querySelector("#azleMonRow").addEventListener("change", commitMPos);
        var elM3 = rightRail.querySelector("#azleMonPos3");
        if (elM3) elM3.addEventListener("change", commitMPos);
        var elM4 = rightRail.querySelector("#azleMonPos4");
        if (elM4) elM4.addEventListener("change", commitMPos);
        rightRail.querySelector("#azleMonDir").addEventListener("change", function (ev) { commitPick("monster", m.node, [["dir", ev.target.value]]); });
        rightRail.querySelector("#azleMonLvl").addEventListener("change", function (ev) { commitPick("monster", m.node, [["level", String(Math.max(0, Math.min(3, parseInt(ev.target.value, 10) || 0)))]]); });
        rightRail.querySelector("#azleMonTag").addEventListener("change", function (ev) {
          var t = ev.target.value.trim();
          commitPick("monster", m.node, [["tag", t ? LS.quote(t) : LS.REMOVE_PROP]]);
        });
        rightRail.querySelector("#azleMonDec").addEventListener("change", function (ev) { commitPick("monster", m.node, [["decor", ev.target.checked ? "1" : "0"]]); });
        rightRail.querySelector("#azleEntDel").onclick = removeSelected;
        return;
      }

      if (ed.selKind === "bonus" && ed.selIndex >= 0 && ed.selIndex < r.bonuses.length) {
        var b = r.bonuses[ed.selIndex];
        html.push('<div class="azle-sec-title">' + esc(T("Бонус: ", "Bonus: ") + b.name) + "</div>");
        html.push('<label class="azle-field"><span>name</span><input type="text" class="azle-inp" id="azleBonName" value="' + esc(b.name) + '" list="azleBonusList" spellcheck="false"></label>');
        html.push('<div class="azle-field"><span>pos</span><div class="azle-vec">' +
          '<input type="number" class="azle-inp" id="azleBonCol" step="0.5" value="' + LS.formatNum(b.col) + '">' +
          '<input type="number" class="azle-inp" id="azleBonRow" step="0.5" value="' + LS.formatNum(b.row) + '">' +
        "</div></div>");
        html.push('<label class="azle-field"><span>tag</span><input type="text" class="azle-inp" id="azleBonTag" value="' + esc(b.tag) + '" spellcheck="false"></label>');
        html.push('<button type="button" class="azce-btn is-danger azle-full-btn" id="azleEntDel" style="margin-top:8px;">' + esc(
          isSingleInst ? T("Удалить экземпляр", "Delete instance") : T("Удалить", "Delete")
        ) + "</button>");
        rightRail.innerHTML = html.join("");

        rightRail.querySelector("#azleBonName").addEventListener("change", function (ev) {
          var nm = ev.target.value.trim();
          if (nm) commitPick("bonus", b.node, [["name", LS.quote(nm)]]);
        });
        var commitBPos = function () {
          var c = parseFloat(rightRail.querySelector("#azleBonCol").value) || 0;
          var rw = parseFloat(rightRail.querySelector("#azleBonRow").value) || 0;
          commitPick("bonus", b.node, [["pos", posValuePreserveTail("bonus", b.node, "pos", c, rw)]]);
        };
        rightRail.querySelector("#azleBonCol").addEventListener("change", commitBPos);
        rightRail.querySelector("#azleBonRow").addEventListener("change", commitBPos);
        rightRail.querySelector("#azleBonTag").addEventListener("change", function (ev) {
          var t = ev.target.value.trim();
          commitPick("bonus", b.node, [["tag", t ? LS.quote(t) : LS.REMOVE_PROP]]);
        });
        rightRail.querySelector("#azleEntDel").onclick = removeSelected;
        return;
      }

      if (ed.selKind === "ctrl" && ed.selIndex >= 0 && ed.selIndex < r.ctrls.length) {
        var c = r.ctrls[ed.selIndex];
        var cCls = r.scene && r.scene.ctrlClusters && r.scene.ctrlClusters[ed.selIndex];
        var isSingleInst = !!(cCls && cCls.length > 1 && ed.selCluster >= 0 && ed.selCluster < cCls.length);
        html.push('<div class="azle-sec-title">' + esc(T("Объект: $", "Object: $") + c.key) + (isSingleInst ? (" #" + (ed.selCluster + 1) + "/" + cCls.length) : "") + "</div>");
        if (LS.ctrlUsesCells(c.kind)) {
          html.push('<div class="azle-muted" style="margin-bottom:6px;">' + esc(
            isSingleInst
              ? T("Выбран отдельный экземпляр (Del удалит только его). Свойства ниже общие для $", "Single instance selected (Delete removes only this one). Properties below are shared by $") + c.key + "."
              : T("Расположение задаётся клетками комнаты.", "Placed via room geometry cells.")
          ) + "</div>");
        }
        if (c.hasOrigin) {
          html.push('<div class="azle-field"><span>cell_pos</span><div class="azle-vec">' +
            '<input type="number" class="azle-inp" id="azleCtrlCol" step="0.5" value="' + LS.formatNum(c.col) + '">' +
            '<input type="number" class="azle-inp" id="azleCtrlRow" step="0.5" value="' + LS.formatNum(c.row) + '">' +
          "</div></div>");
          html.push('<label class="azle-field"><span>length</span><input type="number" class="azle-inp" id="azleCtrlLen" min="1" max="40" step="1" value="' + LS.formatNum(c.length) + '"></label>');
          html.push('<label class="azle-field"><span>horz</span><input type="checkbox" id="azleCtrlHorz"' + (c.horz ? " checked" : "") + "></label>");
          html.push('<div class="azle-divider"></div>');
        }
        var cNode = r.ctrlDoc && r.ctrlDoc.root && r.ctrlDoc.root.children[c.node];
        if (cNode) {
          for (var pi = 0; pi < cNode.children.length; pi++) {
            var p = cNode.children[pi];
            if (p.isBlock()) {
              if (p.key !== "origin") {
                html.push('<div class="azle-field"><span>' + esc(p.key) + '</span><span class="azle-muted">{ ' + p.children.length + " }</span></div>");
              }
            } else {
              var joined = p.values.join(" ");
              var pk = p.quoted ? pathKindOfKey(p.key) : "";
              var dlAttr = pk === "model" ? ' list="azleModelList"' : (pk === "texture" ? ' list="azleTexList"' : "");
              html.push(
                '<label class="azle-field"><span>' + esc(p.key) + '</span>' +
                '<input type="text" class="azle-inp" data-ckey="' + esc(p.key) + '" data-cq="' + (p.quoted ? "1" : "0") + '" value="' + esc(joined) + '" spellcheck="false"' + dlAttr + "></label>"
              );
            }
          }
        }
        html.push('<button type="button" class="azce-btn is-danger azle-full-btn" id="azleEntDel" style="margin-top:8px;">' + esc(
          isSingleInst ? T("Удалить экземпляр", "Delete instance") : T("Удалить", "Delete")
        ) + "</button>");
        rightRail.innerHTML = html.join("");

        if (c.hasOrigin) {
          var commitCPos = function () {
            var cc = parseFloat(rightRail.querySelector("#azleCtrlCol").value) || 0;
            var rr = parseFloat(rightRail.querySelector("#azleCtrlRow").value) || 0;
            commitPick("ctrl", c.node, [["origin/cell_pos", posValuePreserveTail("ctrl", c.node, "origin/cell_pos", cc, rr)]]);
          };
          rightRail.querySelector("#azleCtrlCol").addEventListener("change", commitCPos);
          rightRail.querySelector("#azleCtrlRow").addEventListener("change", commitCPos);
          rightRail.querySelector("#azleCtrlLen").addEventListener("change", function (ev) {
            commitPick("ctrl", c.node, [["origin/length", LS.formatNum(Math.max(1, Math.round(parseFloat(ev.target.value) || 1)))]]);
          });
          rightRail.querySelector("#azleCtrlHorz").addEventListener("change", function (ev) {
            commitPick("ctrl", c.node, [["origin/horz", ev.target.checked ? "1" : "0"]]);
          });
        }
        rightRail.querySelectorAll("[data-ckey]").forEach(function (inp) {
          inp.addEventListener("change", function () {
            var k = inp.getAttribute("data-ckey");
            var q = inp.getAttribute("data-cq") === "1";
            commitPick("ctrl", c.node, [[k, q ? LS.quote(inp.value.trim()) : inp.value.trim()]]);
          });
        });
        rightRail.querySelector("#azleEntDel").onclick = removeSelected;
        return;
      }

      // Default Room summary
      var meta = currentRoomMeta();
      html.push('<div class="azle-sec-title">' + esc(isLevelMode ? (T("Комната #", "Room #") + r.id) : baseName(hostRel)) + "</div>");
      var kv = function (k, v) {
        return '<div class="azle-kv"><span>' + esc(k) + "</span><strong>" + esc(v || "—") + "</strong></div>";
      };
      if (meta.entry) {
        html.push(kv("type", meta.entry.type));
        html.push(kv("floor_tex", baseName(meta.entry.floorTex)));
        html.push(kv("wall_tex", baseName(meta.entry.wallTex)));
        html.push(kv("room_file", baseName(meta.entry.roomFile)));
        html.push(kv("music", baseName(meta.entry.music)));
      } else {
        html.push('<label class="azle-field"><span>floor_tex</span><input type="text" class="azle-inp" id="azleSumFloor" value="' + esc(ed.standaloneMeta.floorTex) + '" list="azleTexList" spellcheck="false"></label>');
        html.push('<label class="azle-field"><span>wall_tex</span><input type="text" class="azle-inp" id="azleSumWall" value="' + esc(ed.standaloneMeta.wallTex) + '" list="azleTexList" spellcheck="false"></label>');
        html.push('<label class="azle-field"><span>dark</span><input type="checkbox" id="azleSumDark"' + (ed.standaloneMeta.dark ? " checked" : "") + "></label>");
      }
      if (r.roomOk) {
        html.push('<div class="azle-divider"></div>');
        html.push('<div class="azle-muted">' + esc(
          T("Статики: ", "Statics: ") + r.statics.length +
          " · " + T("Свет: ", "Lights: ") + r.lights.length +
          " · " + T("Боксы: ", "Boxes: ") + (r.room.boxes ? r.room.boxes.length : 0)
        ) + "</div>");
        html.push('<div class="azle-muted" style="margin-top:4px;">' + esc(
          T("Геометрия: ", "Mesh: ") + Math.floor(r.room.geometry.vertices.length / 8) + " v / " +
          Math.floor(r.room.geometry.indices.length / 3) + " tri" +
          (r.room.lightmap ? " · LM 256²" : "")
        ) + "</div>");
      } else {
        html.push('<div class="azle-warn-txt">' + esc(r.roomError) + "</div>");
      }
      html.push('<button type="button" class="azce-btn azle-full-btn" id="azleOpenSrcInsp" style="margin-top:10px;">' + esc(T("Настройки исходника комнаты", "Edit Room Source Settings")) + "</button>");
      rightRail.innerHTML = html.join("");

      var sF = rightRail.querySelector("#azleSumFloor");
      if (sF) sF.addEventListener("change", function () { ed.standaloneMeta.floorTex = sF.value.trim(); refreshRendererRoom(); scheduleRender(); });
      var sW = rightRail.querySelector("#azleSumWall");
      if (sW) sW.addEventListener("change", function () { ed.standaloneMeta.wallTex = sW.value.trim(); refreshRendererRoom(); scheduleRender(); });
      var sD = rightRail.querySelector("#azleSumDark");
      if (sD) sD.addEventListener("change", function () { ed.standaloneMeta.dark = sD.checked; refreshRendererRoom(); scheduleRender(); });
      var bSrc = rightRail.querySelector("#azleOpenSrcInsp");
      if (bSrc) bSrc.onclick = function () { ed.tool = "cells"; syncToolbarState(); renderPanels(); renderPalette(); };
    }

    function renderPanels() {
      if (ed.mode === "atlas") {
        if (Atlas) Atlas.renderAtlasInspector(rightRail, ed);
        return;
      }
      if (ed.mode === "director") {
        if (Dir) {
          Dir.renderDirectorLeft(leftRail, ed);
          Dir.renderDirectorInspector(rightRail, ed);
        }
        return;
      }
      renderLeftRoom();
      renderRightRoom();
    }
    ed.renderPanels = renderPanels;

    /* ---------- Bottom Maze Mini-Map & 6-Tab Palette ---------- */
    function renderMazeMini() {
      if (!mazePane || !ed.level) return;
      var rows = ed.level.maze.rows;
      var mw = Math.max(1, ed.level.maze.width());
      var html = ['<div class="azle-sec-title">' + esc(T("Лабиринт", "Maze")) + '</div><div class="azle-maze-grid" style="grid-template-columns:repeat(' + mw + ',28px);">'];
      for (var y = 0; y < rows.length; y++) {
        for (var x = 0; x < mw; x++) {
          var id = (x < rows[y].length) ? rows[y][x] : -1;
          if (id < 0) {
            html.push('<div class="azle-maze-empty"></div>');
            continue;
          }
          var e = ed.level.roomById(id);
          var cur = ed.room && ed.room.id === id;
          var isStart = x === ed.level.startRoomX && y === ed.level.startRoomY;
          var rSt = ed.rooms[id];
          var mod = !!(rSt && (rSt.ctrlDoc.modified || rSt.monsterDoc.modified || rSt.bonusDoc.modified || rSt.sourceDoc.modified || rSt.demoDoc.modified));
          var cls = "azle-maze-tile" + (cur ? " is-cur" : "") + (e && e.type === "dark" ? " is-dark" : (e && e.type === "secret" ? " is-secret" : ""));
          html.push(
            '<button type="button" class="' + cls + '" data-mroom="' + id + '" title="' + esc(T("Комната #", "Room #") + id + (e ? (" · " + e.type) : "")) + '">' +
              id +
              (isStart ? '<i class="azle-dot-start"></i>' : "") +
              (mod ? '<i class="azle-dot-mod"></i>' : "") +
            "</button>"
          );
        }
      }
      html.push("</div>");
      mazePane.innerHTML = html.join("");
      mazePane.querySelectorAll("[data-mroom]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var rid = parseInt(btn.getAttribute("data-mroom"), 10);
          if (!ed.room || ed.room.id !== rid) openRoom(rid);
        });
      });
    }
    ed.renderMazeMini = renderMazeMini;

    function buildPaletteItems() {
      var items = [];
      var i;
      if (ed.paletteTab === "cells") {
        for (i = 0; i < CELL_ITEMS.length; i++) {
          (function (ci) {
            items.push({
              label: T(ci.ru, ci.en),
              icon: ci.icon,
              swatch: cellSwatch(ci.cell),
              glyph: ci.cell,
              selected: ed.tool === "cells" && ed.brush === ci.cell && ed.brushCtrl === ci.ctrl,
              pick: function () {
                ed.placeKind = "";
                ed.decorPlace = 0;
                ed.tool = "cells";
                ed.brush = ci.cell;
                ed.brushCtrl = ci.ctrl;
                if (ed.cellTool === "pick") ed.cellTool = "brush";
              }
            });
          })(CELL_ITEMS[i]);
        }
      } else if (ed.paletteTab === "objects") {
        for (i = 0; i < CTRL_TEMPLATES.length; i++) {
          (function (ct) {
            items.push({
              label: T(ct.ru, ct.en),
              icon: ct.icon,
              swatch: "#3a3d52",
              glyph: "",
              selected: ed.placeKind === "ctrl" && ed.placeName === ct.key,
              pick: function () {
                ed.decorPlace = 0;
                ed.tool = "objects";
                ed.placeKind = "ctrl";
                ed.placeName = ct.key;
              }
            });
          })(CTRL_TEMPLATES[i]);
        }
      } else if (ed.paletteTab === "monsters") {
        var mKeys = Object.keys(ed.monsterRes).sort();
        for (i = 0; i < mKeys.length; i++) {
          (function (name) {
            var e = ed.monsterRes[name];
            var icon = storage.exists(monsterIconRel(name)) ? monsterIconRel(name) : e.texEasy;
            items.push({
              label: name,
              icon: icon,
              swatch: "#7b2d26",
              glyph: "",
              selected: ed.placeKind === "monster" && ed.placeName === name,
              pick: function () {
                ed.decorPlace = 0;
                ed.tool = "objects";
                ed.placeKind = "monster";
                ed.placeName = name;
              }
            });
          })(mKeys[i]);
        }
      } else if (ed.paletteTab === "bonuses") {
        var bKeys = Object.keys(ed.bonusRes).sort();
        for (i = 0; i < bKeys.length; i++) {
          (function (name) {
            var e = ed.bonusRes[name];
            var icon = (e.iconRel && storage.exists(e.iconRel)) ? e.iconRel
              : (e.textureRel && storage.exists(e.textureRel) && /^bonus($|_)/.test(name)) ? e.textureRel
              : bonusIconRel(name);
            items.push({
              label: name,
              icon: icon,
              swatch: bonusColorCss(name),
              glyph: "",
              selected: ed.placeKind === "bonus" && ed.placeName === name,
              pick: function () {
                ed.decorPlace = 0;
                ed.tool = "objects";
                ed.placeKind = "bonus";
                ed.placeName = name;
              }
            });
          })(bKeys[i]);
        }
      } else if (ed.paletteTab === "decor") {
        for (i = 0; i < ed.staticModels.length; i++) {
          (function (mdl) {
            var tex = "";
            if (ed.room) {
              for (var k = 0; k < ed.room.source.items.length; k++) {
                if (ed.room.source.items[k].model === mdl && ed.room.source.items[k].texture) {
                  tex = ed.room.source.items[k].texture;
                  break;
                }
              }
            }
            items.push({
              label: stemOf(mdl),
              icon: tex,
              swatch: "#3a3d52",
              glyph: "",
              selected: ed.decorPlace === 1 && ed.decorModel === mdl,
              pick: function () {
                ed.placeKind = "";
                ed.tool = "decor";
                ed.decorPlace = 1;
                ed.decorModel = mdl;
              }
            });
          })(ed.staticModels[i]);
        }
      } else if (ed.paletteTab === "light") {
        items.push({
          label: T("Источник света", "Point Light"),
          icon: "",
          swatch: "#f2c14e",
          glyph: "☀",
          selected: ed.tool === "lights" && ed.decorPlace === 2,
          pick: function () {
            ed.placeKind = "";
            ed.tool = "lights";
            ed.decorPlace = 2;
          }
        });
      }
      return items;
    }

    function refreshPaletteIcons() {
      if (!palettePane || !ed.renderer) return;
      palettePane.querySelectorAll("[data-picon]").forEach(function (tile) {
        var rel = tile.getAttribute("data-picon");
        if (!rel || tile.querySelector("img")) return;
        var url = ed.renderer.getTextureUrl(rel);
        if (!url) return;
        var sw = tile.querySelector(".azle-ptile-sw");
        if (sw) sw.remove();
        var img = document.createElement("img");
        img.src = url;
        img.alt = "";
        tile.insertBefore(img, tile.firstChild);
      });
    }

    function renderPalette() {
      if (!palettePane) return;
      var tabs = [
        ["cells", T("Клетки", "Cells")],
        ["objects", T("Объекты", "Objects")],
        ["monsters", T("Монстры", "Monsters")],
        ["bonuses", T("Бонусы", "Bonuses")],
        ["decor", T("Декор", "Decor")],
        ["light", T("Свет", "Light")]
      ];
      var items = buildPaletteItems();
      var html = [];
      html.push('<div class="azle-pal-tabs">');
      for (var t = 0; t < tabs.length; t++) {
        html.push('<button type="button" class="azle-pal-tab' + (ed.paletteTab === tabs[t][0] ? " is-active" : "") + '" data-ptab="' + tabs[t][0] + '">' + esc(tabs[t][1]) + "</button>");
      }
      html.push("</div><div class=\"azle-pal-body\">");

      if (ed.paletteTab === "cells") {
        html.push(
          '<div class="azle-cell-tools">' +
            '<button type="button" class="azce-btn is-icon' + (ed.tool === "cells" && ed.cellTool === "brush" ? " is-primary" : "") + '" data-ctool="brush" title="' + esc(T("Кисть", "Brush")) + '">' + svgIc("brush") + "</button>" +
            '<button type="button" class="azce-btn is-icon' + (ed.tool === "cells" && ed.cellTool === "rect" ? " is-primary" : "") + '" data-ctool="rect" title="' + esc(T("Прямоугольник", "Rectangle")) + '">' + svgIc("rect") + "</button>" +
            '<button type="button" class="azce-btn is-icon' + (ed.tool === "cells" && ed.cellTool === "pick" ? " is-primary" : "") + '" data-ctool="pick" title="' + esc(T("Пипетка", "Eyedropper")) + '">' + svgIc("pick") + "</button>" +
          "</div>"
        );
      }

      html.push('<div class="azle-pal-grid">');
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var url = (it.icon && ed.renderer) ? ed.renderer.getTextureUrl(it.icon) : "";
        html.push(
          '<button type="button" class="azle-ptile' + (it.selected ? " is-sel" : "") + '" data-pi="' + i + '" data-picon="' + esc(it.icon || "") + '" title="' + esc(it.label) + '">' +
            (url ? ('<img src="' + url + '" alt="">') : ('<span class="azle-ptile-sw" style="background:' + it.swatch + ';"></span>')) +
            (it.glyph && it.glyph !== " " ? ('<span class="azle-ptile-g">' + esc(it.glyph) + "</span>") : "") +
            '<span class="azle-ptile-lbl">' + esc(it.label) + "</span>" +
          "</button>"
        );
      }
      html.push("</div></div>");
      palettePane.innerHTML = html.join("");

      palettePane.querySelectorAll("[data-ptab]").forEach(function (b) {
        b.addEventListener("click", function () {
          ed.paletteTab = b.getAttribute("data-ptab");
          renderPalette();
        });
      });
      palettePane.querySelectorAll("[data-ctool]").forEach(function (b) {
        b.addEventListener("click", function () {
          ed.tool = "cells";
          ed.cellTool = b.getAttribute("data-ctool");
          syncToolbarState();
          renderPanels();
          renderPalette();
        });
      });
      palettePane.querySelectorAll("[data-pi]").forEach(function (b) {
        var idx = parseInt(b.getAttribute("data-pi"), 10);
        b.addEventListener("click", function () {
          if (items[idx].selected) cancelPalettePick();
          else {
            items[idx].pick();
            syncToolbarState();
            renderPanels();
            renderPalette();
            scheduleRender();
          }
        });
        b.addEventListener("contextmenu", function (ev) {
          ev.preventDefault();
          cancelPalettePick();
        });
      });
    }

    function renderStatusBar() {
      if (!statusBar) return;
      var parts = [];
      if (ed.mode === "atlas") {
        parts.push('<span>' + esc(T("ЛКМ — выбрать / создать (+) · Двойной клик — открыть · ПКМ — меню · Колесо — зум · СКМ — панорама", "Click = select / add (+) · Double-click = open · Right-click = menu · Wheel = zoom · Middle-drag = pan")) + "</span>");
      } else if (ed.hoverValid && ed.room && ed.room.roomOk) {
        var c = Math.floor(ed.hoverCol), r = Math.floor(ed.hoverRow);
        var ch = (c >= 0 && r >= 0 && c < RC.RoomGrid.kCols && r < RC.RoomGrid.kRows) ? ed.room.cells[r * RC.RoomGrid.kCols + c] : "W";
        parts.push("<span>(" + c + ", " + r + ") [" + esc(ch === " " ? "·" : ch) + "] · " +
          RC.RoomGrid.colToX(ed.hoverCol).toFixed(2) + ", " + RC.RoomGrid.rowToY(ed.hoverRow).toFixed(2) + "</span>");
      }
      var uns = countUnsaved();
      if (uns > 0) parts.push('<span class="azle-st-accent">' + esc(T("Не сохранено: ", "Unsaved: ") + uns) + "</span>");
      if (ed.room && ed.room.synthetic) parts.push('<span class="azle-st-accent">' + esc(T("Черновая оболочка (без .room)", "Synthetic shell (no .room)")) + "</span>");
      if (ed.room && ed.room.geometryChanged) parts.push('<span class="azle-st-accent">' + esc(T("Стены изменены — пересобери .room", "Walls changed — rebuild .room")) + "</span>");
      if (ed.room && ed.room.baked) {
        var stale = strHash(ed.room.sourceDoc.text) !== ed.room.bakedSourceHash;
        parts.push('<span class="' + (stale ? "azle-st-accent" : "azle-st-ok") + '">' + esc(stale ? T("Lightmap устарел", "Lightmap stale") : T("Lightmap запечён", "Lightmap baked")) + "</span>");
      }
      if (ed.statusMessage) {
        parts.push('<span class="' + (ed.statusIsErr ? "azle-st-err" : "azle-st-ok") + '">' + esc(ed.statusMessage) + "</span>");
      }
      statusBar.innerHTML = parts.join('<span class="azle-st-sep">·</span>');
    }

    /* ---------- Viewport Pointer & Keyboard Interactions ---------- */
    var camDragMode = ""; // "pan" | "orbit"
    var camDragX = 0, camDragY = 0;

    function setCellChar(c, r, ch) {
      if (!ed.room || c < 0 || r < 0 || c >= RC.RoomGrid.kCols || r >= RC.RoomGrid.kRows) return;
      var line = ed.room.source.rows[r] || "";
      while (line.length < RC.RoomGrid.kCols) line += " ";
      if (line.charAt(c) === ch) return;
      ed.room.source.rows[r] = line.slice(0, c) + ch + line.slice(c + 1);
      ed.room.cells[r * RC.RoomGrid.kCols + c] = ch;
      ed.room.scene = RC.buildRoomScene(ed.room.cells, ed.room.ctrlDoc.root, ed.room.ctrls, -1);
      updateWallPreview();
    }

    function pickCellItemAt(col, row) {
      if (!ed.room || !ed.room.cells) return null;
      var kCols = RC.RoomGrid.kCols, kRows = RC.RoomGrid.kRows;
      var at = function (c, r) {
        if (c < 0 || r < 0 || c >= kCols || r >= kRows) return " ";
        return ed.room.cells[r * kCols + c] || " ";
      };
      var ch = at(col, row);
      if (ch === "t") ch = "|";
      var wantCtrl = null;
      if (ch === "C") {
        var pairedH = at(col - 1, row) === "C" || at(col + 1, row) === "C";
        var vRun = 1;
        for (var u = row - 1; u >= 0 && at(col, u) === "C"; u--) vRun++;
        for (var d = row + 1; d < kRows && at(col, d) === "C"; d++) vRun++;
        wantCtrl = (!pairedH && vRun >= 3) ? "door_c" : "ladder";
      } else if (ch === "E") {
        var pairedE = at(col - 1, row) === "E" || at(col + 1, row) === "E";
        wantCtrl = pairedE ? "level_exit" : "door_e";
      }
      for (var i = 0; i < CELL_ITEMS.length; i++) {
        var ci = CELL_ITEMS[i];
        if (ci.cell !== ch) continue;
        if (wantCtrl !== null && ci.ctrl !== wantCtrl) continue;
        return ci;
      }
      return { cell: ch, ctrl: "", ru: ch, en: ch };
    }

    function paintBrushAt(col, row, isDrag) {
      var isDoor = ed.brushCtrl.indexOf("door_") === 0;
      var isExit = ed.brushCtrl === "level_exit";
      var isWide2 = ed.brushCtrl === "ladder" && (ed.paintChar === "-" || ed.paintChar === "=" || ed.paintChar === "C");
      if (ed.paintChar !== " " && (isDoor || isExit)) {
        if (isDrag) return;
        var h = isDoor ? 5 : 3;
        var w = isDoor ? 1 : 2;
        var sc0 = isExit ? wide2StartCol(ed.hoverCol) : col;
        for (var dy = 0; dy < h; dy++) {
          for (var dx = 0; dx < w; dx++) setCellChar(sc0 + dx, row - dy, ed.paintChar);
        }
      } else if (isWide2) {
        var c0 = wide2StartCol(ed.hoverCol);
        setCellChar(c0, row, ed.paintChar);
        setCellChar(c0 + 1, row, ed.paintChar);
      } else {
        setCellChar(col, row, ed.paintChar);
      }
    }

    function vpLocalPos(ev) {
      var r = ovCanvas.getBoundingClientRect();
      return [ev.clientX - r.left, ev.clientY - r.top];
    }

    // Suppress global Aurora spotlight inside the Room/Director/Atlas viewport
    if (vpWrap) {
      vpWrap.addEventListener("pointerenter", function () { document.body.classList.add("in-canvas-surface"); });
      vpWrap.addEventListener("pointerleave", function () { document.body.classList.remove("in-canvas-surface"); });
    }
    if (atlasWrap) {
      atlasWrap.addEventListener("pointerenter", function () { document.body.classList.add("in-canvas-surface"); });
      atlasWrap.addEventListener("pointerleave", function () { document.body.classList.remove("in-canvas-surface"); });
    }

    ovCanvas.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });

    ovCanvas.addEventListener("pointermove", function (ev) {
      var p = vpLocalPos(ev);
      var dx = p[0] - camDragX, dy = p[1] - camDragY;
      camDragX = p[0]; camDragY = p[1];
      ed.mouseX = p[0]; ed.mouseY = p[1];

      var cell = mouseToCell(p[0], p[1]);
      if (cell) { ed.hoverCol = cell[0]; ed.hoverRow = cell[1]; ed.hoverValid = true; }
      else { ed.hoverValid = false; }

      if (camDragMode === "pan") {
        var cam = { ortho: true, fovY: Math.PI / 4, orthoH: 3.0, eye: [0, 0, 10], look: [0, 0, 0] };
        var h = Math.max(1, vpWrap.clientHeight);
        updateCamera(cam, vpWrap.clientWidth / h);
        var worldH = cam.ortho ? cam.orthoH : (2.0 * Math.max(0.2, cam.eye[2] - GRID_Z) * Math.tan(cam.fovY * 0.5));
        var perPx = worldH / h;
        ed.camera.panX -= dx * perPx;
        ed.camera.panY += dy * perPx;
        scheduleRender();
        return;
      }
      if (camDragMode === "orbit") {
        ed.camera.orbitYaw -= dx * 0.006;
        ed.camera.orbitPitch = Math.max(-1.4, Math.min(1.4, ed.camera.orbitPitch + dy * 0.006));
        scheduleRender();
        return;
      }

      if (ed.mode === "director") {
        if (ed.dir.noteDrag && ed.room) {
          var nd = ed.dir.noteDrag;
          var eEff = Math.max(0.15, nd.ease || 1.0);
          var moveDivX = nd.sx * (nd.hasArrow ? eEff : 1.0);
          var moveDivY = nd.sy * (nd.hasArrow ? eEff : 1.0);
          var szDivX = nd.sx * eEff;
          var szDivY = nd.sy * eEff;
          var dpx = p[0] - nd.startX;
          var dpy = p[1] - nd.startY;
          var nScr = nd.origScr.slice();
          var nSz = nd.origSz.slice();
          var nArrow = nd.origArrow ? nd.origArrow.slice() : null;
          var nArrowEnd = nd.origArrowEnd ? nd.origArrowEnd.slice() : null;
          var m = nd.mode;
          if (m === "move") {
            nScr[0] = Math.round(nd.origScr[0] + dpx / moveDivX);
            nScr[1] = Math.round(nd.origScr[1] - dpy / moveDivY);
          } else if (m === "arrow_end" && nArrowEnd) {
            nArrowEnd[0] = Math.round(nd.origArrowEnd[0] + dpx / szDivX);
            nArrowEnd[1] = Math.round(nd.origArrowEnd[1] - dpy / szDivY);
          } else if (m === "arrow_ptr" && nArrow && ed.renderer) {
            var az = nArrow[2] * RC.RoomGrid.kCell + 0.05;
            var hitW = ed.renderer.unprojectToZ(p[0], p[1], az);
            if (hitW) {
              var ip = RC.worldToItemPos(hitW);
              nArrow[0] = Math.round(ip[0] * 10) / 10;
              nArrow[1] = Math.round(ip[1] * 10) / 10;
            }
          } else {
            var vx = dpx / szDivX;
            var vyDown = dpy / szDivY;
            if (m.indexOf("e") !== -1) {
              nSz[0] = Math.max(24, Math.round(nd.origSz[0] + vx));
            }
            if (m.indexOf("w") !== -1) {
              var dw = Math.min(nd.origSz[0] - 24, vx);
              nScr[0] = Math.round(nd.origScr[0] + dw);
              nSz[0] = Math.max(24, Math.round(nd.origSz[0] - dw));
            }
            if (m.indexOf("s") !== -1) {
              nSz[1] = Math.max(18, Math.round(nd.origSz[1] + vyDown));
            }
            if (m.indexOf("n") !== -1) {
              var dh = Math.min(nd.origSz[1] - 18, vyDown);
              nScr[1] = Math.round(nd.origScr[1] - dh);
              nSz[1] = Math.max(18, Math.round(nd.origSz[1] - dh));
            }
          }
          ed.dir.noteLive = { idx: nd.idx, scr: nScr, sz: nSz, arrow: nArrow, arrowEnd: nArrowEnd };
          scheduleRender();
          return;
        }
        if (ed.dir.dragKey && ed.room && ed.room.demo && ed.room.demo.loaded) {
          var keys = ed.dir.keyView ? ed.room.demo.view : ed.room.demo.cam;
          if (ed.dir.keyIdx >= 0 && ed.dir.keyIdx < keys.length && Dir) {
            var hit3 = Dir.mouseOnPlane(ed, p[0], p[1], ed.dir.dragPlane, ed.dir.dragNormal);
            if (hit3) {
              keys[ed.dir.keyIdx].pos = hit3;
              scheduleRender();
            }
          }
          return;
        }
        if (Dir && Dir.hitTestDirectorNote) {
          var nHit = Dir.hitTestDirectorNote(ed, p[0], p[1]);
          ovCanvas.style.cursor = nHit ? (nHit.cursor || "move") : "crosshair";
        }
        return;
      }

      ovCanvas.style.cursor = (ed.tool === "cells" && ed.cellTool === "pick") ? "copy" : "crosshair";

      // Room mode drag interactions
      if (ed.tool === "cells" && ed.painting) {
        if (ed.cellTool === "brush" && ed.hoverValid) {
          paintBrushAt(Math.floor(ed.hoverCol), Math.floor(ed.hoverRow), true);
        }
        scheduleRender();
      } else if ((ed.tool === "decor" || ed.tool === "lights") && ed.decorDrag && ed.room && ed.decorSel >= 0 && ed.hoverValid) {
        var dStep = ev.altKey ? 0.01 : 0.5;
        var it = ed.room.source.items[ed.decorSel];
        it.pos[0] = Math.round((ed.hoverCol - ed.decorOffCol) / dStep) * dStep;
        it.pos[1] = Math.round((ed.hoverRow - ed.decorOffRow) / dStep) * dStep;
        rebuildDecor(it.hasLight);
        scheduleRender();
      } else if (ed.tool === "objects" && ed.dragging && ed.hoverValid) {
        var oStep = ev.altKey ? 0.01 : 0.5;
        ed.dragCol = Math.round((ed.hoverCol - ed.dragOffCol) / oStep) * oStep;
        ed.dragRow = Math.round((ed.hoverRow - ed.dragOffRow) / oStep) * oStep;
        scheduleRender();
      } else {
        renderStatusBar();
        scheduleRender();
      }
    });

    ovCanvas.addEventListener("pointerleave", function () {
      if (!camDragMode && !ed.dragging && !ed.painting && !ed.decorDrag && !ed.dir.noteDrag) {
        ed.hoverValid = false;
        renderStatusBar();
        scheduleRender();
      }
    });

    ovCanvas.addEventListener("pointerdown", function (ev) {
      if (dirTlMenu) dirTlMenu.classList.add("hidden");
      var p = vpLocalPos(ev);
      camDragX = p[0]; camDragY = p[1];
      ed.mouseX = p[0]; ed.mouseY = p[1];
      var cell = mouseToCell(p[0], p[1]);
      if (cell) { ed.hoverCol = cell[0]; ed.hoverRow = cell[1]; ed.hoverValid = true; }

      // Middle mouse pans everywhere
      if (ev.button === 1) {
        ev.preventDefault();
        camDragMode = "pan";
        try { ovCanvas.setPointerCapture(ev.pointerId); } catch (_) {}
        return;
      }

      // Director mode input
      if (ed.mode === "director") {
        if (ev.button === 2 && !(ed.dir.demoCam && ed.room && ed.room.demo.loaded)) {
          camDragMode = "orbit";
          try { ovCanvas.setPointerCapture(ev.pointerId); } catch (_) {}
          return;
        }
        if (ev.button === 0 && Dir && ed.room) {
          var nHit = Dir.hitTestDirectorNote ? Dir.hitTestDirectorNote(ed, p[0], p[1]) : null;
          if (nHit) {
            ed.dir.noteIdx = nHit.idx;
            ed.dir.keyIdx = -1;
            var nb = nHit.box;
            ed.dir.noteDrag = {
              idx: nHit.idx,
              mode: nHit.mode,
              startX: p[0],
              startY: p[1],
              sx: nb.sx,
              sy: nb.sy,
              ease: nb.ease,
              hasArrow: nb.hasArrow,
              origScr: nb.scr.slice(),
              origSz: nb.sz.slice(),
              origArrow: nb.hasArrow ? nb.arrow.slice() : null,
              origArrowEnd: nb.hasArrow ? nb.arrowEnd.slice() : null
            };
            ed.dir.noteLive = {
              idx: nHit.idx,
              scr: nb.scr.slice(),
              sz: nb.sz.slice(),
              arrow: nb.hasArrow ? nb.arrow.slice() : null,
              arrowEnd: nb.hasArrow ? nb.arrowEnd.slice() : null
            };
            try { ovCanvas.setPointerCapture(ev.pointerId); } catch (_) {}
            renderPanels();
            scheduleRender();
            return;
          }
          if (ed.room.demo.loaded && !ed.dir.demoCam) {
            var pk = Dir.pickDirectorKey(ed, p[0], p[1]);
            if (pk) {
              ed.dir.keyIdx = pk.idx;
              ed.dir.keyView = pk.view;
              ed.dir.noteIdx = -1;
              var k = (pk.view ? ed.room.demo.view : ed.room.demo.cam)[pk.idx];
              ed.dir.dragPlane = k.pos.slice();
              ed.dir.dragNormal = ed.dir.camForward.slice();
              ed.dir.dragKey = true;
              try { ovCanvas.setPointerCapture(ev.pointerId); } catch (_) {}
              renderPanels();
              scheduleRender();
            }
          }
        }
        return;
      }

      // 3D Orbit with right-drag in 3D view across all Room tools (when not cancelling placement)
      if (ev.button === 2 && ed.camera.view === "game" && !ed.placeKind && !ed.decorPlace) {
        camDragMode = "orbit";
        try { ovCanvas.setPointerCapture(ev.pointerId); } catch (_) {}
        return;
      }

      if (ed.tool === "cells") {
        if (!ed.room || !ed.room.sourceDoc.loaded || !ed.hoverValid || ev.button !== 0) return;
        var col = Math.floor(ed.hoverCol), row = Math.floor(ed.hoverRow);
        if (col < 0 || row < 0 || col >= RC.RoomGrid.kCols || row >= RC.RoomGrid.kRows) return;
        if (ed.cellTool === "pick") {
          var picked = pickCellItemAt(col, row);
          if (picked) {
            ed.brush = picked.cell;
            ed.brushCtrl = picked.ctrl;
            ed.cellTool = "brush";
            setStatus(T("Выбрано пипеткой: ", "Picked: ") + T(picked.ru, picked.en), false);
          }
          renderPanels();
          renderPalette();
          scheduleRender();
          return;
        }
        ed.painting = true;
        ed.paintChar = ed.brush;
        ed.paintTxDocs = [];
        ed.rectCol = ed.hoverCol;
        ed.rectRow = ed.hoverRow;
        if (ed.paintChar !== " " && ed.brushCtrl) {
          ensureCtrlBlock(ed.brushCtrl, ed.paintTxDocs);
        }
        if (ed.cellTool === "brush") paintBrushAt(col, row, false);
        try { ovCanvas.setPointerCapture(ev.pointerId); } catch (_) {}
        scheduleRender();
        return;
      }

      if (ed.tool === "decor" || ed.tool === "lights") {
        var isLightsMode = ed.tool === "lights";
        if (ed.decorPlace && ev.button === 2) { ed.decorPlace = 0; renderPalette(); renderPanels(); return; }
        if (!ed.room || !ed.room.sourceDoc.loaded || ev.button !== 0) return;
        if (ed.decorPlace && ed.hoverValid) {
          var step = ev.altKey ? 0.01 : 0.5;
          var newIt = {
            model: "", texture: "",
            pos: [Math.round((ed.hoverCol - 0.5) / step) * step, Math.round((ed.hoverRow - 0.5) / step) * step, 1.0],
            scale: [1, 1, 1], rotate: [0, 0, 0],
            alight: false, alpha: 0, fps: 0,
            hasLight: false, light: { offs: [0, 0, 0], range: 0.4, color: [0.7, 0.7, 0.7, 0] }
          };
          if (ed.decorPlace === 1 && !isLightsMode) {
            newIt.model = ed.decorModel;
            for (var k = 0; k < ed.room.source.items.length; k++) {
              if (ed.room.source.items[k].model === newIt.model && ed.room.source.items[k].texture) {
                newIt.texture = ed.room.source.items[k].texture;
                break;
              }
            }
            newIt.alight = true;
          } else {
            newIt.pos[2] = 3.0;
            newIt.hasLight = true;
          }
          ed.room.source.items.push(newIt);
          ed.decorSel = ed.room.source.items.length - 1;
          if (!ev.shiftKey) ed.decorPlace = 0;
          commitSource();
          renderPalette();
          return;
        }
        // Pick existing static (Decor mode) OR light (Lights mode)
        var items = ed.room.source.items;
        var best = -1, bestD = 12.0, bestArea = 1e18;
        for (var i = 0; i < items.length; i++) {
          if (isLightsMode) {
            if (!items[i].hasLight) continue;
            var lp = decorScreenPos(items[i], true);
            if (lp) {
              var d = Math.hypot(lp[0] - p[0], lp[1] - p[1]);
              if (d < bestD) { bestD = d; best = i; }
            }
          } else {
            if (!items[i].model) continue;
            var dr = decorScreenRect(i);
            if (dr && p[0] >= dr[0] && p[0] <= dr[2] && p[1] >= dr[1] && p[1] <= dr[3]) {
              var area = (dr[2] - dr[0]) * (dr[3] - dr[1]);
              if (area < bestArea) { bestArea = area; best = i; }
            }
          }
        }
        ed.decorSel = best;
        if (best >= 0 && ed.hoverValid) {
          ed.decorDrag = true;
          ed.decorOffCol = ed.hoverCol - items[best].pos[0];
          ed.decorOffRow = ed.hoverRow - items[best].pos[1];
          try { ovCanvas.setPointerCapture(ev.pointerId); } catch (_) {}
        }
        renderPanels();
        scheduleRender();
        return;
      }

      // Objects tool
      if (ed.placeKind && ev.button === 2) { ed.placeKind = ""; renderPalette(); renderPanels(); return; }
      if (ev.button === 0 && ed.hoverValid && ed.placeKind) {
        var oStep = ev.altKey ? 0.01 : 0.5;
        var pc = Math.round(ed.hoverCol / oStep) * oStep;
        var pr = Math.round(ed.hoverRow / oStep) * oStep;
        if (ed.placeKind === "monster" || ed.placeKind === "ctrl") {
          pc = Math.floor(ed.hoverCol);
          pr = Math.floor(ed.hoverRow);
        }
        placeEntityAt(pc, pr);
        if (!ev.shiftKey) { ed.placeKind = ""; renderPalette(); }
        return;
      }
      if (ev.button === 0 && ed.hoverValid) {
        var hit = hitTestObjects(p[0], p[1]);
        if (hit) {
          ed.selKind = hit.kind;
          ed.selIndex = hit.index;
          ed.selCluster = (hit.kind === "ctrl" && typeof hit.cluster === "number") ? hit.cluster : -1;
          var canDrag = hit.kind !== "ctrl" || (ed.room.ctrls[hit.index] && ed.room.ctrls[hit.index].hasOrigin);
          if (canDrag) {
            var ec = 0, er = 0;
            if (hit.kind === "monster") { ec = ed.room.monsters[hit.index].col; er = ed.room.monsters[hit.index].row; }
            else if (hit.kind === "bonus") { ec = ed.room.bonuses[hit.index].col; er = ed.room.bonuses[hit.index].row; }
            else { ec = ed.room.ctrls[hit.index].col; er = ed.room.ctrls[hit.index].row; }
            ed.dragOffCol = ed.hoverCol - ec;
            ed.dragOffRow = ed.hoverRow - er;
            ed.dragCol = ec;
            ed.dragRow = er;
            ed.dragging = true;
            try { ovCanvas.setPointerCapture(ev.pointerId); } catch (_) {}
          }
        } else {
          ed.selKind = "";
          ed.selIndex = -1;
          ed.selCluster = -1;
        }
        renderPanels();
        scheduleRender();
      }
    });

    ovCanvas.addEventListener("pointerup", function (ev) {
      if (camDragMode) {
        camDragMode = "";
        try { ovCanvas.releasePointerCapture(ev.pointerId); } catch (_) {}
        return;
      }
      if (ed.dir.noteDrag) {
        var nd = ed.dir.noteDrag;
        var live = ed.dir.noteLive;
        ed.dir.noteDrag = null;
        ed.dir.noteLive = null;
        try { ovCanvas.releasePointerCapture(ev.pointerId); } catch (_) {}
        if (live && ed.room && ed.room.ctrlDoc && ed.room.ctrlDoc.root) {
          var nc = ed.room.ctrls[nd.idx];
          var nNode = nc ? ed.room.ctrlDoc.root.children[nc.node] : null;
          if (nNode) {
            var edits = [];
            if (live.scr[0] !== nd.origScr[0] || live.scr[1] !== nd.origScr[1]) {
              edits.push(["scr_pos", LS.formatNum(live.scr[0]) + " " + LS.formatNum(live.scr[1])]);
            }
            if (live.sz[0] !== nd.origSz[0] || live.sz[1] !== nd.origSz[1]) {
              edits.push(["scr_size", LS.formatNum(live.sz[0]) + " " + LS.formatNum(live.sz[1])]);
            }
            if (live.arrowEnd && nd.origArrowEnd &&
                (live.arrowEnd[0] !== nd.origArrowEnd[0] || live.arrowEnd[1] !== nd.origArrowEnd[1])) {
              edits.push(["arrow_end", LS.formatNum(live.arrowEnd[0]) + " " + LS.formatNum(live.arrowEnd[1])]);
            }
            if (live.arrow && nd.origArrow &&
                (live.arrow[0] !== nd.origArrow[0] || live.arrow[1] !== nd.origArrow[1] || live.arrow[2] !== nd.origArrow[2])) {
              edits.push(["arrow_ptr", LS.formatNum(live.arrow[0]) + " " + LS.formatNum(live.arrow[1]) + " " + LS.formatNum(live.arrow[2])]);
            }
            if (edits.length) commitDoc(ed.room.ctrlDoc, nNode, edits);
          }
        }
        scheduleRender();
        return;
      }
      if (ed.dir.dragKey) {
        ed.dir.dragKey = false;
        try { ovCanvas.releasePointerCapture(ev.pointerId); } catch (_) {}
        var keys = ed.dir.keyView ? ed.room.demo.view : ed.room.demo.cam;
        var k = keys[ed.dir.keyIdx];
        if (k && Dir) {
          var node = Dir.demoKeyNode(ed.room, k);
          if (node && (k.pos[0] !== ed.dir.dragPlane[0] || k.pos[1] !== ed.dir.dragPlane[1] || k.pos[2] !== ed.dir.dragPlane[2])) {
            ed.room.demoHash = "";
            commitDoc(ed.room.demoDoc, node, [["pos", LS.formatNum(k.pos[0]) + " " + LS.formatNum(k.pos[1]) + " " + LS.formatNum(k.pos[2])]]);
          }
        }
        return;
      }
      if (ed.painting) {
        if (ed.cellTool === "rect" && ed.hoverValid) {
          var c0 = Math.max(0, Math.floor(Math.min(ed.rectCol, ed.hoverCol)));
          var c1 = Math.min(RC.RoomGrid.kCols - 1, Math.floor(Math.max(ed.rectCol, ed.hoverCol)));
          var r0 = Math.max(0, Math.floor(Math.min(ed.rectRow, ed.hoverRow)));
          var r1 = Math.min(RC.RoomGrid.kRows - 1, Math.floor(Math.max(ed.rectRow, ed.hoverRow)));
          for (var rr = r0; rr <= r1; rr++) {
            for (var cc = c0; cc <= c1; cc++) setCellChar(cc, rr, ed.paintChar);
          }
        }
        ed.painting = false;
        try { ovCanvas.releasePointerCapture(ev.pointerId); } catch (_) {}
        var txDocs = ed.paintTxDocs || [];
        ed.paintTxDocs = null;
        commitSource(txDocs);
        if (txDocs.length && ed.room) {
          ed.room.undoOrder.push(txDocs.length === 1 ? txDocs[0] : txDocs);
          ed.room.redoOrder.length = 0;
          syncToolbarState();
        }
        return;
      }
      if (ed.decorDrag) {
        ed.decorDrag = false;
        try { ovCanvas.releasePointerCapture(ev.pointerId); } catch (_) {}
        commitSource();
        return;
      }
      if (ed.dragging) {
        ed.dragging = false;
        try { ovCanvas.releasePointerCapture(ev.pointerId); } catch (_) {}
        if (ed.selKind === "monster" && ed.selIndex >= 0) {
          var m = ed.room.monsters[ed.selIndex];
          if (m && (m.col !== ed.dragCol || m.row !== ed.dragRow)) {
            commitPick("monster", m.node, [["pos", posValuePreserveTail("monster", m.node, "pos", ed.dragCol, ed.dragRow)]]);
          }
        } else if (ed.selKind === "bonus" && ed.selIndex >= 0) {
          var b = ed.room.bonuses[ed.selIndex];
          if (b && (b.col !== ed.dragCol || b.row !== ed.dragRow)) {
            commitPick("bonus", b.node, [["pos", posValuePreserveTail("bonus", b.node, "pos", ed.dragCol, ed.dragRow)]]);
          }
        } else if (ed.selKind === "ctrl" && ed.selIndex >= 0) {
          var c = ed.room.ctrls[ed.selIndex];
          if (c && c.hasOrigin && (c.col !== ed.dragCol || c.row !== ed.dragRow)) {
            commitPick("ctrl", c.node, [["origin/cell_pos", posValuePreserveTail("ctrl", c.node, "origin/cell_pos", ed.dragCol, ed.dragRow)]]);
          }
        }
      }
    });

    ovCanvas.addEventListener("pointercancel", function () {
      camDragMode = "";
      ed.dir.dragKey = false;
      ed.dir.noteDrag = null;
      ed.dir.noteLive = null;
      ed.dragging = false;
      if (ed.painting || ed.decorDrag) {
        ed.painting = false;
        ed.paintTxDocs = null;
        ed.decorDrag = false;
        if (ed.room) {
          ed.room.sourceHash = "";
          reparseRoomDocs();
          scheduleRender();
        }
      }
    });

    ovCanvas.addEventListener("dblclick", function (ev) {
      if (ed.mode !== "director" || !Dir || !ed.room || !ed.room.demo.loaded || ed.dir.demoCam) return;
      var p = vpLocalPos(ev);
      var d = ed.room.demo;
      var isView = ed.dir.keyIdx >= 0 ? ed.dir.keyView : ev.shiftKey;
      var keys = isView ? d.view : d.cam;
      var ref = (ed.dir.keyIdx >= 0 && ed.dir.keyIdx < keys.length)
        ? keys[ed.dir.keyIdx].pos
        : (keys.length ? keys[keys.length - 1].pos : (isView ? d.startView : d.startPos));
      var hit3 = Dir.mouseOnPlane(ed, p[0], p[1], ref, ed.dir.camForward);
      if (hit3) Dir.addDemoKey(ed, isView, hit3);
    });

    ovCanvas.addEventListener("wheel", function (ev) {
      ev.preventDefault();
      var factor = ev.deltaY < 0 ? 1.15 : (1 / 1.15);
      ed.camera.zoom = Math.max(0.3, Math.min(8.0, ed.camera.zoom * factor));
      syncToolbarState();
      scheduleRender();
    }, { passive: false });

    /* ---------- Wire Toolbar, Director Bar, Atlas & Global Keys ---------- */
    root.querySelectorAll("[data-mode]").forEach(function (b) {
      b.addEventListener("click", function () { setMode(b.getAttribute("data-mode")); });
    });
    root.querySelectorAll("[data-view]").forEach(function (b) {
      b.addEventListener("click", function () {
        ed.camera.view = b.getAttribute("data-view");
        syncToolbarState();
        scheduleRender();
      });
    });
    var btnResetCam = root.querySelector("#azleBtnResetCam");
    if (btnResetCam) {
      btnResetCam.onclick = function () {
        ed.camera.orbitYaw = 0;
        ed.camera.orbitPitch = 0;
        ed.camera.panX = 0;
        ed.camera.panY = 0;
        ed.camera.zoom = 1.0;
        syncToolbarState();
        scheduleRender();
      };
    }
    root.querySelectorAll("[data-tool]").forEach(function (b) {
      b.addEventListener("click", function () {
        var next = b.getAttribute("data-tool");
        if (ed.tool === next) return;
        ed.tool = next;
        ed.placeKind = "";
        ed.decorPlace = 0;
        ed.decorSel = -1;
        ed.painting = ed.dragging = ed.decorDrag = false;
        syncToolbarState();
        renderPanels();
        renderPalette();
        scheduleRender();
      });
    });

    root.querySelector("#azleBtnUndo").onclick = undo;
    root.querySelector("#azleBtnRedo").onclick = redo;
    root.querySelector("#azleBtnSave").onclick = saveAll;
    root.querySelector("#azleBtnBake").onclick = startBake;
    root.querySelector("#azleBakeCancel").onclick = cancelBake;
    root.querySelector("#azleBtnBuild").onclick = function (ev) { buildRoomBinary(!!ev.shiftKey); };
    root.querySelector("#azleBtnRun").onclick = runLevelInGame;

    var bOpenParent = root.querySelector("#azleBtnOpenParent");
    if (bOpenParent) {
      bOpenParent.onclick = function () {
        if (!ed.parentLevelRel) return;
        if (typeof ctx.onOpenAsset === "function") {
          ctx.onOpenAsset(ed.parentLevelRel);
        } else if (win.AzGameFs && typeof win.AzGameFs.revealAndOpen === "function") {
          win.AzGameFs.revealAndOpen(ed.parentLevelRel);
        }
      };
    }

    root.querySelector("#azleBtnFit").onclick = function () {
      if (ed.mode === "atlas") {
        ed.atlas.zoom = 1.0; ed.atlas.panX = 0; ed.atlas.panY = 0;
      } else {
        ed.camera.zoom = 1.0; ed.camera.panX = 0; ed.camera.panY = 0;
        ed.camera.orbitYaw = 0; ed.camera.orbitPitch = 0;
      }
      syncToolbarState();
      scheduleRender();
    };
    root.querySelector("#azleTogLeft").onclick = function () {
      ed.leftOpen = !ed.leftOpen;
      syncToolbarState();
      scheduleRender();
    };
    root.querySelector("#azleTogRight").onclick = function () {
      ed.rightOpen = !ed.rightOpen;
      syncToolbarState();
      scheduleRender();
    };
    var bCode = root.querySelector("#azleBtnCode");
    if (bCode && typeof ctx.onSwitchToCode === "function") {
      bCode.onclick = function () { ctx.onSwitchToCode(1); };
    }

    // Director bar controls
    root.querySelector("#azleDirPlay").onclick = function () {
      this.blur();
      ed.dir.playing = !ed.dir.playing;
      lastFrameTs = 0;
      syncDirectorBar();
      scheduleRender();
    };
    root.querySelector("#azleDirReset").onclick = function () {
      this.blur();
      ed.dir.time = 0;
      syncDirectorBar();
      scheduleRender();
    };
    root.querySelector("#azleDirTime").addEventListener("change", function (ev) {
      ed.dir.time = Math.max(0, Math.min(ed.dir.duration, parseFloat(ev.target.value) || 0));
      scheduleRender();
    });
    root.querySelector("#azleDirSpeed").addEventListener("change", function (ev) {
      ed.dir.speed = Math.max(0.1, Math.min(4.0, parseFloat(ev.target.value) || 1));
    });
    root.querySelector("#azleDirDur").addEventListener("change", function (ev) {
      ed.dir.duration = Math.max(2, Math.min(300, parseFloat(ev.target.value) || 15));
      if (ed.dir.time > ed.dir.duration) ed.dir.time = ed.dir.duration;
      scheduleRender();
    });
    root.querySelector("#azleDirDemoCam").addEventListener("change", function (ev) {
      this.blur();
      ed.dir.demoCam = !!ev.target.checked;
      scheduleRender();
    });

    if (Atlas && atlasCanvas) Atlas.bindAtlasCanvas(atlasCanvas, atlasMenu, ed);
    if (Dir && dirTlCanvas) Dir.bindTimelineCanvas(dirTlCanvas, dirTlMenu, ed);

    function onDocPointerDown(ev) {
      if (dirTlMenu && !dirTlMenu.classList.contains("hidden") && !dirTlMenu.contains(ev.target)) {
        dirTlMenu.classList.add("hidden");
      }
    }
    document.addEventListener("pointerdown", onDocPointerDown, true);

    function onKeyUp(ev) {
      if (disposed) return;
      if (ev.key === "Control" || ev.key === "Meta") {
        var nextC = !!(ev.ctrlKey || ev.metaKey);
        if (ed.dir.ctrlHeld !== nextC) {
          ed.dir.ctrlHeld = nextC;
          if (ed.mode === "director" && Dir && dirTlCanvas) Dir.drawTimelineCanvas(dirTlCanvas, ed);
        }
      }
    }
    function onWinBlur() {
      if (disposed) return;
      if (ed.dir.ctrlHeld) {
        ed.dir.ctrlHeld = false;
        if (ed.mode === "director" && Dir && dirTlCanvas) Dir.drawTimelineCanvas(dirTlCanvas, ed);
      }
    }
    win.addEventListener("keyup", onKeyUp, true);
    win.addEventListener("blur", onWinBlur);

    function onKeyDown(ev) {
      if (disposed || win._azGameHasFocus || !win.AzCustomEditors || !win.AzCustomEditors.isActiveBox(box)) return;
      if ((ev.key === "Control" || ev.key === "Meta") && ed.mode === "director") {
        if (!ed.dir.ctrlHeld) {
          ed.dir.ctrlHeld = true;
          if (Dir && dirTlCanvas) Dir.drawTimelineCanvas(dirTlCanvas, ed);
        }
      }
      var target = ev.target;
      var tag = (target && target.tagName || "").toUpperCase();
      var inputType = tag === "INPUT" ? String(target.type || "text").toLowerCase() : "";
      var isEditable = (tag === "TEXTAREA" || tag === "SELECT" || (target && target.isContentEditable) ||
        (tag === "INPUT" && ["checkbox", "radio", "button", "submit", "reset", "range"].indexOf(inputType) === -1));

      var code = ev.code || "";
      var k = (ev.key || "").toLowerCase();
      var mod = !!(ev.ctrlKey || ev.metaKey);
      var isS = code === "KeyS" || k === "s" || k === "ы";
      var isZ = code === "KeyZ" || k === "z" || k === "я";
      var isY = code === "KeyY" || k === "y" || k === "н";

      if (isEditable) {
        if (mod && isS) {
          ev.preventDefault();
          saveAll();
        }
        return;
      }

      if (mod && isS) {
        ev.preventDefault();
        saveAll();
      } else if (mod && isZ) {
        ev.preventDefault();
        if (ev.shiftKey) redo(); else undo();
      } else if (mod && isY) {
        ev.preventDefault();
        redo();
      } else if (code === "Delete" || code === "Backspace" || ev.key === "Delete" || ev.key === "Backspace") {
        if (ed.mode === "room") {
          if ((ed.tool === "decor" || ed.tool === "lights") && ed.decorSel >= 0) { ev.preventDefault(); removeDecor(); }
          else if (ed.tool === "objects" && ed.selKind) { ev.preventDefault(); removeSelected(); }
        } else if (ed.mode === "director" && ed.room) {
          if (ed.dir.noteIdx >= 0 && ed.room.ctrls[ed.dir.noteIdx] && ed.room.ctrls[ed.dir.noteIdx].kind === "note") {
            ev.preventDefault();
            var nn = ed.room.ctrlDoc.root.children[ed.room.ctrls[ed.dir.noteIdx].node];
            if (nn) {
              ed.room.ctrlDoc.removeBlock(nn);
              ed.room.undoOrder.push(ed.room.ctrlDoc);
              ed.room.redoOrder.length = 0;
              ed.dir.noteIdx = -1;
              reparseRoomDocs();
              markDirty();
              renderPanels();
              scheduleRender();
            }
          } else if (ed.dir.keyIdx >= 0 && ed.room.demo && ed.room.demo.loaded && Dir) {
            ev.preventDefault();
            var dKeys = ed.dir.keyView ? ed.room.demo.view : ed.room.demo.cam;
            var kn = Dir.demoKeyNode(ed.room, dKeys[ed.dir.keyIdx]);
            if (kn) {
              ed.room.demoDoc.removeBlock(kn);
              ed.room.undoOrder.push(ed.room.demoDoc);
              ed.room.redoOrder.length = 0;
              ed.dir.keyIdx = -1;
              reparseRoomDocs();
              markDirty();
              renderPanels();
              scheduleRender();
            }
          }
        } else if (ed.mode === "atlas" && Atlas && ed.atlas.selId >= 0) {
          ev.preventDefault();
          Atlas.openDeleteModal(ed, ed.atlas.selId);
        }
      } else if (code === "Escape" || ev.key === "Escape") {
        if (dirTlMenu) dirTlMenu.classList.add("hidden");
        if (ed.mode === "director" && (ed.dir.keyIdx >= 0 || ed.dir.noteIdx >= 0)) {
          ev.preventDefault();
          ed.dir.keyIdx = -1;
          ed.dir.noteIdx = -1;
          renderPanels();
          scheduleRender();
        } else if (ed.placeKind || ed.decorPlace || ed.tool === "cells") {
          ev.preventDefault();
          cancelPalettePick();
        }
      } else if (code === "Space" && ed.mode === "director") {
        ev.preventDefault();
        ev.stopPropagation();
        ed.dir.playing = !ed.dir.playing;
        lastFrameTs = 0;
        syncDirectorBar();
        scheduleRender();
      }
    }
    win.addEventListener("keydown", onKeyDown, true);

    var ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(function () { scheduleRender(); });
      ro.observe(root);
    }

    /* ---------- Initial Load ---------- */
    loadResources();
    populateDatalists();

    if (isLevelMode) {
      var initTxt = typeof ctx.getText === "function" ? ctx.getText() : String(ctx.text || "");
      ed.levelDoc.initText(hostRel, initTxt);
      reparseLevel();
      if (ed.levelError) {
        setStatus(ed.levelError, true);
      } else {
        var startId = ed.level.maze.at(ed.level.startRoomX, ed.level.startRoomY);
        if (startId < 0 && ed.level.rooms.length) startId = ed.level.rooms[0].id;
        if (startId >= 0) openRoom(startId);
      }
    } else {
      openStandaloneRoom();
      renderPanels();
      renderPalette();
    }

    syncToolbarState();
    renderStatusBar();
    scheduleRender();

    return {
      onActivate: function () {
        scheduleRender();
      },
      onDeactivate: function () {
        ed.dir.playing = false;
        document.body.classList.remove("in-canvas-surface");
      },
      onTextUpdate: function (nextText) {
        if (suppressHostTextUpdate) return;
        if (isLevelMode) {
          ed.levelDoc.setText(nextText, false);
          ed.levelHash = "";
          reparseLevel();
          ed.atlas.builtHash = "";
          refreshRendererRoom();
          renderPanels();
          renderMazeMini();
          scheduleRender();
        } else if (isSourceRoom && ed.room) {
          ed.room.sourceDoc.setText(nextText, false);
          ed.room.sourceHash = "";
          reparseRoomDocs();
          renderPanels();
          scheduleRender();
        }
      },
      onDirtyChange: function () {
        syncToolbarState();
      },
      onI18n: function () {
        syncToolbarState();
        renderPanels();
        renderPalette();
        renderMazeMini();
        renderStatusBar();
      },
      dispose: function () {
        disposed = true;
        cancelBake();
        document.body.classList.remove("in-canvas-surface");
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        win.removeEventListener("keydown", onKeyDown, true);
        win.removeEventListener("keyup", onKeyUp, true);
        win.removeEventListener("blur", onWinBlur);
        document.removeEventListener("pointerdown", onDocPointerDown, true);
        if (ro) { try { ro.disconnect(); } catch (_) {} ro = null; }
        if (ed.renderer) { ed.renderer.dispose(); ed.renderer = null; }
      }
    };
  }

  /* ---------- Register All Three Custom Editors ---------- */
  function isRoomBinaryMagic(bytes) {
    return !!(bytes && bytes.length >= 4 && bytes[0] === 0x4D && bytes[1] === 0x52 && bytes[2] === 0x05 && bytes[3] === 0x00);
  }

  if (win.AzCustomEditors && typeof win.AzCustomEditors.register === "function") {
    win.AzCustomEditors.register({
      id: "level-editor",
      kind: "text",
      priority: 75,
      fullWidth: true,
      labelRu: "Редактор уровней",
      labelEn: "Level Editor",
      match: function (ctx) {
        return !!(ctx && ctx.textKind && ctx.textKind.kind === "level");
      },
      render: function (box, ctx) {
        return mountLevelWorkshop(box, ctx, "level");
      }
    });

    win.AzCustomEditors.register({
      id: "room-source-editor",
      kind: "text",
      priority: 72,
      fullWidth: true,
      labelRu: "Мастерская комнаты",
      labelEn: "Room Workshop",
      match: function (ctx) {
        return !!(ctx && ctx.textKind && ctx.textKind.kind === "room_source");
      },
      render: function (box, ctx) {
        return mountLevelWorkshop(box, ctx, "room_source");
      }
    });

    win.AzCustomEditors.register({
      id: "room-binary-editor",
      kind: "binary",
      priority: 75,
      fullWidth: true,
      labelRu: "Мастерская .room",
      labelEn: "Room Workshop (.room)",
      match: function (ctx) {
        if (!ctx) return false;
        var ext = String(ctx.ext || "").toLowerCase();
        var path = String(ctx.path || "").toLowerCase();
        return ext === ".room" || path.endsWith(".room") || isRoomBinaryMagic(ctx.bytes);
      },
      render: function (box, ctx) {
        return mountLevelWorkshop(box, ctx, "room_binary");
      }
    });
  }

  win.AzLevelEditor = {
    mount: mountLevelWorkshop,
    CELL_ITEMS: CELL_ITEMS,
    CTRL_TEMPLATES: CTRL_TEMPLATES,
    defaultCtrlBlock: defaultCtrlBlock
  };
})(typeof window !== "undefined" ? window : globalThis);
