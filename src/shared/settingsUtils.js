// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import GLib from 'gi://GLib';

import {newSettings, releaseSettings} from './settingsRegistry.js';

// GNOME keeps an uninstalled extension in the enabled list, so the list alone
// is not enough.
function extensionInstalled(uuid) {
    return [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()].some(dir =>
        GLib.file_test(GLib.build_filenamev([dir, 'gnome-shell', 'extensions', uuid, 'metadata.json']),
            GLib.FileTest.EXISTS));
}

export function extensionEnabled(shellSettings, uuid) {
    return shellSettings.get_strv('enabled-extensions').includes(uuid) &&
        !shellSettings.get_strv('disabled-extensions').includes(uuid) &&
        extensionInstalled(uuid);
}

// Calls back on a change of any of the keys, once for each change event of
// the settings, until the owner disconnects its handlers with
// disconnectObject. Every settings object here emits change-event before
// the changed:: signals of one write (Gio.Settings, StyleKeyBackend._update),
// and every key of that write is readable by then, so the first changed
// key of the event finds all of them. A set applied at once changes
// thousands of style keys; a handler for each key restyled the same
// element for each of them, and the Shell stopped for seconds. A later
// event of other settings, also one inside the callback, calls back again.
// Settings that never emit change-event call back for every key.
export function connectChangesOnce(settings, keys, callback, owner) {
    let event = 0;
    let calledIn = -1;
    settings.connectObject('change-event', () => {
        event++;
        return false;
    }, owner);
    const changed = () => {
        if (event && calledIn === event)
            return;
        calledIn = event;
        callback();
    };
    for (const key of new Set(keys))
        settings.connectObject(`changed::${key}`, changed, owner);
}

export function setInteger(settings, key, value) {
    if (settings.get_int(key) !== value)
        settings.set_int(key, value);
}

export function setString(settings, key, value) {
    if (settings.get_string(key) !== value)
        settings.set_string(key, value);
}

export function setBoolean(settings, key, value) {
    if (settings.get_boolean(key) !== value)
        settings.set_boolean(key, value);
}

export function setStringArray(settings, key, value) {
    const current = settings.get_strv(key);
    if (current.length !== value.length ||
        current.some((item, index) => item !== value[index])) {
        settings.set_strv(key, value);
    }
}

// GSettings aborts on a change of 256 keys or more of one path at once
// (gsettings.c:settings_backend_keys_changed asserts l < 256), in the
// writing process and in every process that watches the path: a mode card
// wrote 377 keys and ended the preferences (fix list F37).
export const MAX_CHANGED_KEYS = 255;

const TRANSITION_KEY = 'panel-profile-transition';

// The keys the Shell rebuilds its bars for or turns a mode on with
// (extension.js:_connectSettings, dockPanelManager.js, secondaryPanelManager.js,
// panelModeController.js). A change in parts writes them in its last part,
// so the Shell rebuilds once, with every other key in place.
export const LAST_WRITTEN_KEYS = Object.freeze([
    'taskbar-dynamic',
    'default-panel-show-running-windows',
    'multi-monitor-panels',
    'dock-multi-monitor-panels',
    'dock-panel-mode',
    'dock-floating',
    'dock-panel-mode-floating',
    'dock-position',
    'panel-position',
    'active-panel-mode',
    'windows-10-theme-enabled',
    'windows-xp-theme-enabled',
    'macos-dock-theme-enabled',
    'default-gnome-panel',
    'dock-mode',
]);

const sameStored = (a, b) => a === null ? b === null : b !== null && a.equal(b);

// A new object of the same settings and the function that frees it.
function copySettings(settings) {
    if (settings.copy)
        return settings.copy();
    const copy = newSettings({settings_schema: settings.settings_schema, path: settings.path});
    return {settings: copy, release: () => releaseSettings(copy)};
}

// Runs write(settings) and stores what it leaves different, as one change
// where it can. The settings have to be an object of the caller's own:
// GSettings never leaves delay mode. write() runs on a copy in delay mode
// and reads back what it wrote; the copy is dropped unapplied (revert()
// too reports every key in one change). Then only the keys whose stored
// value really changes are written, in parts of at most partSize keys. In
// more than one part, the first part turns the profile transition on (the
// Shell then leaves the mode and axis profiles alone,
// panelModeProfiles.js:synchronizePanelMode) and the last part holds the
// keys of last and turns it back.
export function writeChanges(settings, write, {last = LAST_WRITTEN_KEYS, partSize = MAX_CHANGED_KEYS} = {}) {
    const scratch = copySettings(settings);
    let result, wanted;
    const keys = settings.settings_schema.list_keys();
    try {
        scratch.settings.delay();
        result = write(scratch.settings);
        wanted = new Map(keys.map(key => [key, scratch.settings.get_user_value(key)]));
    } finally {
        scratch.release();
    }
    const changed = keys.filter(key => !sameStored(wanted.get(key), settings.get_user_value(key)));
    const store = key => {
        const value = wanted.get(key);
        if (value)
            settings.set_value(key, value);
        else
            settings.reset(key);
    };
    settings.delay();
    if (changed.length <= partSize) {
        changed.forEach(store);
        settings.apply();
        return result;
    }

    const lastKeys = new Set(last);
    const transition = settings.settings_schema.has_key(TRANSITION_KEY);
    const rest = changed.filter(key => !lastKeys.has(key) && !(transition && key === TRANSITION_KEY));
    const final = changed.filter(key => lastKeys.has(key));
    let room = partSize;
    if (transition) {
        settings.set_boolean(TRANSITION_KEY, true);
        room--;
    }
    for (const key of rest) {
        if (room === 0) {
            settings.apply();
            room = partSize;
        }
        store(key);
        room--;
    }
    if (room < final.length + (transition ? 1 : 0))
        settings.apply();
    final.forEach(store);
    if (transition)
        store(TRANSITION_KEY);
    settings.apply();
    return result;
}
