// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 sultech

import Gio from 'gi://Gio';

// Every Gio.Settings the extension makes is made here, and the enabled
// extension disposes them all when it is disabled.
//
// A Gio.Settings dropped without that is finalized by the garbage collector,
// often on a GJS background thread, and its dispose takes the lock of the
// settings backend while GJS holds its toggle queue lock. The dconf worker
// thread takes the same two locks in the other order when it delivers a
// change, so a change arriving at that moment hung Shell for good (GJS 1.90,
// GLib 2.90). Disposed on the main thread, a settings object leaves the
// backend at once, and its later finalization no longer needs that lock.
// A settings object in delay mode has a delayed backend of its own, which
// watches the real one in the same way, so that one is disposed with it.
//
// Outside Shell (the preferences) no registry is open, and these return
// plain settings objects.

let current = null;

function dispose(settings) {
    const delayed = settings.delay_apply ? settings.backend : null;
    settings.run_dispose();
    delayed?.run_dispose();
}

export class SettingsRegistry {
    constructor() {
        this._owned = new Set();
        this._shared = new Map();
        this._children = new Map();
        current = this;
    }

    get size() {
        return this._owned.size;
    }

    // The registered objects (for tests).
    get settings() {
        return [...this._owned];
    }

    add(settings) {
        if (settings)
            this._owned.add(settings);
        return settings;
    }

    // Disposes settings and the children made from it.
    release(settings) {
        const children = this._children.get(settings);
        this._children.delete(settings);
        for (const child of children?.values() ?? [])
            this.release(child);
        if (settings && this._owned.delete(settings))
            dispose(settings);
    }

    shared(key, properties) {
        let settings = this._shared.get(key);
        if (!settings) {
            settings = this.add(settingsFor(properties()));
            // A schema that is missing now may be installed later.
            if (settings)
                this._shared.set(key, settings);
        }
        return settings;
    }

    child(parent, name) {
        let children = this._children.get(parent);
        if (!children) {
            children = new Map();
            this._children.set(parent, children);
        }
        let settings = children.get(name);
        if (!settings) {
            settings = this.add(parent.get_child(name));
            children.set(name, settings);
        }
        return settings;
    }

    // Runs last in disable, once nothing uses the settings any more.
    destroy() {
        if (current === this)
            current = null;
        for (const settings of this._owned)
            dispose(settings);
        this._owned.clear();
        this._shared.clear();
        this._children.clear();
    }
}

// A settings object that lives until the extension is disabled.
export function newSettings(properties) {
    const settings = new Gio.Settings(properties);
    return current ? current.add(settings) : settings;
}

function settingsFor(properties) {
    return properties ? new Gio.Settings(properties) : null;
}

// One settings object per key while the extension stays enabled, so code
// that asks for it often does not make one each time. properties (by
// default the schema of that id) may answer null: no settings.
export function sharedSettings(key, properties = () => ({schema_id: key})) {
    return current ? current.shared(key, properties) : settingsFor(properties());
}

// A settings object that Shell's own API made for the extension, such as
// Extension.getSettings().
export function adoptSettings(settings) {
    return current ? current.add(settings) : settings;
}

export function childSettings(parent, name) {
    return current ? current.child(parent, name) : parent.get_child(name);
}

// Disposes a settings object made for one task, once that is done.
export function releaseSettings(settings) {
    current?.release(settings);
}
