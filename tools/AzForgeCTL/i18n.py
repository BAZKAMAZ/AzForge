"""Bilingual message catalog for AzForgeCTL (English primary, Russian secondary)."""

from __future__ import annotations

from typing import Any

SUPPORTED_LANGUAGES = ("en", "ru")
DEFAULT_LANGUAGE = "en"

_STRINGS: dict[str, dict[str, str]] = {
    # General / UI
    "auto_choice": {
        "en": "Auto-selected: {label}",
        "ru": "Автовыбор: {label}",
    },
    "back": {
        "en": "Back",
        "ru": "Назад",
    },
    "exit": {
        "en": "Exit",
        "ru": "Выход",
    },
    "choice_prompt": {
        "en": "Select [{default}]",
        "ru": "Выбор [{default}]",
    },
    "choice_hint_arrows": {
        "en": "Use Up/Down arrows + Enter, or type a number (0 to go back)",
        "ru": "Стрелки Вверх/Вниз + Enter или цифра (0 — назад)",
    },
    "choice_invalid": {
        "en": "Enter a number from 1 to {max}",
        "ru": "Введите число от 1 до {max}",
    },
    "choice_invalid_back": {
        "en": "Enter a number from 1 to {max} (or 0 to go back).",
        "ru": "Введите число от 1 до {max} (или 0 для выхода).",
    },
    "confirm_invalid": {
        "en": "Enter y (yes) or n (no).",
        "ru": "Введите y (да) или n (нет).",
    },
    "press_enter": {
        "en": "Press Enter to continue...",
        "ru": "Нажмите Enter для продолжения...",
    },
    "goodbye": {
        "en": "Leaving AzForgeCTL.",
        "ru": "Выход из AzForgeCTL.",
    },
    # Progress / Spinner
    "progress_done": {
        "en": "done ({elapsed:.1f}s)",
        "ru": "готово ({elapsed:.1f}с)",
    },
    "progress_failed": {
        "en": "failed: {reason}",
        "ru": "ошибка: {reason}",
    },
    "progress_eta": {
        "en": "ETA {eta}",
        "ru": "ост. {eta}",
    },
    # CLI descriptions
    "cli_description": {
        "en": "AzForgeCTL — unified build, toolchain, diagnostics, and dev runner for AzForge.",
        "ru": "AzForgeCTL — единая утилита сборки, тулчейнов, диагностики и запуска сервисов AzForge.",
    },
    # Toolchains
    "tc_unknown": {
        "en": "Unknown toolchain: {id}",
        "ru": "Неизвестный тулчейн: {id}",
    },
    "tc_conflict_title": {
        "en": "Existing installation detected: {name}",
        "ru": "Обнаружена установленная версия: {name}",
    },
    "tc_conflict_prompt": {
        "en": (
            "{name}{ver} is already installed on your computer ({path}).\n"
            "Use the existing installation or install the AzForge-managed version{rec}?"
        ),
        "ru": (
            "На вашем компьютере уже установлено: {name}{ver} ({path}).\n"
            "Использовать существующий или установить версию от AzForge{rec}?"
        ),
    },
    "tc_opt_managed": {
        "en": "Yes — install AzForge-managed{rec} (Recommended)",
        "ru": "Да — установить от AzForge{rec} (Рекомендуется)",
    },
    "tc_opt_system": {
        "en": "Use existing installation",
        "ru": "Использовать существующий",
    },
    "tc_selected_system": {
        "en": "{name}: using system installation ({path})",
        "ru": "{name}: выбран системный экземпляр ({path})",
    },
    "tc_missing": {
        "en": "{name} was not found on PATH or in {path}.",
        "ru": "{name} не найден в системе и в {path}.",
    },
    "tc_install_stub": {
        "en": (
            "Install {name} {version} ({archive}) -> {dest} "
            "[source: {url}; SHA-256: {sha}] — download disabled in scaffold."
        ),
        "ru": (
            "Установка {name} {version} ({archive}) -> {dest} "
            "[источник: {url}; SHA-256: {sha}] — загрузка отключена в каркасе."
        ),
    },
    "tc_url_unset": {
        "en": "URL not set in manifests/toolchains.json",
        "ru": "URL не задан в manifests/toolchains.json",
    },
    "tc_sha_unset": {
        "en": "unpinned",
        "ru": "не зафиксирован",
    },
    "tc_source_managed": {
        "en": "AzForge",
        "ru": "AzForge",
    },
    "tc_source_system": {
        "en": "system",
        "ru": "система",
    },
    "tc_mode_auto": {
        "en": "auto",
        "ru": "авто",
    },
    "tc_not_found": {
        "en": "not found",
        "ru": "не найден",
    },
    "tc_ver_unknown": {
        "en": "unknown",
        "ru": "?",
    },
    "tc_section": {
        "en": "Toolchains (OS: {os})",
        "ru": "Тулчейны (OS: {os})",
    },
    "tc_switch_warn": {
        "en": "System {name} not detected; preference saved as 'system' anyway.",
        "ru": "Системный {name} не найден, режим всё равно сохранён как 'system'.",
    },
    "tc_switched": {
        "en": "{name} -> {mode} (saved to {path})",
        "ru": "{name} -> {mode} (сохранено в {path})",
    },
    "tc_env_section": {
        "en": "Isolated child-process environment",
        "ru": "Изолированное окружение процессов",
    },
    # Targets / Build
    "target_unknown": {
        "en": "Unknown target '{id}'. Available: {known}",
        "ru": "Неизвестная цель '{id}'. Доступные: {known}",
    },
    "target_unsupported": {
        "en": "Target '{id}' is not supported on '{os}' (supported: {platforms}).",
        "ru": "Цель '{id}' не поддерживается на платформе '{os}' (поддерживаемые: {platforms}).",
    },
    "target_backend_unsupported": {
        "en": "Target '{id}' does not support backend '{backend}' (supported: {supported}).",
        "ru": "Цель '{id}' не поддерживает бэкенд '{backend}' (доступны: {supported}).",
    },
    "target_cycle": {
        "en": "Circular target dependency detected: {id}",
        "ru": "Обнаружена циклическая зависимость целей: {id}",
    },
    "targets_section": {
        "en": "AzForge Targets (OS: {os})",
        "ru": "Компоненты AzForge (OS: {os})",
    },
    "build_plan_section": {
        "en": "Build Plan",
        "ru": "План сборки",
    },
    "build_order": {
        "en": "Target order: {order}",
        "ru": "Порядок целей: {order}",
    },
    "build_toolchains_section": {
        "en": "Required Toolchains",
        "ru": "Проверка необходимых тулчейнов",
    },
    "build_tc_missing_warn": {
        "en": "{name}: missing (placeholder command path used).",
        "ru": "{name}: не установлен (используется заглушка пути).",
    },
    "build_exec_section": {
        "en": "Execution ({config})",
        "ru": "Выполнение ({config})",
    },
    "build_stub_msg": {
        "en": "Build {target} via {backend} ({mode}).",
        "ru": "Сборка {target} через {backend} ({mode}).",
    },
    "build_skip_msg": {
        "en": "Target {target} requires no compilation (ready to run).",
        "ru": "Цель {target} не требует компиляции (готова к запуску).",
    },
    "build_mode_scaffold": {
        "en": "scaffold",
        "ru": "каркас",
    },
    "build_summary": {
        "en": "Summary: built={ok}, stub={stub}, skipped={skipped}, failed={failed} ({elapsed:.2f}s)",
        "ru": "Итог: собрано={ok}, заглушек={stub}, пропущено={skipped}, ошибок={failed} ({elapsed:.2f}с)",
    },
    # Doctor
    "doctor_title": {
        "en": "AzForgeCTL — Environment Diagnostics (AzForge v{ver})",
        "ru": "AzForgeCTL — Диагностика окружения (AzForge v{ver})",
    },
    "doctor_cat_runtime": {
        "en": "Runtime",
        "ru": "Среда выполнения",
    },
    "doctor_cat_workspace": {
        "en": "Workspace (~/.bazkamaz)",
        "ru": "Рабочий каталог ~/.bazkamaz",
    },
    "doctor_cat_toolchain": {
        "en": "Toolchains & Compilers",
        "ru": "Тулчейны и компиляторы",
    },
    "doctor_cat_game": {
        "en": "Azangara Game",
        "ru": "Игра Azangara",
    },
    "doctor_cat_ports": {
        "en": "Local Ports",
        "ru": "Локальные порты",
    },
    "doctor_cat_artifacts": {
        "en": "Build Artifacts",
        "ru": "Собранные артефакты",
    },
    "doctor_ws_dirs": {
        "en": "{path} (dirs: {dirs})",
        "ru": "{path} (каталоги: {dirs})",
    },
    "doctor_ws_empty": {
        "en": "empty",
        "ru": "пусто",
    },
    "doctor_ws_missing": {
        "en": "Not created yet: {path}",
        "ru": "Не создан: {path}",
    },
    "doctor_cfg_unsaved": {
        "en": "Not saved yet (using defaults)",
        "ru": "Ещё не сохранён (значения по умолчанию)",
    },
    "doctor_tc_missing": {
        "en": "not found (requires >= {min})",
        "ru": "не найден (требуется >= {min})",
    },
    "doctor_game_label": {
        "en": "Game directory",
        "ru": "Папка игры",
    },
    "doctor_game_ok": {
        "en": "{path} (exe: {exe}; DLLs: {dlls})",
        "ru": "{path} (exe: {exe}; DLL: {dlls})",
    },
    "doctor_game_no_exe": {
        "en": "{path} (game .exe not found)",
        "ru": "{path} (исполняемый .exe не найден)",
    },
    "doctor_game_missing": {
        "en": "Not configured (set gamePath in settings)",
        "ru": "Не задана (укажите gamePath в настройках)",
    },
    "doctor_port_site": {
        "en": "Site port ({port})",
        "ru": "Порт сайта ({port})",
    },
    "doctor_port_compiler": {
        "en": "Compiler port ({port})",
        "ru": "Порт mod-compiler ({port})",
    },
    "doctor_port_busy": {
        "en": "{host}:{port} in use (server already running)",
        "ru": "{host}:{port} занят (сервер уже запущен)",
    },
    "doctor_port_free": {
        "en": "{host}:{port} available",
        "ru": "{host}:{port} свободен",
    },
    "doctor_artifact_missing": {
        "en": "not built ({rel})",
        "ru": "не собран ({rel})",
    },
    "doctor_summary_ok": {
        "en": "Summary: OK={ok}, warnings={warn}, missing={miss} — environment is ready.",
        "ru": "Итог: OK={ok}, предупреждений={warn}, отсутствует={miss} — окружение готово к работе.",
    },
    "doctor_summary_warn": {
        "en": "Summary: OK={ok}, warnings={warn}, missing={miss} — some required toolchains are missing.",
        "ru": "Итог: OK={ok}, предупреждений={warn}, отсутствует={miss} — часть обязательных тулчейнов не найдена.",
    },
    "doctor_launchpad_ready": {
        "en": "Environment looks good! What would you like to launch?",
        "ru": "Всё готово! Что запустить сейчас?",
    },
    "doctor_launchpad_fix": {
        "en": "Quick actions after diagnostics:",
        "ru": "Быстрые действия после диагностики:",
    },
    "lp_game": {
        "en": "Launch game (run)",
        "ru": "Запустить игру (run)",
    },
    "lp_serve": {
        "en": "Start local site + mod-compiler and open Playground (serve --open)",
        "ru": "Поднять локальный сайт и mod-compiler (serve --open)",
    },
    "lp_build": {
        "en": "Build project components (build)",
        "ru": "Собрать компоненты проекта (build)",
    },
    "lp_toolchains": {
        "en": "Configure / install toolchains (toolchain configure)",
        "ru": "Настроить / доустановить тулчейны (toolchain configure)",
    },
    # Services
    "serve_section": {
        "en": "Local Dev Server Supervisor (serve)",
        "ru": "Локальный dev-сервер (serve)",
    },
    "serve_emsdk_warn": {
        "en": "Emscripten SDK not found — mod-compiler requires em++.",
        "ru": "Emscripten SDK не найден — сервер mod-compiler потребует em++.",
    },
    "port_busy": {
        "en": "IN USE",
        "ru": "ЗАНЯТ",
    },
    "port_free": {
        "en": "free",
        "ru": "свободен",
    },
    "serve_open_note": {
        "en": "Browser URL on launch: {url}",
        "ru": "После запуска откроется страница: {url}",
    },
    "serve_stub": {
        "en": "Multi-process supervisor ([site] + [compiler] with prefixed logs & Ctrl+C) — scaffold stub.",
        "ru": "Мультипроцессный запуск [site] + [compiler] с общим логом и Ctrl+C — заглушка каркаса.",
    },
    "run_section": {
        "en": "Game Launcher (run)",
        "ru": "Запуск игры (run)",
    },
    "run_no_dir": {
        "en": "Game directory not found. Set gamePath in ~/.bazkamaz/azforgectl.json or pass --game-path.",
        "ru": "Папка с игрой не найдена. Укажите путь в настройках или передайте --game-path.",
    },
    "run_no_exe": {
        "en": "Game executable (.exe) not found in {path}",
        "ru": "Исполняемый файл игры (.exe) не найден в {path}",
    },
    "run_found_exe": {
        "en": "Game executable: {path}",
        "ru": "Найдена игра: {path}",
    },
    "run_dll_ok": {
        "en": "{dll} present in game directory",
        "ru": "{dll} присутствует в папке игры",
    },
    "run_dll_miss": {
        "en": "{dll} missing in {path} (run deploy)",
        "ru": "{dll} отсутствует в {path} (выполните deploy)",
    },
    "run_platform_info": {
        "en": "Platform: {os} | Runner: {runner}",
        "ru": "Платформа: {os} | Раннер: {runner}",
    },
    "run_stub": {
        "en": "Direct game process launch — scaffold stub.",
        "ru": "Прямой запуск процесса игры — заглушка каркаса.",
    },
    "deploy_section": {
        "en": "Artifact Deployment (deploy)",
        "ru": "Развёртывание артефактов (deploy)",
    },
    "deploy_none": {
        "en": "No deployment rules defined for this platform.",
        "ru": "Нет правил развёртывания для текущей платформы.",
    },
    "deploy_stub": {
        "en": "Copying artifacts to ~/.bazkamaz and game directory — scaffold stub.",
        "ru": "Копирование собранных артефактов в ~/.bazkamaz и папку игры — заглушка каркаса.",
    },
    "clean_section": {
        "en": "Build & Cache Storage Analysis (clean: {scope})",
        "ru": "Анализ кэша и сборок (clean: {scope})",
    },
    "clean_total": {
        "en": "Total size across selected locations: {size}",
        "ru": "Суммарный размер выбранных каталогов: {size}",
    },
    "clean_stub": {
        "en": "Directory deletion disabled in scaffold (safe inspection mode).",
        "ru": "Удаление каталогов отключено в каркасе (безопасный режим просмотра).",
    },
    # Status
    "status_title": {
        "en": "{app} v{ver} — Workspace Status",
        "ru": "{app} v{ver} — Сводка",
    },
    "status_repo": {"en": "Repository:", "ru": "Репозиторий:"},
    "status_home": {"en": "AzForge home:", "ru": "Домашняя:"},
    "status_cfg": {"en": "Config file:", "ru": "Конфиг:"},
    "status_game": {"en": "Game folder:", "ru": "Игра:"},
    "status_build": {"en": "Build config:", "ru": "Сборка:"},
    "status_ports": {"en": "Local ports:", "ru": "Порты:"},
    "status_lang": {"en": "Language:", "ru": "Язык:"},
    "status_tc": {"en": "Toolchains:", "ru": "Тулчейны:"},
    "status_tc_found": {
        "en": "{found} of {total} detected",
        "ru": "найдено {found} из {total}",
    },
    # Interactive Menu
    "menu_title": {
        "en": "Main Menu",
        "ru": "Главное меню",
    },
    "menu_doctor": {
        "en": "Environment check & quick launch (doctor)",
        "ru": "Проверка окружения и быстрый запуск (doctor)",
    },
    "menu_build": {
        "en": "Build project components (build)",
        "ru": "Собрать компоненты проекта (build)",
    },
    "menu_toolchain": {
        "en": "Manage toolchains (AzForge-managed / system)",
        "ru": "Управление тулчейнами (AzForge / системные)",
    },
    "menu_serve": {
        "en": "Local web site & mod-compiler server (serve)",
        "ru": "Локальный сайт и сервер компиляции (serve)",
    },
    "menu_run": {
        "en": "Launch Azangara game (run)",
        "ru": "Запустить игру (run)",
    },
    "menu_deploy": {
        "en": "Deploy build outputs to game & ~/.bazkamaz (deploy)",
        "ru": "Развернуть сборку в игру и ~/.bazkamaz (deploy)",
    },
    "menu_clean": {
        "en": "Inspect / clean caches and build directories (clean)",
        "ru": "Анализ и очистка кэша / сборок (clean)",
    },
    "menu_settings": {
        "en": "Settings (language, paths, ports, game runner)",
        "ru": "Настройки (язык, пути, порты, раннер игры)",
    },
    "menu_build_prompt": {
        "en": "Select component to build:",
        "ru": "Выберите компонент для сборки:",
    },
    "menu_build_all": {
        "en": "All supported targets ({targets})",
        "ru": "Все доступные цели ({targets})",
    },
    "menu_cfg_prompt": {
        "en": "Build configuration:",
        "ru": "Конфигурация сборки:",
    },
    "menu_backend_prompt": {
        "en": "Build backend for '{target}':",
        "ru": "Бэкенд сборки для '{target}':",
    },
    "menu_deploy_after": {
        "en": "Show deployment plan (deploy) after build?",
        "ru": "Показать план развёртывания артефактов (deploy) после сборки?",
    },
    "menu_tc_prompt": {
        "en": "Which toolchain do you want to configure or switch?",
        "ru": "Какой тулчейн настроить / переключить?",
    },
    "menu_tc_all": {
        "en": "Configure all toolchains one by one",
        "ru": "Настроить все тулчейны по очереди",
    },
    "menu_serve_open": {
        "en": "Open Playground in browser after startup?",
        "ru": "Открывать песочницу в браузере после запуска?",
    },
    "menu_clean_prompt": {
        "en": "Select scope to inspect / clean:",
        "ru": "Область анализа/очистки:",
    },
    "menu_clean_all": {"en": "All (build + toolchains + cache)", "ru": "Всё (build + toolchains + cache)"},
    "menu_clean_build": {"en": "Build directories only", "ru": "Только каталоги сборки"},
    "menu_clean_tc": {"en": "Managed toolchains only", "ru": "Только изолированные тулчейны"},
    "menu_clean_cache": {"en": "Download cache only", "ru": "Только кэш загрузок"},
    "settings_section": {"en": "AzForgeCTL Settings", "ru": "Настройки AzForgeCTL"},
    "settings_prompt": {"en": "What would you like to change?", "ru": "Что изменить?"},
    "settings_lang": {"en": "Interface language (English / Русский)", "ru": "Язык интерфейса (English / Русский)"},
    "settings_game_path": {"en": "Azangara game directory path", "ru": "Путь к папке игры Azangara"},
    "settings_runner": {"en": "Game runner (auto / native / wine / proton)", "ru": "Раннер запуска игры (auto / native / wine / proton)"},
    "settings_build_cfg": {"en": "Default build configuration (Release / Debug)", "ru": "Конфигурация сборки по умолчанию (Release / Debug)"},
    "settings_ports": {"en": "Local server ports (site & mod-compiler)", "ru": "Локальные порты (сайт и mod-compiler)"},
    "settings_init_home": {"en": "Create ~/.bazkamaz/ directory layout", "ru": "Создать структуру каталогов ~/.bazkamaz/"},
    "saved_to": {"en": "Saved to {path}", "ru": "Сохранено в {path}"},
    # Table headers
    "col_target": {"en": "Target", "ru": "Цель"},
    "col_os": {"en": "OS", "ru": "ОС"},
    "col_backend": {"en": "Backend", "ru": "Бэкенд"},
    "col_depends": {"en": "Depends On", "ru": "Зависит от"},
    "col_toolchains": {"en": "Toolchains", "ru": "Тулчейны"},
    "col_desc": {"en": "Description", "ru": "Описание"},
    "col_id": {"en": "ID", "ru": "ID"},
    "col_status": {"en": "Status", "ru": "Статус"},
    "col_choice": {"en": "Mode", "ru": "Выбор"},
    "col_active": {"en": "Active", "ru": "Активный"},
    "col_version": {"en": "Version", "ru": "Версия"},
    "col_path": {"en": "Path", "ru": "Путь"},
    "col_source": {"en": "Source", "ru": "Источник"},
    "col_ready": {"en": "Ready", "ru": "Готов"},
    "col_dest": {"en": "Destination", "ru": "Назначение"},
    "col_scope": {"en": "Scope", "ru": "Область"},
    "col_item": {"en": "Item", "ru": "Объект"},
    "col_size": {"en": "Size", "ru": "Размер"},
    "yes": {"en": "yes", "ru": "да"},
    "no": {"en": "no", "ru": "нет"},
    "default_tag": {"en": "default", "ru": "по умолчанию"},
    "recommended_tag": {"en": "Recommended", "ru": "Рекомендуется"},
}


class Translator:
    """Simple zero-dependency translator with English default fallback."""

    def __init__(self, lang: str = DEFAULT_LANGUAGE) -> None:
        self.lang = lang if lang in SUPPORTED_LANGUAGES else DEFAULT_LANGUAGE

    def set_language(self, lang: str) -> None:
        if lang in SUPPORTED_LANGUAGES:
            self.lang = lang

    def t(self, key: str, **kwargs: Any) -> str:
        entry = _STRINGS.get(key)
        if not entry:
            return key
        template = entry.get(self.lang) or entry.get(DEFAULT_LANGUAGE) or key
        return template.format(**kwargs) if kwargs else template

    def pick_localized(self, raw: dict[str, Any], field: str) -> str:
        """Read English default field or '<field>Ru' when Russian is active."""
        if self.lang == "ru":
            ru_val = raw.get(f"{field}Ru")
            if isinstance(ru_val, str) and ru_val:
                return ru_val
        val = raw.get(field, "")
        return str(val) if val is not None else ""
